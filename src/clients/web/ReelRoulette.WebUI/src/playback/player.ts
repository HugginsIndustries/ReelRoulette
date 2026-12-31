import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import {
  noAnswerFailure,
  noticeRequestFailure,
  requestFailure,
  ServerUnreachableError,
  UnauthorizedError,
  type HttpStatusError,
  type TimedOutcome
} from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { readLibraryItem } from "../library/libraryItemRead";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import { playRefusalFailure } from "../library/libraryPlayModel";
import { createPlaybackLog, type PlaybackFlow } from "../logging/playbackLog";
import { newTrace } from "../logging/trace";
import type { Notifications } from "../notifications/notifications";
import { QUEUE_FULL, type QueueFull } from "../queue/queueFull";
import { createItemFlags } from "../rating/itemFlags";
import type { ItemRatings } from "../rating/itemRatings";
import type { AppApi } from "../state/appApi";
import type { AppStore, PlaybackItem, PlaybackStream, PlayingItem } from "../state/appStore";
import { playRefusalNotice } from "../state/lastingStates";
import { stepTarget, type QueuedItem } from "../state/playQueue";
import type { ServerConnection } from "../state/serverConnection";
import type { AudioStage } from "./audioStage";
import { createFrameClock, type FramedVideo } from "./frameStep";
import { createHeldFrame, type HeldFrame, type HeldFrameCanvas, type HeldFrameVideo } from "./heldFrame";
import {
  dragLoopMark,
  marksWholeVideo,
  positionAfterMarksChange,
  setLoopMark,
  wholeVideoMarks,
  type LoopMark,
  type LoopMarks
} from "./loopMarks";
import { inEndWindow } from "./endWindow";
import { mediaFailureMessage, SKIP_LIMIT, skipText, type MediaFailure } from "./mediaFailure";
import { formatPlaybackPosition, playingFileName } from "./nowPlaying";
import { createPhotoTimer } from "./photoTimer";
import { hintFlags, readPlaybackHints, type CanPlayType, type PlaybackHints } from "./playbackHints";
import {
  createPlaybackRecovery,
  logLate,
  logMediaFailure,
  type FailureCause,
  type SessionStep,
  type StreamCheck
} from "./playbackRecovery";
import {
  sessionStream,
  startedItem,
  startPlaybackSession,
  type PlaybackStart,
  type SessionStartRefusal,
  type SessionStartRequest,
  type SessionStartResult
} from "./playbackSessions";
import { createVideoSource, loadHlsStarter, type HlsStarter } from "./videoSource";
import type { PlayingDetails } from "./playingDetails";
import { loadedOrNotice, type ProfileLoader } from "../profiles/profileLoader";
import { currentRandomPickRequest, sendRandomPick } from "./randomPick";
import { createResumeSaves } from "./resumeSaves";
import { createSeekIndicator, type SeekIndicator } from "./seekIndicator";
import { createVideoEventLog, hundredths, type LoggedVideo, type LoggedVideoEvent } from "./videoEventLog";

/** An element the player shows and hides by setting its `display`. */
export interface ShownElement {
  readonly style: { display: string };
}

/** The parts of the `<video>` element the player drives, and whose frames it follows for a frame step. */
export interface VideoElement extends ShownElement, FramedVideo, HeldFrameVideo {
  /** `visibility` hides the video's picture while it still plays, as while a resume jumps to its place. */
  readonly style: { display: string; visibility: string };
  src: string;
  loop: boolean;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  /** It played to its end, which the browser pauses it at just before its `ended` event. */
  readonly ended: boolean;
  /** Why its source failed, in the browser's words, once it has. */
  readonly error: Pick<MediaError, "code" | "message"> | null;
  readonly buffered: LoggedVideo["buffered"];
  /** A seek is going, until the video has the data at its new place or gives up on it. */
  readonly seeking: boolean;
  play(): Promise<void>;
  pause(): void;
  /** With `load()`, empties an element a new one has taken over from, without the error an empty `src` gives. */
  removeAttribute(name: "src"): void;
  load(): void;
}

export interface PhotoElement extends ShownElement {
  src: string;
}

export interface SeekSliderElement {
  value: string;
  max: string;
}

/** An element the player styles through its CSS variables. */
export interface StyledElement {
  readonly style: { setProperty(name: string, value: string): void };
}

/**
 * The stretch behind the scrub bar's track, which the player shows and places through its CSS variables, and marks
 * `marked` while it's the loop's, between its markers.
 */
export interface SeekStretchElement extends StyledElement {
  hidden: boolean;
  readonly classList: { toggle(name: string, force: boolean): unknown };
}

/**
 * The player's elements. The player sets their sources, playback, and `display` itself: it sets the source and
 * shows the element, then a video's loop, then calls `play()`. The audio stage sets the video's volume and mute.
 */
export interface PlayerElements {
  video: VideoElement;
  photo: PhotoElement;
  /** Holds the video's picture over it while the video swaps to a fresh session's stream. */
  heldFrame: HeldFrameCanvas;
  emptyState: ShownElement;
  /** Not rendered from state, so a re-render never moves it while it is dragged. */
  seekSlider: SeekSliderElement;
  /** The scrub bar's wrapper, whose `--fill`, from 0 to 1, is how far its track draws orange, up to the value. */
  seekWrap: StyledElement;
  /**
   * The stretch that repeats, shown faintly behind the scrub bar: the loop's, between its markers, while it's on, or
   * Timer mode's while Repeat one holds autoplay.
   */
  seekStretch: SeekStretchElement;
}

export interface PlayButtonView {
  /** On a photo whose timer the scrub bar doesn't show, or once its timer has ended. */
  disabled: boolean;
  /** Shows the pause icon. */
  showsPause: boolean;
}

export interface SeekBarView {
  disabled: boolean;
  /** Its accessible name: "Photo timer" on a photo, otherwise "Seek". */
  label: string;
}

/** Runs a callback before the browser's next repaint, as `requestAnimationFrame` does. */
export interface FrameScheduler {
  request(callback: () => void): number;
  cancel(id: number): void;
}

/**
 * Where a play came from: a library choice, forward (autoplay, Next, a random pick, Random, or the first Play), or back
 * (Previous). Forward and back skip a file that can't play, and a library choice shows its message.
 */
export type PlayOrigin = "library" | "forward" | "back";

/**
 * Where a play attempt came from: a play's origin; inserted, a Random pick that Insert put right after the playing
 * item, which skips a file that can't play by picking again with Insert; picked, a random pick that went at the queue's
 * end, which skips one by picking again, whatever Repeat says; or reopened, a reload's reopen of the item the page was
 * playing, which stops on a failure's message as a library choice does once its media has played.
 */
type AttemptOrigin = PlayOrigin | "inserted" | "picked" | "reopened";

/** What a reload keeps of playback: the playing item, where in it playback was, and whether it played. */
export interface PlayingPlace {
  itemId: string;
  /** The video's position, in seconds, or 0 for a photo. */
  position: number;
  /** It played, or would once Auto-Pause resumed it. */
  playing: boolean;
  /** Auto-Pause held it, so it plays once what covers the player goes. */
  autoPaused: boolean;
  /** Its play has counted, so its reopen counts none, while one that hasn't counts once it gets as far as a play does. */
  counted: boolean;
}

export interface PlayOptions {
  /**
   * Where the play came from, which a failure goes by: a library play stops on the failure's message, and a step skips
   * on in its direction. Defaults to forward.
   */
  origin?: PlayOrigin;
}

/**
 * Plays the current item and the queue, and runs the player's controls and autoplay. On a photo autoplay will advance,
 * the scrub bar shows the photo's timer, which Play/Pause holds and resumes and the bar moves, until it ends.
 *
 * Autoplay advances a photo after Advance after, and a video at its end in Normal mode or after Advance after in Timer
 * mode. With Repeat one on, Repeat one stops autoplay decides: on, the item repeats and nothing advances, and in Timer mode a
 * video repeats a stretch of Advance after seconds; off, autoplay goes on, and a video shorter than Advance after
 * repeats until it has run. A repeat only restarts the photo's timer or the video's position.
 *
 * The loop, apart from Repeat, repeats a stretch of a video between its two markers, which it has exactly while it's
 * on. While it's on, it holds the video on its stretch whatever Repeat and Autoplay say: a video that plays up to the
 * end marker, or to the video's end after a seek past it, goes back to the start marker, autoplay doesn't go on, Timer
 * mode's timer doesn't run, and its stretch steps aside. Nothing keeps it: another item, or the same one played again,
 * starts without it.
 *
 * Every play starts a fresh playback session, which gives it its stream, and never reuses one: a random pick, a queue
 * step or entry, a library choice, a reload's reopen, and each renewal after a failure. Failure recovery (`playbackRecovery.ts`)
 * decides what follows a failure: a video that had played gets a fresh session and plays on from where it was, unless
 * it failed again at the place it last recovered from, and anything else asks the server about the file. A stream the
 * server lost fails its video the same way though the browser reports no error, once the video has stalled for
 * {@link STALL_CHECK_MS} or plays after {@link LONG_PAUSE_MS} still and the server answers that the stream is gone. A
 * file this browser can't play, or a missing one, reached by autoplay, Next, Previous, or a random pick is skipped with a
 * Skipped files popup, up to ten in a row, and any other failure stops on its message.
 */
export interface Player {
  readonly playButton: ReadonlySignal<PlayButtonView>;
  /**
   * Why the Next button is disabled, or null while it isn't: at the queue's end, where it would pick rather than wrap to
   * the first entry as Repeat all does, a full queue takes no pick.
   */
  readonly nextReason: ReadonlySignal<string | null>;
  /** Why the Random button is disabled, or null while it isn't: a full queue takes no pick. */
  readonly randomReason: ReadonlySignal<string | null>;
  /**
   * Playback waits for the user, as Play shows: before anything plays, once the user or Auto-Pause pauses, at the end
   * of a video nothing plays on from, or when the browser won't play it. Not on a photo whose timer the bar doesn't
   * show, nor while a video moves on from its end, as it repeats or autoplay goes on, nor between items, once an item
   * starts and before its media shows.
   */
  readonly paused: ReadonlySignal<boolean>;
  readonly seekBar: ReadonlySignal<SeekBarView>;
  /**
   * Counts the times a new `<video>` element has taken over the video, which the page renders it by, so each count
   * renders a new one.
   */
  readonly videoKey: ReadonlySignal<number>;
  readonly favorite: ReadonlySignal<boolean>;
  readonly blacklisted: ReadonlySignal<boolean>;
  /**
   * The seek row's time, as elapsed and total, the elapsed time in the total's shape (`formatPlaybackPosition`): a
   * video's, or a photo's timer while the bar shows it, and otherwise 0:00 / 0:00.
   */
  readonly timeText: ReadonlySignal<string>;
  /** The video or photo of the attempt playing now failed to load, which hides ambient mode's glow until the next. */
  readonly mediaFailed: ReadonlySignal<boolean>;
  /** The seek indicator, which J, L, and a double-tap show through `seekBy`. */
  readonly seekIndicator: Pick<SeekIndicator, "back" | "forward">;
  /**
   * The loop's markers' places, as parts of the video's length, while the loop is on and a video whose length is known
   * shows, or null.
   */
  readonly loopMarks: ReadonlySignal<LoopMarks | null>;

  attach(elements: PlayerElements): void;
  /** Stops its timers, a photo's count included, so nothing counts a play once it has gone, and lets go of the elements. */
  detach(): void;
  /**
   * A new `<video>` element takes over the video, as one must once Enhanced audio is off, since an element that has
   * played through the gain stage never leaves it. Notes where the video is and whether it plays, and renders a new
   * element.
   */
  renewVideo(): void;
  /**
   * The new element rendered: it plays the video on from where it was, playing or paused as it was, and the element
   * before it is emptied.
   */
  takeOverVideo(video: VideoElement): void;
  /**
   * Starts a session for a library choice, for `playCurrent` to play once it has joined the queue. While the start is
   * on its way, the playing item plays on, and a failure of its media waits: it goes on once the start is refused or
   * unanswered, and is dropped once the choice plays, so the new session's start ending the playing item's stream never
   * starts a recovery.
   */
  startChoice(itemId: string): Promise<TimedOutcome<SessionStartResult>>;
  /**
   * Plays the current item, a play the user started, so the count of files skipped in a row starts over: with the stream
   * its session's start gave it, or, without one, once a fresh session starts.
   */
  playCurrent(options?: PlayOptions): void;
  /**
   * Notes a play the user started outside the player, such as a library tile, from the moment it is asked for, so a
   * random pick waiting since then gives way to it.
   */
  noteUserPlay(): void;
  /**
   * Picks a new item, as Next does at the queue's end and Random from anywhere in it, and puts it where Play behavior
   * says: at the end with Jump, or right after the playing entry with Insert. A press starts the count of files skipped
   * in a row over, as Next, Previous, and the first Play do.
   */
  pickRandom(): Promise<void>;
  /**
   * The play button: with nothing playing, does what Next does, otherwise plays or pauses the video, or holds and
   * resumes a photo's timer while the bar shows it.
   */
  playOrPause(): void;
  /**
   * Steps forward in the queue, as `AppStore.stepQueue` says, or picks at its end, where Repeat all plays its first entry
   * instead. With nothing playing, it plays the entry after the one last played, the first in a queue not started.
   */
  next(): void;
  /**
   * Steps back in the queue, as `AppStore.stepQueue` says, where Repeat all takes the first entry back to the last, or
   * with nothing playing, plays the entry last played again, which a queue not started lacks.
   */
  previous(): void;
  /**
   * Plays the queue's entry with `key` as a step through Next plays its entry, a play the user started. Returns false
   * when the queue has no such entry, or while the server runs without a library, which shows its notice.
   */
  playEntry(key: number): boolean;
  /**
   * Plays `items` as the queue, in place of every entry, from the first, as `playEntry` plays an entry, a play the user
   * started, as a playlist's Play does. Returns false, changing nothing, while the server runs without a library, which
   * shows its notice. `items` holds at least one.
   */
  playList(items: readonly QueuedItem[]): boolean;
  /**
   * Puts `items` in the queue in place of every entry, as a playlist's Load does: what plays stops as Stop stops it, and
   * the queue counts as not started, so Play starts its first entry. `items` holds at least one.
   */
  loadList(items: readonly QueuedItem[]): void;
  /**
   * Stop: nothing plays, and the queue keeps its entries but forgets its place, counting as not started, every entry
   * unplayed, so Play and Next start its first entry and Previous has nothing before it. The playing item stops as a new
   * play stops the last one, without Loading… or a play recorded, and a random pick or queue step still waiting plays
   * nothing. With nothing playing, it only drops a random pick still waiting, as a profile switch needs.
   */
  stop(): void;
  /**
   * Remove from queue: takes the entries with `keys` out of the queue. When the playing entry is one of them, it stops as
   * Stop stops it, but the queue keeps its place, so Play and Next play the entry that followed it. Returns whether it
   * took any.
   */
  removeFromQueue(keys: readonly number[]): boolean;
  /**
   * Clear queue: empties the queue, the playing entry included, which stops as Stop stops it, as pressing Stop and then
   * clearing would, a random pick still waiting dropped too.
   */
  clearQueue(): void;
  /**
   * What a reload keeps of playback: the playing item, the video's position, whether it plays, Auto-Pause's hold counting
   * as playing, since its resume would play it, and whether Auto-Pause holds it. A photo keeps position 0. Null while
   * nothing plays, or once its media failed for good.
   */
  place(): PlayingPlace | null;
  /**
   * The page goes or its tab hides: the playing video's place settles on the server, sent so it survives the page going,
   * as a pause's does.
   */
  settlePlace(): void;
  /**
   * A reload's reopen of `place`, with nothing playing: once the profile's values have loaded, starts a fresh session
   * for the item, plays it as the queue's entry that played when the reload's queue marks it there, or else adds it at
   * the queue's end, and plays it from its position, or shows it paused there, going on with its
   * play: one that had counted counts no other, and one that hadn't counts as any play does.
   * One Auto-Pause held loads held by Auto-Pause while `autoPauseWants` says it wants playback paused as the media loads,
   * for Auto-Resume to play once the cover goes. An item that can't be reopened, refused, unanswered, or failing before its
   * media plays, leaves nothing playing, keeping the queue, with a `last.log` entry and no notice. A play the user starts
   * first drops it.
   */
  reopen(place: PlayingPlace, autoPauseWants: () => boolean): Promise<void>;
  /**
   * The Repeat button: steps from the Repeat in effect to the next of `AppStore.repeatStates`, from off to Repeat all,
   * to Repeat one, and back to off, or with one file queued between off and Repeat one.
   */
  cycleRepeat(): void;
  toggleAutoplay(): void;
  toggleFavorite(): Promise<void>;
  toggleBlacklist(): Promise<void>;
  /**
   * Takes the seek slider's value, in seconds: a video's position, or a photo's timer's while the bar shows it. While
   * Timer mode repeats a stretch, the stretch starts where a seek lands, or, for a seek to the video's end, Advance
   * after seconds before it.
   */
  seek(value: string): void;
  /**
   * J, L, and a double-tap: seeks a video by `seconds`, back for a negative number, within its length, as a seek by the
   * scrub bar does, and shows the seek indicator with the full step. Nothing happens unless the video is `seekable`.
   */
  seekBy(seconds: number): void;
  /**
   * A video shows and its length is known, so J, L, and a double-tap can seek it, and a tap on it waits to rule out a
   * double-tap. Not on a photo, before anything plays, or on a video that can't play.
   */
  seekable(): boolean;
  /**
   * Comma and period: steps a paused video one frame back (-1) or forward (1), as a seek by the scrub bar does. Nothing
   * happens while it plays, on a photo, before its length is known, or forward from its last frame.
   */
  stepFrame(direction: -1 | 1): void;
  /**
   * Sets a loop marker at `seconds`, by the markers' rules (`setLoopMark`), on a video whose length is known, turning the
   * loop on, and leaving Repeat as it is. A video then outside the stretch, before it or at or after its end, goes to the
   * start marker, and one inside it stays where it is. Nothing happens on a photo, before the video's length is known, or
   * on a video that failed.
   */
  setLoopMark(which: LoopMark, seconds: number): void;
  /** I and O: sets a loop marker where the video is, as `setLoopMark` does. */
  setLoopMarkHere(which: LoopMark): void;
  /**
   * Loop in the player's menu, Turn off loop, and X: turns the loop on, with its markers at the video's start and end,
   * or off, so Repeat and Autoplay apply again, and Timer mode's stretch starts where the video is. It turns on only
   * where `loopReason` is null.
   */
  setLoop(on: boolean): void;
  /**
   * Why the loop can't turn on, as Loop in the player's menu shows, or null while it can: on a video that failed, one
   * whose length the browser can't know, or before the video's length is known. Null on a photo or with nothing playing,
   * which have no Loop.
   */
  loopReason(): string | null;
  /**
   * Moves a loop marker to `seconds` as a drag does (`dragLoopMark`), leaving the video where it is; playback follows the
   * markers meanwhile.
   */
  dragLoopMark(which: LoopMark, seconds: number): void;
  /**
   * A marker's drag ended: once it moved a marker, a video outside the stretch goes to the start marker, as after
   * `setLoopMark`; a press and release that moved nothing changes nothing.
   */
  endLoopMarkDrag(): void;
  /**
   * Auto-Pause: pauses the video, or holds a photo's timer, keeping the time it has left, and holds playback until
   * `autoResume`, so an item that starts meanwhile, as a random pick or a queue step answers or a file is skipped,
   * starts paused. The user's own play or pause, or an item they start, hands playback back to them.
   */
  autoPause(): void;
  /**
   * Resumes what Auto-Pause holds: plays the video, or runs the photo's timer on with the time it had left, without
   * loading the photo again or recording its play again. Playback the user had paused, or played, paused, or started
   * since, stays as it is.
   */
  autoResume(): void;

  // The video and photo elements' events.
  videoPlayStateChanged(): void;
  videoPlaying(): void;
  videoFailed(): void;
  videoMetadataLoaded(): void;
  /** One of the loading events {@link LoggedVideoEvent} names other than `seeked`, which `videoSeeked` traces. */
  videoLoadingEvent(event: Pick<Event, "type">): void;
  videoSeeked(): void;
  videoTimeUpdated(): void;
  videoEnded(): void;
  photoLoaded(): void;
  photoFailed(): void;
}

export interface PlayerOptions {
  store: AppStore;
  /** Plays and pauses the video, so its sound fades in and out, and sets its volume and mute. */
  audio: Pick<AudioStage, "play" | "pause" | "pausing" | "cancelPause" | "setSilenced">;
  api: AppApi;
  connection: ServerConnection;
  /** Loads the active profile's values, which a random pick and a queue step wait for. */
  profileLoader: Pick<ProfileLoader, "ensureLoaded">;
  /**
   * The in-app dialogs, for a pick or play that fails, a favorite or blacklist the server doesn't take, and media that
   * can't play and isn't skipped.
   */
  dialogs: Pick<Dialogs, "notice">;
  /** The queue's limit, which a pick checks first, opening the Queue is full dialog in place of a pick that won't fit. */
  queueFull: Pick<QueueFull, "blocks">;
  /** The one-off messages: a favorite or blacklist change made here, or on another device, and a skipped file. */
  notifications: Pick<Notifications, "notify">;
  /** The ratings this device shows, which take the rating a play answer, or the read after a resync, gives the item. */
  ratings: Pick<ItemRatings, "takeRead">;
  /** The playing item's title, which takes the title a play answer, or the read after a resync, gives the item. */
  playingDetails: Pick<PlayingDetails, "take">;
  /** Defaults to the browser's animation frames, looked up on each request. */
  frames?: FrameScheduler;
  /**
   * What the browser says it plays, which each session's hints come from, and whether it plays HLS itself. Defaults to a
   * video element's `canPlayType`.
   */
  canPlayType?: CanPlayType;
  /** The browser's user agent, which the playback hints read; by default, `navigator.userAgent`. */
  userAgent?: string;
  /** Loads hls.js, for a playlist the browser doesn't play itself. Defaults to its own chunk, loaded on demand. */
  loadHls?: () => Promise<HlsStarter>;
}

/** The attempt whose media events the player handles. Events from the element not in use are ignored. */
export interface ArmedAttempt {
  mediaType: "video" | "photo";
  /** The item's catalog id, which stays when its file's path changes, as when its source's folder moves. */
  itemId: string;
  attemptId: number;
  /** The play the attempt belongs to, which its log entries and requests name. */
  flow: PlaybackFlow;
}

/** What the server answered a session start for an item: started, with the session and the item as the answer gives it. */
export type SessionAnswer =
  | { kind: "started"; start: PlaybackStart }
  | { kind: "refused"; result: SessionStartRefusal }
  | { kind: "unauthorized" }
  | { kind: "unreachable" }
  | { kind: "timedOut" }
  | { kind: "error"; error: unknown };

/**
 * An item's favorite, blacklist, rating, title, and path, as a session's start or a read gives them, null for no title.
 * A read without a path leaves the one the player has.
 */
type ItemRead = Pick<PlaybackItem, "isFavorite" | "isBlacklisted" | "rating"> & { title: string | null; path?: string };

/** The time shown while no video's or photo timer's time is known, so the controls keep their look. */
const NO_TIME = "0:00 / 0:00";

/**
 * How long a video may take to start before it fails as its element's error would, which retries it through a stream
 * that encodes it, since a browser can hang on a file it doesn't play without an error, as Safari did on the MP4s with a
 * VobSub track, and on a stream copied from a film whose first segment it never buffered. A direct play's metadata has to
 * load within it, and a stream that copies the video has to play at its place, its resume seek done. Over 230 direct
 * plays from the NAS on the desktop, the phone, and the iPad, the slowest reached `playing` in 1.63 s (measured
 * 2026-12-11 from `last.log`). A stream that encodes the video isn't limited, since its first segment may wait for an
 * encode slot and the encode.
 */
export const VIDEO_START_LIMIT_MS = 10_000;

/**
 * How long a video that has played may go without moving while it plays before the player asks about its stream, since
 * a browser can stall for good on a stream the server no longer has without an error, as Safari did once a paused
 * video's media token had expired. Each answer that keeps it waiting where it was doubles the wait before the next ask,
 * counted from the answer, up to {@link STALL_CHECK_MAX_MS}, so a stall that lasts, as on a share that hangs, doesn't
 * ask every few seconds without end. A request that couldn't reach the server leaves the wait as it was, so a stream a
 * restart lost reconnects soon after the server is back, and a move or a play starts it over.
 */
export const STALL_CHECK_MS = 10_000;

/** The longest wait between asks about a stalled video's stream, as {@link STALL_CHECK_MS} says. */
export const STALL_CHECK_MAX_MS = 60_000;

/**
 * How long a video may go without playing, paused or loaded without playing, before its next play asks at once whether
 * its stream is still there, so a stream lost meanwhile, to its hour unused or a server restart, reconnects as play is
 * pressed rather than once the browser's buffer runs out.
 */
export const LONG_PAUSE_MS = 3 * 60_000;

/** A video's `readyState` once it knows its length, so a seek can place it. */
const HAVE_METADATA = 1;

/** A video's `readyState` once it has the picture at its place. */
const HAVE_CURRENT_DATA = 2;

/** A video's `readyState` once it has the data to play on from its place. */
const HAVE_FUTURE_DATA = 3;

/**
 * How near its end, in seconds, a video's last time update before the browser repeats it falls: far more than a video
 * plays between time updates. A video the browser repeats seeks back to its start rather than ending, so it fires no
 * `ended` (https://html.spec.whatwg.org/multipage/media.html#attr-media-loop).
 */
const LOOP_WRAP_SECONDS = 1;

/** Why Loop in the player's menu is disabled: the video failed to load. */
export const LOOP_FAILED_REASON = "The video couldn't load";
/** Why Loop in the player's menu is disabled: the video's length isn't known yet. */
export const LOOP_LOADING_REASON = "The video is still loading";
/** Why Loop in the player's menu is disabled: the browser can't know the video's length, as for some streams. */
export const LOOP_LENGTH_UNKNOWN_REASON = "The video's length isn't known";

export function createPlayer(options: PlayerOptions): Player {
  const { store, audio, api, connection, profileLoader, dialogs, queueFull, notifications, ratings, playingDetails } = options;
  /** The play under way, which each attempt starts. */
  let flow: PlaybackFlow = { op: "PlayItem", trace: newTrace() };
  /**
   * The plays asked for whose attempts haven't begun, by where those will come from: a random pick waiting for its
   * answer, or a library choice or a reopen waiting for its session. Each one's requests and entries share its trace.
   */
  const asked: Partial<Record<AttemptOrigin, PlaybackFlow>> = {};
  const log = createPlaybackLog(store, api.log, () => flow);
  const logVideoEvent = createVideoEventLog(log);
  const canPlayType: CanPlayType = options.canPlayType ?? ((type) => document.createElement("video").canPlayType(type));
  const frames: FrameScheduler = options.frames ?? {
    request: (callback) => requestAnimationFrame(callback),
    cancel: (id) => cancelAnimationFrame(id)
  };
  const videoSource = createVideoSource({ canPlayType, loadHls: options.loadHls ?? loadHlsStarter });
  const resumeSaves = createResumeSaves((save, { keepalive, signal }) =>
    api.post("/api/resume/save", save, keepalive ? { keepalive } : { signal })
  );

  const playButton = signal<PlayButtonView>({ disabled: false, showsPause: false });
  const randomReason = computed(() => (store.queueRoom.value < 1 ? QUEUE_FULL : null));
  const nextReason = computed(() => {
    const queue = { entries: store.queue.value, index: store.queueIndex.value };
    const wraps = store.repeatInEffect.value === "all";
    return stepTarget(queue, 1, store.current.value !== null, wraps) === null ? randomReason.value : null;
  });
  const paused = signal(true);
  const seekBar = signal<SeekBarView>({ disabled: true, label: "Seek" });
  const videoKey = signal(0);
  const flags = createItemFlags({ store, api, connection, dialogs, notifications });
  const timeText = signal(NO_TIME);
  const recovery = createPlaybackRecovery({
    store,
    api,
    log,
    renew: (itemId, { playbackFailed }) => startSession(itemId, flow, { playbackFailed }),
    player: {
      isStale: (attempt) => !elements || isStale(attempt),
      video: () => ({ position: videoPosition(), started: videoStarted }),
      playOn(attempt, start, position) {
        const item = store.current.peek()!;
        takeItemRead(item.itemId, answerRead(start.item));
        playFreshStream(attempt, item, sessionStream(start), position);
      },
      requestFailed: sessionStartFailed,
      failed,
      streamFailed,
      stopSilently
    }
  });
  const { mediaFailed } = recovery;
  const loopMarkPlaces = signal<LoopMarks | null>(null);
  const seekIndicator = createSeekIndicator();
  const photoTimer = createPhotoTimer({ onEnd: photoTimerEnded });
  /**
   * How long the photo has shown, for its play, which counts once its Advance after time has run, whether autoplay is on
   * or not. It starts as the photo loads, and holds while Auto-Pause holds playback, as a video Auto-Pause paused doesn't
   * play on to its end window, but not while the user holds the photo's timer, since the photo still shows.
   */
  const photoCount = createPhotoTimer({ onEnd: countPlay });
  const frameClock = createFrameClock();
  /**
   * A video's timer: set as each video starts, it runs while it advances the video and the video plays, from its first
   * `playing`, so loading doesn't count. Anything else holds it with its time.
   */
  const videoTimer = createPhotoTimer({ onEnd: videoTimerEnded });

  let elements: PlayerElements | null = null;
  /** The video's picture, held on screen while the video swaps to a fresh session's stream, until the new source shows its own. */
  let heldFrame: HeldFrame | null = null;
  /** The animation frame that moves the bar next, while something plays. */
  let frameId: number | null = null;
  let armed: ArmedAttempt | null = null;
  /**
   * The timer that fails a video that hasn't started within {@link VIDEO_START_LIMIT_MS}, and what starts it: a direct
   * play's metadata, or a copied stream's play at its place.
   */
  let startLimit: { timer: ReturnType<typeof setTimeout>; until: "metadata" | "place" } | null = null;
  /**
   * The stall watch: where the video was when it started, so only a move starts it again, and the timer that asks whether
   * the video's stream is still there once the video has gone `stallWait` without moving, null once it has asked, until
   * the answer starts the watch again.
   */
  let stallWatch: { timer: ReturnType<typeof setTimeout> | null; at: number } | null = null;
  /** How long the stall watch waits, {@link STALL_CHECK_MS} until an answer keeps a stalled video waiting. */
  let stallWait = STALL_CHECK_MS;
  /**
   * When the video last stopped playing, or got its stream without playing yet, so a play {@link LONG_PAUSE_MS} or more
   * later asks about its stream first. Null while it plays.
   */
  let stillSince: number | null = null;
  /** The attempt whose stream is being asked about, so a second ask waits for the first one's answer. */
  let streamCheckFor: ArmedAttempt | null = null;
  /**
   * Auto-Pause holds playback, from its pause until its resume or the user's own play, pause, or start, so an item that
   * starts meanwhile starts paused: its video loads without playing, or its photo's timer holds, for Auto-Resume to play.
   */
  let autoPauseHolds = false;
  /** What Auto-Pause holds of what shows now, for Auto-Resume to play: the video it paused, or the photo's timer. */
  let autoPausedVideo = false;
  let autoHeldPhoto = false;
  /** Where the attempt playing now came from. */
  let attemptOrigin: AttemptOrigin = "forward";
  /** Files skipped in a row, which starts over when a file loads and when the user starts a play. */
  let skips = 0;
  /** A random pick or a queue step waits for its session, with nothing shown yet. */
  let sessionWaiting = false;
  /**
   * A library choice's session start is on its way, or went ahead and its play hasn't begun, so a failure of the playing
   * item's media waits, held here, as `startChoice` says.
   */
  let choiceStarting = false;
  let heldFailure: { attempt: ArmedAttempt; cause: FailureCause } | null = null;
  /** The hints every session's start sends, read once, as the first start asks for them. */
  let hints: PlaybackHints | null = null;
  /** A random pick waits for the profile's values or the server, holding Loading…. */
  let pickWaiting = false;
  /**
   * The plays the user has started, each counted as it is asked for: a press of Next, Random, or Play with nothing
   * playing, a Previous that steps back, or a library tile. Autoplay and a skip on from a file that failed aren't the
   * user's.
   */
  let userPlays = 0;
  /** The count of the user's plays when a pick was last asked for, by a press or by a skip that joins the pick waiting. */
  let pickAskedAt = 0;
  /** The video of the attempt playing now has played, so its timer can run. */
  let videoStarted = false;
  /** In Normal mode, a short video's timer has run, so the repeat in progress is its last. */
  let videoTimerDone = false;
  /** Where Timer mode's repeating stretch starts, in seconds, and whether it applies now. */
  let stretchStart = 0;
  let stretching = false;
  /**
   * A repeat went back from the video's end, to the start of Timer mode's stretch or to the start marker, so the
   * `playing` that follows is a repeat's.
   */
  let restartingFromEnd = false;
  /** The loop's markers' times, in seconds, while it's on, which only the item playing now has, or null while it's off. */
  let marks: LoopMarks | null = null;
  /** The markers as a drag found them, until it ends, so a press and release that moved nothing changes nothing. */
  let marksBeforeDrag: LoopMarks | null = null;
  /**
   * Where the video was when the player last checked it against the end marker, which every seek the player makes sets,
   * so only playing up to the end marker reaches it, and a seek past it plays on to the video's end.
   */
  let checkedAt = 0;
  /**
   * Where the video was at its last time update, or where the player last moved it, so its position falling back from
   * its end without a move of the player's is the browser repeating it, which fires no `ended`.
   */
  let playedTo = 0;
  /** The video's stream, which a new element takes over. */
  let videoStream: PlaybackStream | null = null;
  /**
   * Where the video starts: where it was left, for a library play, or where it was, for a fresh session or a new element
   * that took over. It seeks there once its metadata has loaded, or, while it jumps there, once it first plays.
   */
  let resumeAt: number | null = null;
  /**
   * A copied stream that the browser plays itself, resuming partway, plays from its start, silent and unseen, and jumps
   * to `resumeAt` once it plays (`waiting`), then shows and sounds once that seek ends (`seeking`): Safari stalled on
   * such a stream started partway, and played it from the start, and once playing, seeked anywhere in it. Its picture
   * meanwhile is the one held, if any, or the stage's black. A video held paused at its metadata seeks then instead.
   */
  let jump: "waiting" | "seeking" | null = null;
  /** Where the video was, and whether it played, when a new element was asked for. */
  let renewal: { position: number; playing: boolean } | null = null;
  /** The attempt playing now is a reload's reopen whose media hasn't played yet, so a failure empties the player. */
  let reopening = false;
  /**
   * The item whose play the attempt playing now counts once enough of it has been watched, or null once it has, or for a
   * reload's reopen of a play that had already counted.
   */
  let uncountedPlay: PlayingItem | null = null;
  /**
   * The share at a video's end, in percent, where its play counts, the resume settings' end window, as the server last
   * gave it, or null until it has. It's read again as each video with a play to count starts, so a change reaches the
   * page by its next video.
   */
  let endWindowPercent: number | null = null;
  /** The end window's reads so far, so only the latest one's answer sets the share, not one a later video overtook. */
  let endWindowReads = 0;

  /**
   * Counts the attempt's play, once: a video's once it reaches its end window, and a photo's once it has shown for
   * Advance after. A file skipped before then, or that fails to load, counts none, and a loop, a repeat from the end, a
   * recovery, or a recheck counts no second play.
   */
  function countPlay(): void {
    const item = uncountedPlay;
    uncountedPlay = null;
    photoCount.clear();
    if (item) recordPlay(item);
  }

  /**
   * Counts the video's play at `position` once it has played into its end window, by the share the server last gave, or,
   * until it has given one, only at its end, which every end window holds. The browser repeating the video itself, as
   * Repeat one or the loop has it, reaches its end too, though it fires no `ended`.
   */
  function countVideoAt(position: number): void {
    const wrapped = videoWrapped();
    if (!uncountedPlay || !videoStarted || !elements) return;
    if (wrapped || inEndWindow(position, elements.video.duration, endWindowPercent ?? 0)) countPlay();
  }

  /**
   * The browser repeated the video itself since its last time update: it repeats it, and its position fell back from
   * within {@link LOOP_WRAP_SECONDS} of its end without a move of the player's.
   */
  function videoWrapped(): boolean {
    const { video } = elements!;
    const from = playedTo;
    playedTo = video.currentTime;
    return video.loop && playedTo < from && from >= video.duration - LOOP_WRAP_SECONDS;
  }

  /** Reads the end window's share from the server's resume settings, for the video starting now. */
  function readEndWindow(): void {
    const read = ++endWindowReads;
    void api
      .getJson("/api/resume/settings", { trace: flow.trace })
      .then((settings) => {
        if (read === endWindowReads) endWindowPercent = settings.endWindowPercent;
      })
      .catch(() => {});
  }

  /** The photo's count holds while Auto-Pause holds playback, and runs on once it doesn't. */
  function followAutoPauseInCount(): void {
    if (autoPauseHolds) {
      photoCount.hold();
    } else {
      photoCount.resume();
    }
  }

  /**
   * Saves where the video the player holds was left, throttled while it plays, or at once as it settles: once it has
   * played, a looping one by the same rules, and not while plays don't count or the server runs without a library. It names the armed
   * video, since a new play has already made its own item the playing one as it unloads the last. A video of unknown
   * length has no place to save. `at` is the place, the video's time, or where it is headed, by default.
   */
  function savePlace(settles: boolean, options: { at?: number; keepalive?: boolean } = {}): void {
    const attempt = armedFor("video");
    if (!attempt?.itemId || !elements || !videoStarted) return;
    if (store.noLibrary.peek() || !store.recordsPlays.peek()) return;
    const duration = elements.video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const position = Math.min(options.at ?? videoPosition(), duration);
    if (settles) {
      resumeSaves.settled(attempt.itemId, position, duration, options.keepalive);
    } else {
      resumeSaves.played(attempt.itemId, position, duration);
    }
  }

  /**
   * Records a play, so random picks and filters use fresh play counts. Nothing is recorded while the server runs without
   * a library, or while plays don't count.
   */
  function recordPlay(item: PlayingItem): void {
    if (!item?.itemId || store.noLibrary.peek() || !store.recordsPlays.peek()) return;
    log.info({ op: "CountPlay", msg: "Counted a play.", data: { mediaType: item.mediaType } });
    void api
      .postJson(
        "/api/record-playback",
        { itemId: item.itemId, clientId: store.identity.clientId, sessionId: store.identity.sessionId },
        { trace: flow.trace }
      )
      // The play has counted, so nothing sends it again.
      .catch(() => {});
  }

  function videoShown(): boolean {
    return elements !== null && elements.video.style.display !== "none";
  }

  /** The video is paused, or its pause is fading out, which already counts. */
  function videoPaused(): boolean {
    return !elements || elements.video.paused || audio.pausing();
  }

  /**
   * The browser reports a video's length as `Infinity` when it can't know it, as for a WebM without one in its header.
   * The bar is then disabled and empty, as on a photo without a timer.
   */
  function videoLengthUnknown(): boolean {
    return videoShown() && elements!.video.duration === Number.POSITIVE_INFINITY;
  }

  function photoShown(): boolean {
    return elements !== null && elements.photo.style.display !== "none";
  }

  /** The video shows and its length is known, so a key can move its position. */
  function seekableVideo(): VideoElement | null {
    if (!elements || !videoShown()) return null;
    const { duration } = elements.video;
    return Number.isFinite(duration) && duration > 0 ? elements.video : null;
  }

  /**
   * Moves the video to `position`. While Timer mode repeats a stretch, the stretch, and its timer, start over where the
   * seek lands, or, for a seek that lands at the video's end, Advance after seconds before it, or at 0 for a shorter
   * video, and the video plays from there. Whether the browser repeats the video itself follows.
   */
  function seekVideoTo(position: number): void {
    // Before the jump, the video plays only to ready the stream, so a seek moves where it jumps to.
    if (jump === "waiting") {
      resumeAt = position;
      return;
    }
    if (!stretching) {
      moveVideo(position);
      return;
    }
    stretchStart = stretchStartAt(position);
    moveVideo(stretchStart);
    syncVideo();
  }

  /**
   * Where the video is, or, while it's yet to reach its place, as before its metadata or its jump, where it's headed,
   * which the time, the bar, a skip, and the place saved all go by.
   */
  function videoPosition(): number {
    return resumeAt ?? elements!.video.currentTime;
  }

  /**
   * Every move the player makes of the video's position, a seek or a repeat, which its check of the end marker starts
   * from. Before its jump, the video plays only to ready the stream, so a move moves where it jumps to.
   */
  function moveVideo(position: number): void {
    playedTo = position;
    if (jump === "waiting") {
      resumeAt = position;
      return;
    }
    elements!.video.currentTime = position;
    checkedAt = position;
  }

  /** Repeat one is in effect, set or as Repeat all with one file queued (`repeatInEffect`). */
  function repeatsOne(): boolean {
    return store.repeatInEffect.peek() === "one";
  }

  /**
   * Autoplay goes on to the next item unless the loop or Repeat one holds it there: the loop always does, and Repeat one
   * while Repeat one stops autoplay is on.
   */
  function autoplayGoesOn(): boolean {
    return store.autoplay.peek() && marks === null && !(repeatsOne() && store.repeatOneStopsAutoplay.peek());
  }

  function advanceAfterMs(): number {
    return store.advanceAfterSeconds.peek() * 1000;
  }

  /** A photo's timer runs with Autoplay or Repeat one on: it advances the photo, or starts over while the photo repeats. */
  function photoTimerRuns(): boolean {
    return store.autoplay.peek() || repeatsOne();
  }

  /** On a photo autoplay will advance, the scrub bar shows its timer, and Play and the bar move it, until it ends. */
  function photoBarShown(): boolean {
    return photoShown() && autoplayGoesOn() && photoTimer.active;
  }

  /** The loop's markers while it's on and the video's length is known, or null. */
  function markedStretch(): LoopMarks | null {
    return marks && seekableVideo() ? marks : null;
  }

  /** The video's length is known and shorter than Advance after. */
  function videoShorterThanTimer(): boolean {
    const length = elements!.video.duration;
    return Number.isFinite(length) && length > 0 && length < store.advanceAfterSeconds.peek();
  }

  /**
   * The video's timer advances it: in Timer mode, and in either mode for a video shorter than Advance after that Repeat
   * one repeats while autoplay goes on.
   */
  function videoTimerApplies(): boolean {
    return autoplayGoesOn() && (store.autoplayMode.peek() === "timer" || (repeatsOne() && videoShorterThanTimer()));
  }

  /**
   * In Timer mode, while Repeat one holds autoplay, a video repeats a stretch of Advance after seconds, which steps aside
   * while the loop is on.
   */
  function stretchApplies(): boolean {
    return (
      store.autoplay.peek() &&
      repeatsOne() &&
      store.repeatOneStopsAutoplay.peek() &&
      store.autoplayMode.peek() === "timer" &&
      marks === null
    );
  }

  /** The stretch ends Advance after seconds from its start, or at the video's end when that comes first. */
  function stretchEnd(): number {
    const end = stretchStart + store.advanceAfterSeconds.peek();
    const duration = elements!.video.duration;
    return Number.isFinite(duration) ? Math.min(end, duration) : end;
  }

  /**
   * Where Timer mode's stretch starts for a position: there, or, at the video's end, Advance after seconds before it, or
   * at 0 for a shorter video.
   */
  function stretchStartAt(position: number): number {
    const duration = elements!.video.duration;
    return position >= duration ? Math.max(0, duration - store.advanceAfterSeconds.peek()) : position;
  }

  /** Timer mode's stretch is the whole video, from its start to its end. */
  function stretchIsWholeVideo(): boolean {
    const duration = elements!.video.duration;
    return stretchStart === 0 && Number.isFinite(duration) && duration > 0 && stretchEnd() >= duration;
  }

  /**
   * With Repeat one, the whole video repeats rather than letting autoplay go on at its end: with Autoplay off, while
   * Repeat one holds autoplay, and while it is shorter than Advance after until, in Normal mode, its timer has run.
   */
  function videoRepeats(): boolean {
    return repeatsOne() && (!autoplayGoesOn() || (videoShorterThanTimer() && !videoTimerDone));
  }

  /**
   * The browser repeats the video itself, without a pause or its end, while the loop's markers are at its start and end,
   * or, with the loop off, while Repeat one repeats it whole and Timer mode's stretch doesn't apply, or while that
   * stretch is the whole video. Any other stretch, Timer mode's or the loop's, the player takes back to its start itself.
   */
  function videoLoops(): boolean {
    if (marks) {
      const video = seekableVideo();
      return video !== null && marksWholeVideo(marks, video.duration);
    }
    if (!repeatsOne()) return false;
    if (stretchApplies()) return stretchIsWholeVideo();
    return videoRepeats();
  }

  /**
   * Brings the video in line with Autoplay, Repeat, the loop, the autoplay settings, and whether it plays: its timer runs or holds
   * with its time, the browser repeats it or not, and Timer mode's stretch starts where the video is when it starts to
   * apply, or, for a video at its end, where a seek to its end starts it, with the video, and shows on the scrub bar.
   */
  function syncVideo(): void {
    if (!elements || !videoShown() || !armedFor("video")) return;
    const { video } = elements;
    const applies = stretchApplies();
    if (applies && !stretching) {
      stretchStart = stretchStartAt(video.currentTime);
      if (stretchStart !== video.currentTime) {
        moveVideo(stretchStart);
      }
    }
    stretching = applies;
    if (videoTimerApplies() && videoStarted && !videoPaused() && recovery.phase === "none") {
      videoTimer.resume();
    } else {
      videoTimer.hold();
    }
    video.loop = videoLoops();
    showStretch();
  }

  /**
   * Shows the stretch that repeats faintly behind the scrub bar, once the video's length places it, and hides it
   * otherwise: the loop's, marked as it is, or Timer mode's. The markers' places follow.
   */
  function showStretch(): void {
    if (!elements) return;
    const { seekStretch } = elements;
    const video = seekableVideo();
    const marked = video ? marks : null;
    const shown = !!video && (marked !== null || stretching);
    seekStretch.hidden = !shown;
    if (video && shown) {
      const [from, to] = marked ? [marked.start, marked.end] : [stretchStart, stretchEnd()];
      seekStretch.style.setProperty("--loop-from", String(from / video.duration));
      seekStretch.style.setProperty("--loop-to", String(to / video.duration));
    }
    seekStretch.classList.toggle("marked", marked !== null);
    showLoopMarks(video?.duration ?? null);
  }

  /** The loop's markers' places, as parts of the video's `duration`, or none while it's off or the length isn't known. */
  function showLoopMarks(duration: number | null): void {
    const places = marks && duration !== null ? { start: marks.start / duration, end: marks.end / duration } : null;
    const shown = loopMarkPlaces.peek();
    if (shown?.start !== places?.start || shown?.end !== places?.end) {
      loopMarkPlaces.value = places;
    }
  }

  /**
   * Timer mode's stretch goes back to its start once the video reaches the stretch's end, checked on each time update and
   * animation frame; one that ends at the video's end starts over when the video ends.
   */
  function repeatStretch(): void {
    if (!stretching || !elements) return;
    const { video } = elements;
    const end = stretchEnd();
    if (end < video.duration && video.currentTime >= end) {
      moveVideo(stretchStart);
    }
  }

  /**
   * A video that plays up to the end marker, checked on each time update and animation frame from where it was last
   * checked, goes back to the start marker. A seek past the end marker doesn't reach it, so the video plays on to its
   * end, and an end marker at the video's end is reached when the video ends.
   */
  function repeatMarkedStretch(): void {
    const stretch = markedStretch();
    if (!stretch) return;
    const position = elements!.video.currentTime;
    const reached = stretch.end < elements!.video.duration && checkedAt < stretch.end && position >= stretch.end;
    checkedAt = position;
    if (reached) {
      moveVideo(stretch.start);
    }
  }

  /**
   * Goes back from the video's end to `position` and plays on, a repeat: nothing loads, shows Loading…, logs, or is
   * recorded again.
   */
  function restartFromEnd(position: number): void {
    const { video } = elements!;
    restartingFromEnd = true;
    moveVideo(position);
    void audio.play(video).catch(() => {
      restartingFromEnd = false;
    });
  }

  /**
   * The loop's markers changed by a set or the end of a drag, which turns it on: a video now outside the stretch goes to
   * the start marker, and playback follows them.
   */
  function followMarksChange(): void {
    const stretch = markedStretch();
    const position = stretch ? positionAfterMarksChange(videoPosition(), stretch) : null;
    if (position !== null) {
      moveVideo(position);
      showTime();
    }
    syncVideo();
    showPlayState();
  }

  /** Sets a loop marker at `seconds`, turning the loop on, on a video whose length is known that hasn't failed. */
  function markAt(which: LoopMark, seconds: number): void {
    const video = seekableVideo();
    if (!video || mediaFailed.peek()) return;
    marks = setLoopMark(marks, which, seconds, video.duration);
    followMarksChange();
  }

  /** Turns the loop on, with its markers at the video's start and end, or off, as `Player.setLoop` says. */
  function setLoop(on: boolean): void {
    if (!on) {
      if (!marks) return;
      marks = null;
      syncVideo();
      showPlayState();
      return;
    }
    const video = seekableVideo();
    if (marks || !video || mediaFailed.peek()) return;
    marks = wholeVideoMarks(video.duration);
    followMarksChange();
  }

  /**
   * Follows a change of the Repeat in effect, as the store's `setRepeat` or a queue going to or from one file makes it, or
   * of the autoplay settings: a photo keeps its time, as Repeat one starts or stops repeating it.
   */
  function followRepeatInEffect(): void {
    followRepeatChange();
    syncVideo();
    showPlayState();
  }

  /** Auto-Pause has nothing of what shows to resume. */
  function dropAutoPaused(): void {
    autoPausedVideo = false;
    autoHeldPhoto = false;
  }

  /** The user played or paused, which Auto-Pause then leaves as it is. */
  function handBackToUser(): void {
    autoPauseHolds = false;
    dropAutoPaused();
    followAutoPauseInCount();
  }

  /** Shows Play/Pause and the scrub bar for what plays: a video, a photo, or nothing yet. */
  function showPlayState(): void {
    if (photoShown()) {
      const barShown = photoBarShown();
      playButton.value = { disabled: !barShown, showsPause: barShown && photoTimer.running };
      seekBar.value = { disabled: !barShown, label: "Photo timer" };
      showPhotoTime();
    } else {
      playButton.value = { disabled: false, showsPause: !!store.current.peek() && videoShown() && !videoPaused() };
      seekBar.value = { disabled: !videoShown() || videoLengthUnknown(), label: "Seek" };
    }
    const play = playButton.peek();
    // The browser pauses a video at its end just before its `ended`, which repeats it or moves on, so that pause
    // doesn't wait for the user. Neither does the time between items, once an item starts and before its media shows,
    // as while a queue step waits for its fresh session.
    const movesOn = videoShown() && elements!.video.ended && (stretching || marks !== null || autoplayGoesOn());
    const betweenItems = !!store.current.peek() && !videoShown() && !photoShown();
    paused.value = !play.disabled && !play.showsPause && !movesOn && !betweenItems;
    moveBarWhilePlaying();
  }

  /**
   * Moves the bar every animation frame while a video plays, or a photo's timer runs while the bar shows it, so it
   * moves smoothly, and stops once it pauses. The time it shows still changes once a second.
   */
  function moveBarWhilePlaying(): void {
    const moves = photoShown() ? photoBarShown() && photoTimer.running : videoShown() && !videoPaused();
    if (moves && frameId === null) {
      frameId = frames.request(moveBar);
    } else if (!moves) {
      stopMovingBar();
    }
  }

  function moveBar(): void {
    frameId = null;
    if (photoShown()) {
      showPhotoTime();
    } else if (jump !== "waiting") {
      // The play from the start before a jump readies the stream, so the bar keeps the place it jumps to.
      repeatStretch();
      repeatMarkedStretch();
      showTime();
    }
    moveBarWhilePlaying();
  }

  function stopMovingBar(): void {
    if (frameId !== null) {
      frames.cancel(frameId);
      frameId = null;
    }
  }

  /** While the bar shows a photo's timer, it fills as the timer runs; otherwise it is empty and the time 0:00 / 0:00. */
  function showPhotoTime(): void {
    if (!elements || !photoShown()) return;
    if (!photoBarShown()) {
      setSeekBar("0");
      timeText.value = NO_TIME;
      return;
    }
    const seconds = photoTimer.length / 1000;
    const elapsed = photoTimer.elapsed() / 1000;
    setSeekBar(String(elapsed), String(seconds));
    timeText.value = formatPlaybackPosition(elapsed, seconds);
  }

  /**
   * The photo has shown for its timer, which counts its play, since the timer started as the photo began to load, a
   * moment before its count. It advances while autoplay goes on. Otherwise it repeats: it stays on screen and only its
   * timer starts over, so it neither loads again nor counts another play.
   */
  function photoTimerEnded(): void {
    if (photoCount.active) countPlay();
    if (!autoplayGoesOn()) {
      photoTimer.start(advanceAfterMs());
      showPlayState();
      return;
    }
    showPlayState();
    advance();
  }

  /** Timer mode advances the video; in Normal mode, a short video Repeat one repeats finishes the repeat in progress first. */
  function videoTimerEnded(): void {
    if (!videoShown()) return;
    if (store.autoplayMode.peek() === "timer") {
      log.info({ op: "AdvanceTimer", msg: "The video's timer ran out." });
      advance();
      return;
    }
    videoTimerDone = true;
    syncVideo();
  }

  /**
   * The Repeat in effect, or Repeat one stops autoplay, changed while a photo shows, and the photo keeps its time. With
   * Autoplay off and Repeat one off its timer stops. One that wasn't set, or had ended, starts from its full time when the
   * photo now repeats, and one the user held runs on once the bar no longer shows it, since Play can't resume it then;
   * one Auto-Pause holds stays held.
   */
  function followRepeatChange(): void {
    if (!photoShown()) return;
    if (!photoTimerRuns()) {
      photoTimer.clear();
    } else if (!photoTimer.active) {
      if (!autoplayGoesOn()) {
        photoTimer.start(advanceAfterMs());
      }
    } else if (!photoTimer.running && !autoHeldPhoto && !photoBarShown()) {
      photoTimer.resume();
    }
  }

  /**
   * The media of the attempt playing now has loaded, failed, or been paused, so the player no longer waits for it.
   * Loading… keeps showing while a pick or a library play still waits.
   */
  function mediaSettled(): void {
    store.loading.release("media");
  }

  /**
   * The browser refused the attempt's video play, as when it blocks autoplay, which leaves it waiting for the user. A
   * source that fails refuses its play just after its error, whose handling holds Loading… until it knows why, so that
   * refusal changes nothing. A refusal that arrives after another attempt has started is that earlier play's, cut short
   * by the new source.
   */
  function playRefused(attemptId: number): void {
    if (store.playAttemptId.peek() === attemptId && recovery.phase === "none") {
      mediaSettled();
    }
  }

  /** An attempt is stale once another item or attempt has started; its events are only traced. */
  function isStale(attempt: ArmedAttempt): boolean {
    const current = store.current.peek();
    return !current || current.itemId !== attempt.itemId || store.playAttemptId.peek() !== attempt.attemptId;
  }

  function armedFor(mediaType: ArmedAttempt["mediaType"]): ArmedAttempt | null {
    return armed?.mediaType === mediaType ? armed : null;
  }

  /** Logs a loading event of the playing attempt's video, as {@link createVideoEventLog} says. */
  function logLoading(event: LoggedVideoEvent): void {
    const attempt = armedFor("video");
    if (!attempt || isStale(attempt) || !elements) return;
    logVideoEvent(attempt.attemptId, event, elements.video);
  }

  function showTime(): void {
    if (!elements || !elements.video.duration) return;
    const position = videoPosition();
    timeText.value = formatPlaybackPosition(position, elements.video.duration);
    setSeekBar(videoLengthUnknown() ? "0" : String(position));
  }

  /** Sets the scrub bar's value, and its length when given, with the orange its track draws up to the value. */
  function setSeekBar(value: string, max?: string): void {
    const { seekSlider } = elements!;
    if (max !== undefined) seekSlider.max = max;
    seekSlider.value = value;
    fillSeekBar();
  }

  /** The scrub bar's track draws orange up to its value, as a part of its length, and none while it has no length. */
  function fillSeekBar(): void {
    const { seekSlider, seekWrap } = elements!;
    const length = Number(seekSlider.max);
    seekWrap.style.setProperty("--fill", String(length > 0 ? Number(seekSlider.value) / length : 0));
  }

  /**
   * Starts a play attempt for `item`: the last item stops at once, Loading… holds until the media plays, loads, or
   * fails, and its play counts once enough of it has been watched, unless it's a reload's reopen of a play that had
   * `counted`. A video with a play to count reads the end window again. The media loads with `loadMedia`.
   */
  function beginAttempt(item: PlayingItem, origin: AttemptOrigin, { counted = false }: { counted?: boolean } = {}): number {
    store.playAttemptId.value += 1;
    const attemptId = store.playAttemptId.peek();
    attemptOrigin = origin;
    flow = asked[origin] ?? { op: "PlayItem", trace: newTrace() };
    delete asked[origin];
    // Every attempt waits for its media, a queue step or a photo shown again too, until it plays, loads, or fails.
    store.loading.hold("media");
    log.info({ msg: "Starting an item.", data: { mediaType: item.mediaType } });
    unload();
    uncountedPlay = counted ? null : item;
    if (uncountedPlay && item.mediaType === "video") readEndWindow();
    elements!.emptyState.style.display = "none";
    showPlayState();
    return attemptId;
  }

  /**
   * Stops the last item at once and lets go of everything it had: its timers, its loop markers and stretch, its
   * failure's handling, what Auto-Pause held of it, and its media, so its elements hide and the bar shows nothing.
   */
  function unload(): void {
    const { video, photo } = elements!;
    // The video being left settles where it is, Stop's included.
    savePlace(true);
    photoTimer.clear();
    photoCount.clear();
    videoTimer.clear();
    videoStarted = false;
    videoTimerDone = false;
    recovery.reset();
    sessionWaiting = false;
    // The item a held failure was of is gone, so the failure is only logged, and a library choice going ahead now plays, or gave way to this play.
    choiceStarting = false;
    if (heldFailure) logMediaFailure(log, heldFailure.attempt, heldFailure.cause);
    heldFailure = null;
    // What Auto-Pause held of the last item has nothing left to resume.
    dropAutoPaused();
    // A new item's stretch starts at its start, its frames are timed anew, and the seek indicator's total starts over. It
    // starts without the loop, even the same item played again.
    frameClock.reset();
    seekIndicator.clear();
    stretchStart = 0;
    stretching = false;
    restartingFromEnd = false;
    marks = null;
    marksBeforeDrag = null;
    checkedAt = 0;
    playedTo = 0;
    armed = null;
    resumeAt = null;
    reopening = false;
    uncountedPlay = null;
    // The last item hides before it stops, so its video's pause, however soon its event comes, finds nothing shown and
    // doesn't wait for the user.
    video.style.display = "none";
    photo.style.display = "none";
    heldFrame!.release();
    // The last item stops at once, so a pause still fading out has nothing left to do.
    audio.cancelPause();
    video.pause();
    videoSource.release(video);
    stopStartLimit();
    stopStallWatch();
    stallWait = STALL_CHECK_MS;
    stillSince = null;
    endJump();
    video.src = "";
    photo.src = "";
    // The bar starts empty, so it never shows the last item's time, nor the last item's stretch or loop.
    setSeekBar("0");
    showStretch();
  }

  /** Plays `stream` in `video` from `resumeAt`, or its start, as the stream a new element takes over. */
  function playStream(video: VideoElement, stream: PlaybackStream): void {
    videoStream = stream;
    // The stream is asked for now, so its time unused starts over, until the video plays.
    stillSince = Date.now();
    videoSource.attach(video, stream, api.url(stream.streamUrl), { startAt: resumeAt ?? 0, failed: (failure) => videoSourceFailed({ kind: "hls", ...failure }) });
    endJump();
    if (resumeAt !== null && resumeAt > 0 && !stream.encodesVideo && videoSource.playsItself(stream)) {
      jump = "waiting";
      video.style.visibility = "hidden";
      audio.setSilenced(true);
    }
    stopStartLimit();
    const until = stream.delivery === "progressive" ? "metadata" : stream.encodesVideo ? null : "place";
    if (until === null) return;
    const timer = setTimeout(() => {
      startLimit = null;
      // It never played at its place, so it fails as a video that hasn't played, which retries it through a stream that
      // encodes it, rather than as one that had, which would play on through the same stream.
      videoStarted = false;
      videoSourceFailed({ kind: until === "metadata" ? "loadTimeout" : "startTimeout", timeoutMs: VIDEO_START_LIMIT_MS });
    }, VIDEO_START_LIMIT_MS);
    startLimit = { timer, until };
  }

  /** The video shows and sounds again, its jump done, or its stream let go of. */
  function endJump(): void {
    if (jump === null) return;
    jump = null;
    if (elements) elements.video.style.visibility = "";
    audio.setSilenced(false);
  }

  /**
   * Moves the video to `resumeAt`: a play of a video with a saved place, or a reload's reopen, starts there, with Timer
   * mode's stretch from there, as a seek does; a fresh source for a video already playing goes on from where it was, in
   * its stretch.
   */
  function seekToResume(): void {
    const position = resumeAt!;
    resumeAt = null;
    if (jump !== null) jump = "seeking";
    if (videoStarted) {
      moveVideo(position);
    } else {
      seekVideoTo(position);
    }
  }

  /** The attempt's video plays at its place, as its `playing` event says, or a jump's seek that ended with the data to play on. */
  function playedAtPlace(): void {
    loadedAtPlace(true);
    heldFrame!.release();
    // A repeat from the video's end only plays on, so it logs nothing.
    const repeat = restartingFromEnd;
    restartingFromEnd = false;
    if (!repeat) {
      log.info({ msg: "Playing.", data: { mediaType: "video" } });
    }
    mediaSettled();
    // A file loaded, so the files skipped before it no longer count as in a row, and a reopen has played.
    skips = 0;
    reopening = false;
    videoStarted = true;
    // Once it plays again after a recovery, a later failure, such as another server restart, recovers too.
    recovery.streamLoaded();
    syncVideo();
    // A `playing` without a move, as a browser stuck on a lost stream may fire again and again, keeps the watch running.
    if (elements!.video.currentTime !== stallWatch?.at) {
      videoMoved();
    }
  }

  /** Stops the video's start limit, once it has started, its source failed, or it was let go of. */
  function stopStartLimit(): void {
    if (startLimit === null) return;
    clearTimeout(startLimit.timer);
    startLimit = null;
  }

  /**
   * The video should be moving: it has played, plays now, and nothing has failed. Before it first plays, its start limit
   * decides when it has hung, and so it does while it jumps to its place, from before the stall watch starts until the
   * jump ends. A video at its end is paused.
   */
  function videoMeantToMove(): boolean {
    if (!elements || !armedFor("video") || !videoShown() || !videoStarted) return false;
    return recovery.phase === "none" && !videoPaused();
  }

  /**
   * Starts the stall watch again, from where the video is now, while the video should be moving, and stops it otherwise.
   * Once it has gone `stallWait` without the video moving, the player asks about the video's stream.
   */
  function watchForStall(): void {
    stopStallWatch();
    if (!videoMeantToMove()) return;
    const watch: NonNullable<typeof stallWatch> = { timer: null, at: elements!.video.currentTime };
    watch.timer = setTimeout(() => {
      watch.timer = null;
      // A page the browser held back, as in the background, may have missed the time updates of a move.
      if (elements !== null && elements.video.currentTime !== watch.at) {
        videoMoved();
      } else if (videoMeantToMove()) {
        checkStream("stall");
      } else {
        stopStallWatch();
      }
    }, stallWait);
    stallWatch = watch;
  }

  /** The video moved, or plays with the data to move, so the stall watch starts over at {@link STALL_CHECK_MS}. */
  function videoMoved(): void {
    stallWait = STALL_CHECK_MS;
    watchForStall();
  }

  function stopStallWatch(): void {
    if (stallWatch === null) return;
    if (stallWatch.timer !== null) clearTimeout(stallWatch.timer);
    stallWatch = null;
  }

  /**
   * Asks about the stream of the video playing now, as `PlaybackRecovery.streamState` says, after it stalled or as it
   * plays after a long pause, once at a time. A stream the server no longer has fails the video as its element's error
   * would, which plays it on from a fresh session, its picture held, and one the server refused fails it as hls.js's
   * `503` does, which stops on the server's reason. Otherwise the stall watch starts again, waiting twice as long, up to
   * {@link STALL_CHECK_MAX_MS}, after a stall's check the server answered, or didn't in time, while the watch that asked
   * still runs, the video where it found it: not when the video moved, paused, or played meanwhile, nor after a check that
   * asked nothing or couldn't reach the server.
   */
  function checkStream(check: StreamCheck): void {
    const attempt = armedFor("video");
    if (!attempt || streamCheckFor === attempt) return;
    streamCheckFor = attempt;
    const watch = check === "stall" ? stallWatch : null;
    void recovery.streamState(attempt, check).then((state) => {
      if (streamCheckFor === attempt) streamCheckFor = null;
      if (state === "lost") {
        videoSourceFailed({ kind: "streamLost" });
      } else if (state === "refused") {
        videoSourceFailed({ kind: "streamRefused" });
      } else if (armed === attempt) {
        if (state === "kept" && watch !== null && stallWatch === watch && elements?.video.currentTime === watch.at) {
          stallWait = Math.min(stallWait * 2, STALL_CHECK_MAX_MS);
        }
        watchForStall();
      }
    });
  }

  /**
   * The video plays, after being still since `stillSince`: a play after {@link LONG_PAUSE_MS} or more asks about its
   * stream at once, since it may have been lost meanwhile, while the play goes on from what the browser has buffered.
   */
  function playedAfterStill(): void {
    const still = stillSince === null ? 0 : Date.now() - stillSince;
    stillSince = null;
    if (still >= LONG_PAUSE_MS) checkStream("play");
  }

  /**
   * The video's stream has loaded at its place once it can play there: with its resume seek made and done, and the data
   * to play on, whether it plays or Auto-Pause or the user holds it. `hasData` is whether the event says so, as `playing`
   * and `canplay` do. A video held paused, which iOS's Safari may never buffer ahead for, has once its seek ends with the
   * picture at its place. That meets a copied stream's start limit, and makes a fresh session's stream one a later
   * failure or check treats as one that has played.
   */
  function loadedAtPlace(hasData: boolean): void {
    if (!elements || !armedFor("video")) return;
    const { video } = elements;
    const ready = video.paused ? HAVE_CURRENT_DATA : HAVE_FUTURE_DATA;
    if (resumeAt !== null || video.seeking || !(hasData || video.readyState >= ready)) return;
    if (startLimit?.until === "place") stopStartLimit();
    recovery.streamLoaded();
  }

  /** The video's source failed, for `cause`, which fails its attempt unless a newer one has taken over. */
  function videoSourceFailed(cause: FailureCause): void {
    stopStartLimit();
    const attempt = armedFor("video");
    if (!attempt) return;
    // A source that fails fires no pause, so the video still reads as playing; its bar has nothing more to show.
    mediaFailedNow(attempt, cause);
  }

  /**
   * Shows the attempt's photo, or loads and plays its video, from `stream`, which becomes the item's. While Auto-Pause
   * holds playback, the video loads paused and the photo's timer holds, for Auto-Resume to play, and Loading… ends, as
   * Auto-Pause ends a media load's wait. `paused` loads it paused the same way, as the user left it, for the user's own
   * play.
   */
  function loadMedia(item: PlayingItem, stream: PlaybackStream, attemptId: number, { paused = false }: { paused?: boolean } = {}): void {
    const { video, photo } = elements!;
    item.stream = stream;

    if (item.mediaType === "photo") {
      armed = { mediaType: "photo", itemId: item.itemId, attemptId, flow };
      photo.src = api.url(stream.streamUrl);
      photo.style.display = "block";
      if (photoTimerRuns()) {
        photoTimer.start(advanceAfterMs());
        if (autoPauseHolds || paused) {
          photoTimer.hold();
          autoHeldPhoto = autoPauseHolds && !paused;
        }
      }
      showStretch();
    } else {
      // Until its metadata gives its length.
      timeText.value = NO_TIME;
      playStream(video, stream);
      video.style.display = "block";
      armed = { mediaType: "video", itemId: item.itemId, attemptId, flow };
      // Held until the video first plays.
      videoTimer.start(advanceAfterMs());
      videoTimer.hold();
      stretching = stretchApplies();
      syncVideo();
      if (autoPauseHolds) {
        autoPausedVideo = !paused;
      } else if (!paused) {
        void audio.play(video).catch(() => playRefused(attemptId));
      }
    }

    if (autoPauseHolds || paused) {
      mediaSettled();
      if (autoPausedVideo || autoHeldPhoto) {
        logAutoPause("pause", item.mediaType);
      }
    }
    showPlayState();
  }

  function logAutoPause(change: "pause" | "resume", mediaType: ArmedAttempt["mediaType"]): void {
    log.info({ op: "AutoPause", msg: "Auto-Pause changed playback.", data: { change, mediaType } });
  }

  /**
   * Plays the current item from where `origin` says it came from: with the stream its session's start gave it, as a
   * library choice's did, or, as for a random pick, once a fresh session starts. Either way a video resumes where it was
   * left, on any device.
   */
  function play(origin: AttemptOrigin): void {
    const item = store.current.peek();
    if (!item || !elements) return;
    const attemptId = beginAttempt(item, origin);
    if (!item.stream) {
      playWithSession(item, attemptId);
      return;
    }
    resumeFrom(item);
    loadMedia(item, item.stream, attemptId);
  }

  /**
   * The video starts at the place the server keeps for it, from its session's answer, once its metadata loads, as every
   * play's does but a reload's reopen, which keeps its own place.
   */
  function resumeFrom(answered: PlaybackItem): void {
    if (answered.mediaType === "video" && answered.resumePosition) {
      resumeAt = answered.resumePosition.positionSeconds;
    }
  }

  /** The entry a step through the queue reaches, as `AppStore.stepQueue` says, or null when there's none. */
  function queueStepTarget(step: -1 | 1): number | null {
    const queue = { entries: store.queue.peek(), index: store.queueIndex.peek() };
    return stepTarget(queue, step, store.current.peek() !== null, store.repeatInEffect.peek() === "all");
  }

  /**
   * Steps through the queue, forward or back, as `AppStore.stepQueue` says, and plays the entry it reaches. Returns false
   * when there's no entry to step to. While the server runs without a library, no session can start, so it shows the
   * notice a pick shows and moves nothing.
   */
  function stepQueue(step: -1 | 1): boolean {
    if (queueStepTarget(step) === null) return false;
    if (refusedWithoutLibrary()) return true;
    store.stepQueue(step);
    playEntered(step < 0 ? "back" : "forward");
    return true;
  }

  /**
   * Plays the queue's entry that just became the playing item once a fresh session starts, resuming a video where it
   * was left, and counting its one play once enough of it has been watched, unless Don't record plays is on.
   */
  function playEntered(origin: AttemptOrigin): void {
    if (!elements) return;
    const item = store.current.peek()!;
    playWithSession(item, beginAttempt(item, origin));
  }

  /** While the server runs without a library, nothing can play: a play shows the notice saying so, and does nothing else. */
  function refusedWithoutLibrary(): boolean {
    const refusal = playRefusalNotice(store);
    if (!refusal) return false;
    settleFailedMedia();
    void dialogs.notice(refusal);
    return true;
  }

  /** The hints each session's start sends, read the first time one asks, and written to `last.log` then. */
  function playbackHints(): PlaybackHints {
    if (!hints) {
      hints = readPlaybackHints(canPlayType, options.userAgent ?? navigator.userAgent);
      log.info({ op: "ReadPlaybackHints", msg: "Read what the browser says it plays.", data: hintFlags(hints) });
    }
    return hints;
  }

  /**
   * A session start for the item `itemId` from this page, with the browser's hints, saying with `playbackFailed` that the
   * browser failed to play the item's last session.
   */
  function sessionRequest(itemId: string, { playbackFailed = false }: { playbackFailed?: boolean } = {}): SessionStartRequest {
    const { clientId, sessionId } = store.identity;
    return { itemId, hints: playbackHints(), ...(playbackFailed ? { playbackFailed } : {}), clientId, sessionId };
  }

  /**
   * Starts a fresh session for the item `itemId` with the browser's hints, which counts no play, and loads what its stream
   * needs to play here, such as hls.js. A chunk that doesn't load fails the start, as one that can't reach the server does.
   */
  async function requestSession(
    itemId: string,
    play: PlaybackFlow = flow,
    options: { playbackFailed?: boolean } = {}
  ): Promise<TimedOutcome<SessionStartResult>> {
    const outcome = await startPlaybackSession(api, sessionRequest(itemId, options), play.trace);
    if (outcome.kind !== "answered" || !outcome.value.ok) return outcome;
    try {
      await videoSource.prepare(sessionStream(outcome.value.started));
    } catch (error) {
      log.warn({ msg: "The HLS player didn't load.", ex: error }, { flow: play });
      return { kind: "failed", error };
    }
    return outcome;
  }

  async function startSession(itemId: string, play?: PlaybackFlow, options?: { playbackFailed?: boolean }): Promise<SessionAnswer> {
    return sessionAnswer(await requestSession(itemId, play, options));
  }

  function sessionAnswer(outcome: TimedOutcome<SessionStartResult>): SessionAnswer {
    if (outcome.kind === "timedOut") return { kind: "timedOut" };
    if (outcome.kind === "failed") {
      if (outcome.error instanceof UnauthorizedError) return { kind: "unauthorized" };
      if (outcome.error instanceof ServerUnreachableError) return { kind: "unreachable" };
      return { kind: "error", error: outcome.error };
    }
    const result = outcome.value;
    return result.ok ? { kind: "started", start: result.started } : { kind: "refused", result };
  }

  /** The status the server refused a session's start with, for a log entry. */
  function refusedStatus(answer: SessionAnswer): number | undefined {
    return answer.kind === "refused" ? answer.result.refusal.status : undefined;
  }

  /** What failed a session's start that was neither refused nor unanswered, for a log entry. */
  function answerError(answer: SessionAnswer): unknown {
    return answer.kind === "error" ? answer.error : undefined;
  }

  /** The favorite, blacklist, rating, title, and path a session's start gives its item. */
  function answerRead(answered: PlaybackItem): ItemRead {
    return {
      isFavorite: answered.isFavorite === true,
      isBlacklisted: answered.isBlacklisted === true,
      rating: answered.rating ?? null,
      title: answered.title ?? null,
      path: answered.id
    };
  }

  /**
   * A session start the server refused or didn't answer: a 404 means the file is missing, a 5xx or no answer that it
   * couldn't load, and anything else stops on the library play's message for it. A 401 shows only the pairing prompt.
   */
  function sessionStartFailed(attempt: ArmedAttempt, answer: Exclude<SessionAnswer, { kind: "started" }>, step: SessionStep): void {
    if (answer.kind !== "unauthorized") {
      log.warn(
        {
          op: step === "start" ? undefined : "RecoverPlayback",
          msg: "A playback session didn't start.",
          data: { step, reason: answer.kind, statusCode: refusedStatus(answer) },
          ex: answerError(answer)
        },
        attempt
      );
    }
    switch (answer.kind) {
      case "unauthorized":
        stopSilently();
        return;
      case "refused": {
        const { refusal } = answer.result;
        if (refusal.status === 404) {
          failed(attempt, "missing");
        } else if (refusal.status >= 500) {
          failed(attempt, "unreadable");
        } else {
          stopOn(playRefusalFailure(refusal, attempt.mediaType));
        }
        return;
      }
      case "timedOut":
      case "unreachable":
      case "error":
        failed(attempt, "unreadable");
        return;
    }
  }

  /**
   * Plays an attempt that has no stream yet, a random pick or a queue step, once a fresh session starts. It waits for
   * the profile's values, so its play counts as `recordsPlays` says once enough of it has been watched. The session's
   * item becomes the playing item and its entry's, so a change made while the entry wasn't playing shows, and a video
   * resumes where its answer says it was left.
   */
  function playWithSession(item: PlayingItem, attemptId: number): void {
    sessionWaiting = true;
    void startAndLoad(item, attemptId);
  }

  async function startAndLoad(item: PlayingItem, attemptId: number): Promise<void> {
    const attempt: ArmedAttempt = { mediaType: item.mediaType, itemId: item.itemId, attemptId, flow };
    const stale = () => {
      if (elements && !isStale(attempt)) {
        return false;
      }
      logLate(log, attempt, "sessionStart");
      return true;
    };
    if (!store.profileReady.peek()) {
      const load = await profileLoader.ensureLoaded();
      if (stale()) {
        return;
      }
      if (!loadedOrNotice(dialogs, load)) {
        sessionWaiting = false;
        stopSilently();
        return;
      }
    }
    const answer = await startSession(item.itemId);
    if (!isStale(attempt)) {
      sessionWaiting = false;
    }
    if (stale()) {
      return;
    }
    if (answer.kind !== "started") {
      sessionStartFailed(attempt, answer, "start");
      return;
    }
    const answered: PlayingItem = { ...answer.start.item, stream: null };
    store.takePlaying(answered);
    takeItemRead(item.itemId, answerRead(answer.start.item));
    resumeFrom(answer.start.item);
    loadMedia(answered, sessionStream(answer.start), attemptId);
  }

  /**
   * Plays the attempt's media on from a fresh session's stream: a photo shows again, and a video goes on from
   * `position`, playing unless the user or Auto-Pause paused it while it waited.
   */
  function playFreshStream(attempt: ArmedAttempt, item: PlayingItem, stream: PlaybackStream, position: number): void {
    if (attempt.mediaType === "photo") {
      loadMedia(item, stream, attempt.attemptId);
      return;
    }
    item.stream = stream;
    const { video } = elements!;
    // A source that fails fires no pause, so the video reads as paused only once the user or Auto-Pause paused it.
    const playing = !videoPaused();
    // A new source pauses the video, so playing it again plays it on.
    audio.cancelPause();
    video.pause();
    // A new source empties the picture until it shows its own, at its place, so the picture held until then stands in,
    // or, during a jump, whatever stood in for it, since the video's own picture is still the stream's start.
    if (jump === null) {
      heldFrame!.hold(video);
    }
    // Its metadata seeks it to where it was.
    resumeAt = position;
    playStream(video, stream);
    if (playing) {
      void audio.play(video).catch(() => playRefused(attempt.attemptId));
    } else {
      mediaSettled();
    }
    showPlayState();
    syncVideo();
  }

  /**
   * The attempt's media failed, for `cause`: its timers hold and its bar stops, and failure recovery decides what
   * follows. One of an attempt another has taken over from changes nothing.
   */
  function mediaFailedNow(attempt: ArmedAttempt, cause: FailureCause): void {
    if (isStale(attempt)) {
      logMediaFailure(log, attempt, cause);
      return;
    }
    // Nothing more is asked about a stream that has failed.
    stopStallWatch();
    // A library choice's session start may have ended this stream, so its failure waits for the start's answer.
    if (choiceStarting) {
      heldFailure = { attempt, cause };
      return;
    }
    // A failure already handled, such as one from an element a new one took over from, changes nothing.
    if (recovery.phase !== "none") {
      logMediaFailure(log, attempt, cause);
      return;
    }
    // A fresh source that fails too shows no picture of its own, so the held one would stay over it.
    heldFrame!.release();
    stopMovingBar();
    videoTimer.hold();
    photoTimer.hold();
    if (photoShown()) {
      showPlayState();
    }
    recovery.handleFailure(attempt, cause);
  }

  /**
   * Goes on from a failure whose cause is known. A file this browser can't play, or a missing one, reached forward or
   * back is skipped in the same direction with a Skipped files popup, up to ten in a row, and a random pick by picking
   * again, with Insert for one Insert put after the playing item; Previous at the oldest entry has nowhere to go, unless
   * Repeat all wraps it to the newest. A skip never lands on the file that failed, since Repeat all with one file queued
   * acts as Repeat one, which doesn't wrap. Anything else stops on its message.
   */
  function failed(attempt: ArmedAttempt, failure: MediaFailure): void {
    if (reopening) {
      log.warn({ op: "ReopenPlayback", msg: "The reopened item failed.", data: { reason: failure } });
      empty(false);
      return;
    }
    recovery.goOn();
    const fileName = playingFileName(store.current.peek()!);
    const atOldest = attemptOrigin === "back" && queueStepTarget(-1) === null;
    const chosen = attemptOrigin === "library" || attemptOrigin === "reopened";
    if (failure === "unreadable" || chosen || skips >= SKIP_LIMIT || atOldest) {
      stopOn(mediaFailureMessage(attempt.mediaType, failure, fileName));
      return;
    }
    skips += 1;
    notifications.notify({ kind: "skips", text: skipText(failure), detail: fileName, key: "skip" });
    if (attemptOrigin === "back") {
      stepQueue(-1);
    } else if (attemptOrigin === "inserted") {
      void pick("afterCurrent");
    } else if (attemptOrigin === "picked") {
      void pick();
    } else {
      advance();
    }
  }

  /**
   * The server can't make the attempt's stream, such as with an ffmpeg without libx264, so the player stops on its reason,
   * as a reload's reopen empties the player instead.
   */
  function streamFailed(refusal: HttpStatusError): void {
    if (reopening) {
      log.warn({ op: "ReopenPlayback", msg: "The reopened item failed.", data: { reason: "streamFailed" } });
      empty(false);
      return;
    }
    stopOn(requestFailure("Playback failed", refusal));
  }

  /**
   * Leaves nothing playing: the playing item unloads, the player's own waits for Loading… end, and Tap to play… shows.
   * The queue keeps its entries, and with `forgetPlace`, as Stop leaves it, counts as not started; without it, as a
   * reload's reopen failing leaves it, its index keeps marking the entry. A library play still waiting holds Loading…
   * until it answers, and plays.
   */
  function empty(forgetPlace: boolean): void {
    unload();
    store.loading.release("media");
    store.loading.release("pick");
    store.stopPlaying(forgetPlace);
    timeText.value = NO_TIME;
    elements!.emptyState.style.display = "";
    showPlayState();
  }

  /** Stops on a failure's notice: the photo's timer and the video's hold, so autoplay goes no further, and Loading… ends. */
  function stopOn(message: string): void {
    stopSilently();
    void dialogs.notice(message);
  }

  /**
   * Stops on a failure without a notice, as for a 401, whose pairing prompt is the only signal. Auto-Pause has nothing to
   * resume then, so a held photo's timer stays held.
   */
  function stopSilently(): void {
    dropAutoPaused();
    recovery.stop();
    stopMovingBar();
    photoTimer.hold();
    videoTimer.hold();
    mediaSettled();
    if (photoShown()) {
      showPlayState();
    }
  }

  function logStop(reason: "stop" | "queueLoaded" | "removed"): void {
    log.info({ op: "StopPlayback", msg: "The user stopped playback.", data: { reason } });
  }

  /** Stop, as `Player.stop` says. */
  function stop(): void {
    if (!elements) return;
    if (!store.current.peek()) {
      // A pick still waiting gives way, as below, and lets go of Loading….
      if (pickWaiting) {
        logStop("stop");
        userPressed();
        store.loading.release("pick");
      }
      return;
    }
    logStop("stop");
    // The user's own choice, which ends Auto-Pause's hold, and which a pick waiting since gives way to, as to a play
    // they started. A queue step waiting, or a failed item still recovering or asking about its file, finds nothing
    // playing and stops.
    userPressed();
    empty(true);
  }

  /** Counts the profile switches, so a pick's cycle numbers that answer after one are dropped. */
  let profileSwitches = 0;
  store.on("profileSwitched", () => {
    profileSwitches += 1;
  });

  /**
   * A play the user started, which starts the count of files skipped in a row over and ends Auto-Pause's hold, so the
   * item it starts plays. What Auto-Pause paused still resumes until an item starts, since a press can start nothing,
   * as Previous at the oldest entry or a pick that finds nothing doesn't.
   */
  function userStarted(): void {
    skips = 0;
    autoPauseHolds = false;
    followAutoPauseInCount();
  }

  /** A press that starts a play, counted as the user's from that moment, which then starts as `userStarted` says. */
  function userPressed(): void {
    userPlays += 1;
    userStarted();
  }

  /**
   * Picks with the applied filter and the Randomization tab's options, once the page holds the profile's values, and
   * puts the pick at the end of the queue or, with `afterCurrent`, right after the playing entry. Each answer brings
   * the profile's Shuffle cycle numbers. A pick that answers after the user started another play since it was last asked for, such as with Previous or a library
   * tile, is dropped, so the user's choice stands.
   */
  async function pick(placement: "end" | "afterCurrent" = "end"): Promise<void> {
    if (refusedWithoutLibrary()) return;
    // A full queue takes no pick, so nothing is asked for, and the Queue is full dialog says why.
    if (queueFull.blocks()) {
      settleFailedMedia();
      return;
    }

    pickAskedAt = userPlays;
    // A press while a pick is waiting sends nothing, and that pick shows Loading…, held again for a press after a Stop
    // let go of it.
    store.loading.hold("pick");
    if (pickWaiting) {
      return;
    }
    pickWaiting = true;
    if (!store.profileReady.peek() && !loadedOrNotice(dialogs, await profileLoader.ensureLoaded())) {
      pickWaiting = false;
      store.loading.release("pick");
      settleFailedMedia();
      return;
    }
    const switches = profileSwitches;
    const pickFlow: PlaybackFlow = { op: "RandomPickAndPlay", trace: newTrace() };
    const outcome = await sendRandomPick(
      (body, signal) => api.postJson("/api/random", body, { signal, trace: pickFlow.trace }),
      currentRandomPickRequest(store)
    );
    pickWaiting = false;
    // The cycle is the one of the profile the pick was sent in.
    if ((outcome.kind === "picked" || outcome.kind === "none") && switches === profileSwitches) {
      store.randomCycle.value = outcome.cycle;
    }
    try {
      if (outcome.kind !== "picked") {
        settleFailedMedia();
      }
      switch (outcome.kind) {
        case "timedOut":
          log.warn({ msg: "The random pick wasn't answered in time.", data: { timeoutMs: outcome.timeoutMs } }, { flow: pickFlow });
          void dialogs.notice(noAnswerFailure("Random selection failed"));
          return;
        case "unauthorized":
          // The request asked for pairing, whose prompt is the only signal.
          return;
        case "failed":
          log.warn({ msg: "The random pick failed.", ex: outcome.error }, { flow: pickFlow });
          noticeRequestFailure(dialogs, "Random selection failed", outcome.error);
          return;
        case "none":
          log.info({ msg: "No files were eligible for the random pick." }, { flow: pickFlow });
          void dialogs.notice("No eligible media for current filters.");
          return;
      }

      // The user started another play since the pick was last asked for, such as with Previous or a library tile, so
      // their choice stands. A skip on from a file that failed asks again, joining this pick, which it then takes.
      if (userPlays !== pickAskedAt) {
        log.info({ msg: "Dropped the random pick, since the user started another play." }, { flow: pickFlow });
        return;
      }

      // The media holds Loading… before the pick lets go of it, so a pick and its media load are one loading period.
      // A pick goes at the end of the queue, or right after the playing entry, wherever in it the press came from, keeping
      // every entry either way, but the oldest played ones Drop oldest files automatically drops in a full queue.
      // Its session starts once it plays.
      const picked: PlayingItem = { ...outcome.item, stream: null };
      if (placement === "afterCurrent") {
        store.playItem(picked, "next");
        asked.inserted = pickFlow;
        play("inserted");
      } else {
        store.playItem(picked, "end");
        asked.picked = pickFlow;
        play("picked");
      }
    } finally {
      store.loading.release("pick");
    }
  }

  /**
   * A pick that skipped on from a file that couldn't play, and then played nothing, leaves that file stopped, with
   * nothing loading and nothing for Auto-Pause to resume.
   */
  function settleFailedMedia(): void {
    if (recovery.settle()) {
      dropAutoPaused();
      videoTimer.hold();
      mediaSettled();
    }
  }

  /** Steps forward in the queue, or picks at its end, unless Repeat all wraps, as autoplay, Next, and a skip forward do. */
  function advance(): void {
    if (!stepQueue(1)) {
      void pick();
    }
  }

  /** Takes an item's favorite, blacklist, rating, and title as a play answer or a read gives them. */
  function takeItemRead(itemId: string, read: ItemRead): void {
    flags.take(itemId, read);
    ratings.takeRead(itemId, read.rating);
    playingDetails.take(itemId, { title: read.title, path: read.path });
  }

  /**
   * Reads the playing item again and takes its favorite, blacklist, rating, title, and path, as after a resync, which
   * follows a source's folder moving too. An item no longer in the library, or a read that fails, leaves the player as
   * it is.
   */
  async function readPlayingItem(): Promise<void> {
    const itemId = store.current.peek()?.itemId;
    if (!itemId) return;
    let read: LibraryProjectionItem | null;
    try {
      read = await readLibraryItem(api, itemId);
    } catch {
      return;
    }
    if (!read) return;
    takeItemRead(itemId, { ...read, title: read.metadata.title, path: read.fullPath ?? undefined });
  }

  // Events may have been missed, or a source's folder moved, so the playing item's favorite, blacklist, rating, title, and
  // path may be out of date, and it is read again.
  connection.on("resyncRequired", () => {
    void readPlayingItem();
  });

  // A showing photo's timer, and a video's, takes the new length, keeping the time it has run and whether it runs or
  // Auto-Pause or the user holds it, so a length no longer than that time ends it as soon as it runs. Whether a video is
  // shorter than Advance after, and where its stretch ends, follow.
  store.on("advanceAfterChanged", () => {
    if (photoShown() && photoTimer.active) {
      photoTimer.setLength(advanceAfterMs());
      showPhotoTime();
    }
    // The photo's count takes it too, so it counts once it has shown for the new length.
    photoCount.setLength(advanceAfterMs());
    if (videoTimer.active) {
      videoTimer.setLength(advanceAfterMs());
    }
    syncVideo();
  });

  store.on("autoplaySettingsChanged", followRepeatInEffect);
  store.on("repeatChanged", followRepeatInEffect);

  return {
    playButton,
    nextReason,
    randomReason,
    paused,
    seekBar,
    videoKey,
    favorite: flags.favorite,
    blacklisted: flags.blacklisted,
    timeText,
    mediaFailed,
    seekIndicator,

    attach(attached) {
      elements = attached;
      heldFrame = createHeldFrame(attached.heldFrame);
      frameClock.follow(attached.video);
    },

    detach() {
      if (elements) {
        videoSource.release(elements.video);
      }
      stopStartLimit();
      stopStallWatch();
      endJump();
      frameClock.follow(null);
      seekIndicator.clear();
      photoTimer.clear();
      photoCount.clear();
      videoTimer.clear();
      stopMovingBar();
      armed = null;
      elements = null;
      heldFrame = null;
      store.loading.releaseAll();
    },

    renewVideo() {
      if (!elements) return;
      // A video yet to reach its place, such as before its jump, moves there on the new element.
      renewal = { position: videoPosition(), playing: !videoPaused() };
      videoKey.value += 1;
    },

    takeOverVideo(next) {
      if (!elements || elements.video === next) return;
      const previous = elements.video;
      const { position, playing } = renewal ?? { position: videoPosition(), playing: !videoPaused() };
      renewal = null;
      audio.cancelPause();
      previous.pause();
      videoSource.release(previous);
      previous.removeAttribute("src");
      previous.load();
      elements.video = next;
      frameClock.follow(next);
      next.style.display = previous.style.display;
      // Only a video playing now, loaded or still loading, moves to the new element; a photo, or nothing yet, leaves it
      // empty.
      if (armedFor("video") && videoShown() && videoStream) {
        resumeAt = position;
        playStream(next, videoStream);
        if (playing) {
          const attemptId = store.playAttemptId.peek();
          store.loading.hold("media");
          void audio.play(next).catch(() => {
            if (store.playAttemptId.peek() === attemptId) {
              mediaSettled();
            }
          });
        }
      }
      showPlayState();
      syncVideo();
    },

    async startChoice(itemId) {
      choiceStarting = true;
      const choice: PlaybackFlow = { op: "PlayItem", trace: newTrace() };
      log.info({ msg: "The user chose an item in the library." }, { flow: choice });
      const outcome = await requestSession(itemId, choice);
      const answer = sessionAnswer(outcome);
      if (answer.kind !== "started") {
        if (answer.kind !== "unauthorized") {
          log.warn(
            {
              msg: "The item the user chose couldn't start.",
              data: { reason: answer.kind, statusCode: refusedStatus(answer) },
              ex: answerError(answer)
            },
            { flow: choice }
          );
        }
        // Nothing plays in its place, so the playing item's failure goes on.
        const held = heldFailure;
        choiceStarting = false;
        heldFailure = null;
        if (held) {
          mediaFailedNow(held.attempt, held.cause);
        }
      } else {
        asked.library = choice;
      }
      return outcome;
    },

    playCurrent(playOptions = {}) {
      userStarted();
      play(playOptions.origin ?? "forward");
    },

    noteUserPlay() {
      userPlays += 1;
    },

    pickRandom() {
      userPressed();
      return pick(store.playBehavior.peek() === "insert" ? "afterCurrent" : "end");
    },

    playOrPause() {
      if (!store.current.peek()) {
        userPressed();
        advance();
        return;
      }
      if (photoShown()) {
        if (!photoBarShown()) return;
        // The user's own play or pause stands once Auto-Pause stops wanting playback paused.
        handBackToUser();
        if (photoTimer.running) {
          photoTimer.hold();
        } else {
          photoTimer.resume();
        }
        showPlayState();
        return;
      }
      if (elements && videoShown()) {
        handBackToUser();
        if (videoPaused()) {
          void audio.play(elements.video).catch(() => {});
        } else {
          // A video the user pauses while it still loads no longer shows Loading….
          audio.pause(elements.video);
          mediaSettled();
        }
        showPlayState();
        syncVideo();
      }
    },

    next() {
      userPressed();
      advance();
    },

    previous() {
      userStarted();
      // At the oldest entry without Repeat all, or before anything has played, Previous starts nothing, so a pick waiting
      // still plays.
      if (stepQueue(-1)) {
        userPlays += 1;
      }
    },

    playEntry(key) {
      if (!store.queue.peek().some((entry) => entry.key === key)) return false;
      userPressed();
      if (refusedWithoutLibrary()) return false;
      store.playEntry(key);
      playEntered("forward");
      return true;
    },

    playList(items) {
      userPressed();
      if (refusedWithoutLibrary()) return false;
      store.replaceQueue(items);
      playEntered("forward");
      return true;
    },

    loadList(items) {
      // The user's own choice, which a pick waiting since gives way to, as to Stop.
      userPressed();
      if (store.current.peek() && elements) {
        logStop("queueLoaded");
        empty(true);
      }
      store.loadQueue(items);
    },

    stop,

    removeFromQueue(keys) {
      const playingKey = store.current.peek() ? store.queue.peek()[store.queueIndex.peek()]?.key : undefined;
      if (playingKey !== undefined && keys.includes(playingKey) && elements) {
        logStop("removed");
        // The user's own choice, as Stop is, but the queue keeps its place, its index marking the entry until it goes, so
        // the store's removal moves the index to the nearest entry before it that stays.
        userPressed();
        empty(false);
      }
      return store.removeFromQueue(keys);
    },

    clearQueue() {
      stop();
      store.clearQueue();
    },

    place() {
      const item = store.current.peek();
      if (!item?.itemId || !elements || mediaFailed.peek() || recovery.phase === "failing" || recovery.phase === "stopped") {
        return null;
      }
      if (item.mediaType === "photo") {
        return {
          itemId: item.itemId,
          position: 0,
          playing: !photoTimer.active || photoTimer.running || autoHeldPhoto,
          autoPaused: autoHeldPhoto,
          counted: uncountedPlay === null
        };
      }
      // A queue step waiting for its media plays once it comes, and a reopen not yet at its place is still headed
      // there.
      return {
        itemId: item.itemId,
        position: videoPosition(),
        playing: sessionWaiting || !videoPaused() || autoPausedVideo,
        autoPaused: autoPausedVideo,
        counted: uncountedPlay === null
      };
    },

    settlePlace() {
      savePlace(true, { keepalive: true });
      resumeSaves.pageGoes();
    },

    async reopen(place, autoPauseWants) {
      if (store.current.peek() || !elements) return;
      const askedAt = userPlays;
      const reopened: PlaybackFlow = { op: "PlayItem", trace: newTrace() };
      const dropped = () => {
        if (elements && !store.current.peek() && userPlays === askedAt) {
          return false;
        }
        log.info({ op: "ReopenPlayback", msg: "Dropped the reopen, since the user started another play." }, { flow: reopened });
        return true;
      };
      if (!store.profileReady.peek()) {
        const load = await profileLoader.ensureLoaded();
        if (dropped()) return;
        if (!load.loaded) {
          log.warn({ op: "ReopenPlayback", msg: "The item couldn't reopen.", data: { reason: "profileNotLoaded" } }, { flow: reopened });
          return;
        }
      }
      const answer = await startSession(place.itemId, reopened);
      if (dropped()) return;
      if (answer.kind !== "started") {
        log.warn(
          {
            op: "ReopenPlayback",
            msg: "The item couldn't reopen.",
            data: { reason: answer.kind, statusCode: refusedStatus(answer) },
            ex: answerError(answer)
          },
          { flow: reopened }
        );
        return;
      }
      const item = startedItem(answer.start);
      log.info({ op: "ReopenPlayback", msg: "Reopening the item after a reload.", data: { mediaType: item.mediaType } }, { flow: reopened });
      // The reload's queue marks the entry that played, which plays in its place.
      const kept = store.queue.peek()[store.queueIndex.peek()];
      if (kept?.item.itemId === item.itemId) {
        batch(() => {
          store.playEntry(kept.key);
          store.takePlaying(item);
        });
      } else {
        store.playItem(item, "end");
      }
      asked.reopened = reopened;
      const attemptId = beginAttempt(item, "reopened", { counted: place.counted });
      reopening = true;
      if (item.mediaType === "video" && place.position > 0) {
        resumeAt = place.position;
      }
      // What Auto-Pause held stays held while it still wants playback paused, as the panel or admin a reload reopens does.
      if (place.autoPaused && autoPauseWants()) {
        autoPauseHolds = true;
      }
      loadMedia(item, item.stream, attemptId, { paused: !place.playing });
    },

    cycleRepeat() {
      const states = store.repeatStates.peek();
      const at = states.indexOf(store.repeatInEffect.peek());
      store.setRepeat(states[(at + 1) % states.length]!);
    },

    toggleAutoplay() {
      store.setAutoplay(!store.autoplay.peek());
      // A photo stays on screen: its timer starts over from its full time, or stops with Repeat one off too.
      if (photoShown()) {
        if (photoTimerRuns()) {
          handBackToUser();
          photoTimer.start(advanceAfterMs());
        } else {
          photoTimer.clear();
        }
      }
      syncVideo();
      showPlayState();
    },

    toggleFavorite: flags.toggleFavorite,
    toggleBlacklist: flags.toggleBlacklist,

    seek(value) {
      // A drag has moved the bar itself, so its track's orange follows it at once.
      if (elements) fillSeekBar();
      if (photoShown()) {
        if (photoBarShown()) {
          photoTimer.seek(Number(value) * 1000);
          showPhotoTime();
        }
        return;
      }
      if (!elements?.video.duration) return;
      seekVideoTo(Number(value));
    },

    seekBy(seconds) {
      const video = seekableVideo();
      if (!video) return;
      seekVideoTo(Math.min(video.duration, Math.max(0, videoPosition() + seconds)));
      showTime();
      seekIndicator.seeked(seconds);
    },

    seekable: () => seekableVideo() !== null,

    stepFrame(direction) {
      const video = seekableVideo();
      if (!video || !videoPaused()) return;
      const target = frameClock.stepTarget(video.currentTime, direction);
      // There is no frame after the last, and a seek to the end would end the video.
      if (target >= video.duration) return;
      seekVideoTo(Math.max(0, target));
      showTime();
    },

    loopMarks: loopMarkPlaces,

    setLoopMark: markAt,

    setLoopMarkHere(which) {
      const video = seekableVideo();
      if (video) markAt(which, videoPosition());
    },

    setLoop,

    loopReason() {
      if (store.current.peek()?.mediaType !== "video") return null;
      if (mediaFailed.peek()) return LOOP_FAILED_REASON;
      if (videoLengthUnknown()) return LOOP_LENGTH_UNKNOWN_REASON;
      return seekableVideo() ? null : LOOP_LOADING_REASON;
    },

    dragLoopMark(which, seconds) {
      const video = seekableVideo();
      if (!video || !marks) return;
      marksBeforeDrag ??= marks;
      marks = dragLoopMark(marks, which, seconds, video.duration);
      syncVideo();
    },

    endLoopMarkDrag() {
      const before = marksBeforeDrag;
      marksBeforeDrag = null;
      if (before && marks && (before.start !== marks.start || before.end !== marks.end)) followMarksChange();
    },

    autoPause() {
      autoPauseHolds = true;
      followAutoPauseInCount();
      // Nothing shows yet: the step's media loads paused once the server answers, and Loading… waits for that.
      if (sessionWaiting) return;
      mediaSettled();
      if (photoShown()) {
        autoHeldPhoto = photoTimer.running;
        photoTimer.hold();
      } else if (elements && videoShown()) {
        autoPausedVideo = !videoPaused();
        audio.pause(elements.video);
        syncVideo();
      }
      showPlayState();
      if (autoPausedVideo || autoHeldPhoto) {
        logAutoPause("pause", autoHeldPhoto ? "photo" : "video");
      }
    },

    autoResume() {
      const resumeVideo = autoPausedVideo;
      const resumePhoto = autoHeldPhoto;
      handBackToUser();
      if (resumePhoto && photoShown() && photoTimer.active) {
        logAutoPause("resume", "photo");
        photoTimer.resume();
        showPlayState();
      } else if (resumeVideo && elements && videoShown()) {
        logAutoPause("resume", "video");
        void audio.play(elements.video).catch(() => {});
        showPlayState();
        syncVideo();
      }
    },

    videoPlayStateChanged() {
      // Nothing in the player plays a video while Auto-Pause holds playback, so this play is the user's, from outside
      // its controls, as a media key or the system's media controls play it.
      if (autoPauseHolds && !videoPaused()) {
        handBackToUser();
      }
      // A video paused before its jump plays nothing more, so it jumps now, as one loaded paused does.
      if (jump === "waiting" && resumeAt !== null && elements?.video.paused && elements.video.readyState >= HAVE_METADATA) {
        seekToResume();
      }
      // A pause, the user's or Auto-Pause's, settles the video's place.
      if (elements?.video.paused) {
        savePlace(true);
        stillSince ??= Date.now();
      } else if (armedFor("video")) {
        // A play, the user's or Auto-Resume's, starts the stall watch's wait over, however long a stall before made it.
        stallWait = STALL_CHECK_MS;
        playedAfterStill();
      }
      showPlayState();
      syncVideo();
      watchForStall();
    },

    videoPlaying() {
      const attempt = armedFor("video");
      if (!attempt) return;
      if (isStale(attempt)) {
        logLate(log, attempt, "videoPlaying");
        return;
      }
      if (jump === "waiting" && resumeAt !== null) {
        log.info({ msg: "Jumping to where the video was left.", data: { position: hundredths(resumeAt) } });
        seekToResume();
        return;
      }
      playedAtPlace();
    },

    videoFailed() {
      videoSourceFailed({ kind: "element", error: elements?.video.error ?? undefined });
    },

    videoMetadataLoaded() {
      // A direct play's file has answered, which meets its start limit and makes a fresh session's stream one a later
      // failure or check treats as one that has played.
      if (startLimit?.until === "metadata") {
        stopStartLimit();
        recovery.streamLoaded();
      }
      if (!armedFor("video") || !elements) return;
      // A video that jumps to its place waits until it plays, unless it's held paused, which plays nothing until then.
      if (resumeAt !== null && !(jump === "waiting" && !videoPaused())) {
        seekToResume();
      }
      if (!videoLengthUnknown()) {
        setSeekBar(elements.seekSlider.value, String(elements.video.duration || 100));
      }
      showTime();
      // Its length decides whether the bar is enabled, whether it is shorter than Advance after, and where its stretch
      // shows.
      showPlayState();
      syncVideo();
    },

    videoLoadingEvent(event) {
      logLoading(event.type as LoggedVideoEvent);
      if (event.type === "canplay" && armedFor("video")) {
        loadedAtPlace(true);
      }
    },

    videoSeeked() {
      logLoading("seeked");
      // The video shows its own picture at its place, a fresh source's after its metadata moved it there.
      if (!armedFor("video") || !elements || jump === "waiting") return;
      heldFrame!.release();
      if (jump === "seeking") {
        endJump();
        // A seek that ended with the data to play on may fire no `playing` after it.
        const { video } = elements;
        if (!video.paused && video.readyState >= HAVE_FUTURE_DATA) {
          playedAtPlace();
          return;
        }
      }
      loadedAtPlace(false);
    },

    videoTimeUpdated() {
      // The play from the start before a jump readies the stream and counts for nothing.
      if (!armedFor("video") || !elements || jump === "waiting") return;
      repeatStretch();
      repeatMarkedStretch();
      showTime();
      savePlace(false);
      countVideoAt(videoPosition());
      if (elements.video.currentTime !== stallWatch?.at) {
        videoMoved();
      }
    },

    videoEnded() {
      if (!armedFor("video") || !elements) return;
      // The video's end settles at its end, which the server takes as a finish, and is in every end window, its length
      // known or not.
      savePlace(true, { at: elements.video.duration });
      if (videoStarted) countPlay();
      // A stretch that starts mid-video and reaches the video's end starts over from its start, without loading again;
      // the browser repeats one that is the whole video itself. While the loop is on, the video's end, reached by playing
      // or after a seek past the end marker, goes back to the start marker.
      const stretch = markedStretch();
      if (stretching || stretch) {
        restartFromEnd(stretch ? stretch.start : stretchStart);
        return;
      }
      if (!autoplayGoesOn()) return;
      advance();
    },

    photoLoaded() {
      const attempt = armedFor("photo");
      if (!attempt) return;
      if (isStale(attempt)) {
        logLate(log, attempt, "photoLoaded");
        return;
      }
      log.info({ msg: "Playing.", data: { mediaType: "photo" } });
      mediaSettled();
      skips = 0;
      reopening = false;
      if (uncountedPlay) {
        photoCount.start(advanceAfterMs());
        followAutoPauseInCount();
      }
    },

    photoFailed() {
      const attempt = armedFor("photo");
      if (attempt) mediaFailedNow(attempt, { kind: "element" });
    }
  };
}

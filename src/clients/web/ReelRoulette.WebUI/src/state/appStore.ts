import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals";
import type { RefreshProgress } from "../events/refreshStatusProjection";
import type { FilterSource } from "../filter/filterDialogModel";
import {
  createDefaultFilterState,
  presetFilter,
  filterStateFromApiObject,
  filterStatesEqualForPresetMatch,
  headerPresetListAfterPick,
  headerPresetListForFilter,
  isPresetOwnFilter,
  sameFilterSeen,
  serializeFilterStateForApi,
  withoutAndLocalModes,
  type FilterState,
  type FilterView,
  type HeaderPresetList,
  type PresetListEntry
} from "../filter/filterStateModel";
import { statusLogLine } from "../logging/relayLogLines";
import { createLoadingHolds, type LoadingHolds } from "../playback/loadingHolds";
import { findById } from "../saved/savedNames";
import { defaultProfileOf, shownSourceIds, type Profile, type ProfileState } from "../profiles/profileModel";
import { categoryFold, filterAsSeen, hiddenInProfile, projectFilter, showsPreset, type NewProfiles, type ProfileHidden } from "../profiles/profileVisibility";
import { readRandomOptions, type RandomOptions } from "../random/randomOptions";
import type { TagCatalogSnapshot } from "../tags/tagCatalog";
import { reviseCategoryIds, reviseFilter, type TagCatalogChange } from "../tags/tagCatalogChange";
import type { components } from "../types/openapi.generated";
import { isBoolean, isRecord, type DeviceStore } from "./deviceStore";
import {
  appendPicks,
  dropItems,
  dropPicksOf,
  EMPTY_QUEUE,
  entryIndex,
  insertEntries,
  keepingIndexEntry,
  moveEntries,
  pickRoom,
  pickStart,
  picksJoining,
  placeIndex,
  playbackItemOf,
  playingItemOf,
  queueRoom,
  removeEntries,
  STARTING_QUEUE_LIMIT,
  stepTarget,
  tailPlace,
  trimPicks,
  withPickRule,
  withRoom,
  withPictures,
  type EntryPictures,
  type QueuedItem,
  type QueueEntry,
  type QueuePlace,
  type QueueState
} from "./playQueue";
import { followChanges, readAccepted, readBoolean, type ProfileValues } from "./profileValues";

/**
 * The settings the profile keeps: Advance after, the timer both autoplay modes use, the autoplay ones, the queue's, and
 * Don't record plays.
 */
const ADVANCE_AFTER_KEY = "playback.advanceAfter";
const AUTOPLAY_MODE_KEY = "playback.autoplayMode";
const REPEAT_ONE_STOPS_AUTOPLAY_KEY = "playback.repeatOneStopsAutoplay";
const PLAY_BEHAVIOR_KEY = "playback.playBehavior";
const DROP_OLDEST_KEY = "playback.dropOldest";
const PICK_AHEAD_KEY = "playback.pickAhead";
const DONT_RECORD_PLAYS_KEY = "developer.dontRecordPlays";
/** The player's Repeat and Autoplay, in the per-device store. */
const REPEAT_KEY = "player.repeat";
const AUTOPLAY_KEY = "player.autoplay";
const DEFAULT_ADVANCE_AFTER_SECONDS = 10;
export const MIN_ADVANCE_AFTER_SECONDS = 1;
export const MAX_ADVANCE_AFTER_SECONDS = 3600;
/** Pick ahead's range, in files, 0 turning picking ahead off, as Pick ahead counts from the playing file says. */
export const PICK_AHEAD_RANGE = { min: 0, max: 50 } as const;
const DEFAULT_PICK_AHEAD = 13;
/** This device's active profile. */
const ACTIVE_PROFILE_KEY = "profiles.active";
/** A repeated message is relayed to the server log at most once in this window. */
const STATUS_RELAY_REPEAT_MS = 1000;

/** What the preset menus and lists of the playlists say before their first read. */
export const LIST_LOADING_TEXT = "Loading…";
export const PRESET_MENU_LOAD_FAILED = "Error loading presets";
/** What the preset menus and Manage Playlists say while the server runs without a library. */
export const NO_LIBRARY_TEXT = "Running without a library";

/** An item to play, as a session's start or a random pick describes it. */
export type PlaybackItem = components["schemas"]["PlaybackItemResponse"];

/** An item's favorite and blacklist, and its saved place, any of which an item event can change on its entries. */
export type QueuedItemState = Partial<Pick<PlaybackItem, "isFavorite" | "isBlacklisted" | "resumePosition">>;

/** Whether `item` already holds `state`, its saved place compared by value. */
function holdsState(item: PlaybackItem, state: QueuedItemState): boolean {
  const place = state.resumePosition;
  const held = item.resumePosition;
  return (
    (state.isFavorite === undefined || state.isFavorite === item.isFavorite) &&
    (state.isBlacklisted === undefined || state.isBlacklisted === item.isBlacklisted) &&
    (place === undefined ||
      (place === null ? held === null : held !== null && held.positionSeconds === place.positionSeconds && held.durationSeconds === place.durationSeconds))
  );
}

/** A playback session's stream: its URL, whether it is one file or an HLS playlist, and whether it encodes the video. */
export type PlaybackStream = Pick<components["schemas"]["PlaybackSessionResponse"], "streamUrl" | "delivery" | "encodesVideo">;

/**
 * The playing item: its details, as its session's start, the random pick that found it, or its queue entry gave them,
 * and its session's stream, null until its session starts.
 */
export type PlayingItem = PlaybackItem & { stream: PlaybackStream | null };

/** A profile's Shuffle cycle: the eligible files picked within the window, the eligible files, and those remaining. */
export type RandomCycle = components["schemas"]["RandomPickCycleResponse"];

/**
 * How autoplay moves on: Normal advances a photo after Advance after and a video at its end; Timer advances every item
 * after Advance after, a video that hasn't finished too.
 */
export type AutoplayMode = "normal" | "timer";

/**
 * Where a pick from the Random button or R, or a file played from the library, goes in the queue: right after the
 * playing entry with Insert, ahead of what's queued, or at its end with Jump, after everything queued.
 */
export type PlayBehavior = "insert" | "jump";

/**
 * The player's Repeat: off; Repeat all, which goes back to the queue's first entry where its end would pick at random,
 * and from its first entry back to its last; or Repeat one, which repeats the playing file.
 */
export type Repeat = "off" | "all" | "one";

const EVERY_REPEAT: readonly Repeat[] = ["off", "all", "one"];
const ONE_FILE_REPEATS: readonly Repeat[] = ["off", "one"];

/**
 * The Repeats the button steps through, in its order: off, Repeat all, and Repeat one, or with exactly one file queued,
 * off and Repeat one, since repeating that queue is repeating its file, which Repeat one does in the browser itself,
 * with no reload and no new play. An empty queue keeps all three, so Repeat all can be set before a playlist loads.
 */
export function repeatStates(queueLength: number): readonly Repeat[] {
  return queueLength === 1 ? ONE_FILE_REPEATS : EVERY_REPEAT;
}

/** The Repeat that acts and shows among `states`: the device's own, or Repeat one for a Repeat all they lack. */
export function repeatInEffect(repeat: Repeat, states: readonly Repeat[]): Repeat {
  return states.includes(repeat) ? repeat : "one";
}

/** A saved preset as `GET /api/presets` returns it. */
export type ApiPreset = components["schemas"]["PresetResponse"];

/** A profile's current filter as it is saved: the applied filter and its preset, or null for its default filter. */
export type KeptFilter = components["schemas"]["ProfileFilter"] | null;

/**
 * This device's active profile, as remembered: its id, and its name, so the popup can name it after another device
 * deleted it while this page was closed.
 */
interface ActiveProfile {
  id: string;
  name: string;
}

function isActiveProfile(value: unknown): value is ActiveProfile {
  return isRecord(value) && typeof value.id === "string" && value.id !== "" && typeof value.name === "string";
}

/** What the preset dropdown lists and which entry it shows. */
export interface PresetMenu {
  entries: PresetListEntry[];
  selectedValue: string;
  /** It shows one message in place of the presets, so there is nothing to choose. */
  message: boolean;
}

export interface ClientIdentity {
  clientId: string;
  sessionId: string;
  clientType: string;
  deviceName: string;
}

/** Changes one screen makes that another screen acts on. */
export interface AppStoreEvents {
  /** A pick in the preset dropdown, which the header held before the Library tab, changed the applied filter. */
  headerFilterChanged: () => void;
  /**
   * The applied filter took a filter from elsewhere, and the preset dropdown followed: the active preset's new filter,
   * after another device changed it while it applied unchanged, as `presetsReloaded` says, or the active profile's new
   * default filter, while it applied the old one.
   */
  appliedFilterFollowed: () => void;
  /** The page first holds the values of the profile it was on, so what uses them can load. */
  profileRead: () => void;
  /**
   * Another profile than the page was on became the active one, with the values and the filter it keeps, as
   * `enterProfile` says. It can be the first whose values the page holds.
   */
  profileSwitched: () => void;
  /** The user changed the applied filter or its preset, which the active profile now keeps. */
  filterChosen: (filter: KeptFilter) => void;
  /**
   * What the active profile shows changed: its sources, or the tags and categories it hides, as Edit Profile and Show in
   * change them, here or on another device.
   */
  profileViewChanged: () => void;
  /** The Settings tab's Advance after changed. */
  advanceAfterChanged: () => void;
  /** The autoplay mode, or Repeat one stops autoplay, changed. */
  autoplaySettingsChanged: () => void;
  /** The Repeat in effect changed, as the device's Repeat changed or the queue went to or from one file. */
  repeatChanged: () => void;
  /**
   * The queue's entries are replaced as a whole, its picks with them, heard just before the new queue arrives: Clear queue,
   * a playlist's Play, Load, or Discard changes, and a profile switch, which clears it.
   */
  queueReplaced: () => void;
  /**
   * Picks became ordinary entries, as `picksJoining` finds them, in queue order, heard once the queue holds them, so their
   * files count in the profile's shuffle cycle, as A pick counts when it joins the queue says.
   */
  picksJoined: (entries: readonly QueueEntry[]) => void;
}

/** State several screens use, and the actions that cross screens. */
export interface AppStore {
  readonly identity: ClientIdentity;
  readonly current: Signal<PlayingItem | null>;
  /**
   * The playing item's id, or null while nothing plays. It changes only when another item plays, not when a session's
   * answer refreshes the same item's details, so what belongs to the item playing, such as its menus, follows it.
   */
  readonly playingItemId: ReadonlySignal<string | null>;
  /** Counts playback attempts, so relayed lines from one attempt can be told apart. */
  readonly playAttemptId: Signal<number>;
  /**
   * The queue's entries, as `QueueState` says: what has played, oldest first, the playing entry, and what's queued after
   * it. Previous and Next move through it. Change it with the queue's methods.
   */
  readonly queue: ReadonlySignal<readonly QueueEntry[]>;
  /**
   * The playing entry's place in `queue`, or with nothing playing, the place of the entry last played, or -1 while the
   * queue counts as not started, as `QueueState` says.
   */
  readonly queueIndex: ReadonlySignal<number>;
  /** How many of `queue`'s last entries are picks, as `QueueState` says. */
  readonly queuePicks: ReadonlySignal<number>;
  /** `queue`'s ordinary entries: those the user queued, or a pick that played, before the picks. */
  readonly ordinaryEntries: ReadonlySignal<readonly QueueEntry[]>;
  /**
   * How many ordinary entries follow the playing one, or with nothing playing, the one last played: those that haven't
   * played, picks not counted, which the questions about throwing them away count, as Picks give way to the user's files says.
   */
  readonly ordinaryUnplayed: ReadonlySignal<number>;
  /**
   * The id of the playlist the queue was loaded from or last saved as, which the Queue tab's heading names, or null for
   * none, Unsaved. It stays as the queue changes, which the heading's star shows, and through a reload, beside the queue.
   */
  readonly loadedPlaylistId: Signal<string | null>;
  /** The player's Repeat, off until set, kept on this device. Change it with `setRepeat`. */
  readonly repeat: ReadonlySignal<Repeat>;
  /** The Repeats the button steps through for the queue's ordinary entries, picks not counted, as `repeatStates` says. */
  readonly repeatStates: ReadonlySignal<readonly Repeat[]>;
  /** The Repeat that acts and shows for the queue as it is: `repeat`, but Repeat one for Repeat all with one file queued. */
  readonly repeatInEffect: ReadonlySignal<Repeat>;
  /** The player's Autoplay, kept on this device. Change it with `setAutoplay`. */
  readonly autoplay: ReadonlySignal<boolean>;
  /** Every saved preset of every kind, those the active profile hides included, as the server last listed them. */
  readonly presets: Signal<ApiPreset[]>;
  /** The filter presets among them, the only kind that holds a filter. */
  readonly filterPresets: ReadonlySignal<ApiPreset[]>;
  /** The filter presets the active profile shows, in their order: what the preset dropdown lists. */
  readonly shownFilterPresets: ReadonlySignal<ApiPreset[]>;
  /** The presets have loaded since the page did, so `presets` lists them, rather than standing empty before a load. */
  readonly presetsListed: ReadonlySignal<boolean>;
  readonly presetMenu: Signal<PresetMenu>;
  /**
   * Assign a new filter to change it, so the Library tab's Filters line follows, and once the user's change is done, keep
   * it in the profile with `keepFilter`.
   */
  readonly appliedFilter: Signal<FilterState>;
  /**
   * The applied filter as the active profile applies it, without its conditions on the tags the profile hides, which
   * the server leaves out too: what the Filters line counts and the Filter tab starts from.
   */
  readonly shownApplied: ReadonlySignal<FilterState>;
  /**
   * How the preset matches compare filters in the active profile: without the conditions on the tags and sources it
   * hides, so the "modified" marker ignores them.
   */
  readonly filterView: ReadonlySignal<FilterView>;
  /**
   * The id of the saved preset the applied filter came from, or null for Default. It stays while a loaded list lacks
   * the preset, which the dropdown then shows as Default*, until the filter becomes the default or another preset's.
   */
  readonly activePresetId: Signal<string | null>;
  /** The random pick options as the profile keeps them, which each random pick sends. */
  readonly randomOptions: ReadonlySignal<RandomOptions>;
  /** The same as the Randomization tab has them, until its Apply. Change them with `setRandomOptions`. */
  readonly randomOptionsHeld: ReadonlySignal<RandomOptions>;
  /** The profile's Shuffle cycle numbers, as the last random pick or cycle read answered them, or null before one has. */
  readonly randomCycle: Signal<RandomCycle | null>;
  /**
   * The Settings tab's Advance after, in seconds, kept in the profile: how long a photo shows, and the timer of Timer
   * mode and of a short video Repeat one repeats. Change it with `setAdvanceAfter`.
   */
  readonly advanceAfterSeconds: ReadonlySignal<number>;
  /** The Settings tab's Autoplay mode, Normal until set, kept in the profile. Change it with `setAutoplayMode`. */
  readonly autoplayMode: ReadonlySignal<AutoplayMode>;
  /**
   * The Settings tab's Repeat one stops autoplay, on until set, kept in the profile: with Autoplay and Repeat one on, the
   * item repeats and nothing advances. Change it with `setRepeatOneStopsAutoplay`.
   */
  readonly repeatOneStopsAutoplay: ReadonlySignal<boolean>;
  /**
   * The Settings tab's Play behavior, Insert until set, kept in the profile: where a pick from the player's Random
   * button or R, and a file played from the library, go in the queue. Change it with `setPlayBehavior`.
   */
  readonly playBehavior: ReadonlySignal<PlayBehavior>;
  /**
   * The Settings tab's Drop oldest files automatically, off until set, kept in the profile: on, the oldest played entries
   * make room as files join a full queue; off, a full queue takes no more. Change it with `setDropOldest`.
   */
  readonly dropOldest: ReadonlySignal<boolean>;
  /**
   * The most files the queue holds: Admin's Max queue size, which every device follows, or `STARTING_QUEUE_LIMIT` until
   * it's read. Change it with `setQueueLimit`.
   */
  readonly queueLimit: ReadonlySignal<number>;
  /** How many more of the user's files the queue takes, picks left out, as `queueRoom` says. */
  readonly queueRoom: ReadonlySignal<number>;
  /** How many more picks the queue takes, picks counted toward Max queue size, as `pickRoom` says. */
  readonly pickRoom: ReadonlySignal<number>;
  /**
   * The Settings tab's Pick ahead, 13 until set, kept in the profile: how many entries picks fill the queue to after the
   * playing one while Autoplay is on, or 0 for none, as Pick ahead counts from the playing file says. Change it with
   * `setPickAhead`.
   */
  readonly pickAhead: ReadonlySignal<number>;
  /**
   * The Settings tab's Don't record plays in this profile, off until set, kept in the profile: while it is on, no play
   * in it counts. Change it with `setDontRecordPlays`.
   */
  readonly dontRecordPlays: ReadonlySignal<boolean>;
  /**
   * A play counts, whether a random pick, a queue step, or a library play: the page holds the active profile's values,
   * and Don't record plays is off in them.
   */
  readonly recordsPlays: ReadonlySignal<boolean>;
  /** The media sources as last loaded, or null before they have. The Library tab's Filters line counts them. */
  readonly sources: Signal<FilterSource[] | null>;
  /** The profiles as the server last listed them, the default profile first, or null before they have loaded. */
  readonly profiles: ReadonlySignal<Profile[] | null>;
  /** What a profile added later would hide, as the server last listed it, or null before the list has loaded. */
  readonly newProfiles: ReadonlySignal<NewProfiles | null>;
  /**
   * The page holds the values the active profile keeps, as the last list has it, so what uses them can show and play.
   * Until then, as before they have been read or once another device deletes the profile, each is at its default or the
   * deleted profile's.
   */
  readonly profileReady: ReadonlySignal<boolean>;
  /** Why the active profile's values couldn't be read, until they are. */
  readonly profileFailure: Signal<string | null>;
  /** A profile switch is waiting for the new profile's values, so no tab's Apply can start. The profile loader sets it. */
  readonly switchingProfile: Signal<boolean>;
  /**
   * The id of this device's active profile, kept on this device, which each request that lists, counts, or picks items
   * names. Null for the default profile until the profile list gives its id. Change it with `enterProfile`.
   */
  readonly activeProfileId: ReadonlySignal<string | null>;
  /**
   * The active profile as the list has it, or the default profile while the list lacks the active one, as the server
   * reads an id it doesn't have. Null before the list has loaded.
   */
  readonly activeProfile: ReadonlySignal<Profile | null>;
  /**
   * The active profile's name as the list last named it, kept on this device, so the popup can name it once another
   * device has deleted it. Empty until the device has had an active profile.
   */
  readonly activeProfileName: ReadonlySignal<string>;
  /** The sources the active profile shows, by id lower-cased, or null while it shows every source. */
  readonly profileSourceIds: ReadonlySignal<ReadonlySet<string> | null>;
  /**
   * The tag catalog as the server last gave it, or null before one has loaded: the tag catalog service keeps it, and
   * what the active profile hides places tags in their categories by it.
   */
  readonly tagCatalog: Signal<TagCatalogSnapshot | null>;
  /** What the active profile hides, or null while it shows every tag, category, and preset, as the default profile does. */
  readonly profileHidden: ReadonlySignal<ProfileHidden | null>;
  /**
   * The active profile's default filter, which Default and Clear all load: the built-in one while it has none of its own.
   */
  readonly defaultFilter: ReadonlySignal<FilterState>;
  readonly pairingRequired: Signal<boolean>;
  /** The server's release version, such as "0.15.0", from the last version check it answered, or null before one has. */
  readonly serverVersion: Signal<string | null>;
  /**
   * The capabilities the last version check the server answered listed, or none before one has. Some depend on the
   * caller, such as whether the server opens its file manager for this browser.
   */
  readonly serverCapabilities: Signal<readonly string[]>;
  /**
   * The server can't be reached: the event stream isn't open, or the last version check didn't reach the server. False
   * while the last check found no library, since the server then refuses the stream.
   */
  readonly reconnecting: Signal<boolean>;
  /**
   * The server serves a different WebUI build from the one this page runs, as the build check after a version check
   * found. It lasts until the page reloads.
   */
  readonly differentBuild: Signal<boolean>;
  /** The library state the last version check reported: "ready", or why there is no library. */
  readonly libraryState: Signal<string>;
  /** The server's message for its library state, while it has no library. */
  readonly libraryMessage: Signal<string | null>;
  /**
   * The server's message while it runs with default settings, since it couldn't read its settings file as it started,
   * as the last version check reported it, or null.
   */
  readonly settingsMessage: Signal<string | null>;
  /** The server runs without a library, so the page loads and sends nothing. */
  readonly noLibrary: ReadonlySignal<boolean>;
  /** A running refresh's stage and percent, or null while none runs. */
  readonly refreshProgress: Signal<RefreshProgress | null>;
  /** What the player is waiting for, which shows Loading… once it has waited half a second. */
  readonly loading: LoadingHolds;

  /**
   * Relays a message's text to the server log as a `status=` line: a popup's, a notice's, a lasting state's, and the
   * texts that show nothing, such as "Server ready". A repeat within a second is relayed once.
   */
  relayStatus(logText: string): void;
  /** Rebuilds the preset dropdown from the presets and the applied filter. */
  syncHeaderPresets(): void;
  /** The saved presets have loaded, so the preset dropdown is rebuilt, once the page holds the profile's filter too. */
  presetsLoaded(): void;
  /**
   * Presets reloaded for a preset event or a resync have loaded, and the store takes them as `presetsLoaded` does. When
   * another device changed the active preset, `activeBefore` is that preset as this device held it before the change,
   * otherwise null. While the applied filter was its filter, unchanged, and the reloaded preset has another, the applied
   * filter takes the new filter, as the server gives it to the profile, the preset dropdown follows, and
   * `appliedFilterFollowed` is sent. A deleted preset's filter stays applied, shown as modified. Says whether it followed.
   */
  presetsReloaded(presets: ApiPreset[], activeBefore: ApiPreset | null): boolean;
  /** Shows one message in the preset dropdown in place of the presets. */
  showPresetMenuMessage(text: string): void;
  /**
   * Applies a preset dropdown pick, Default, a saved preset, or the starred row that keeps the filter, and keeps it as
   * `keepFilter` does.
   */
  pickHeaderPreset(value: string): void;
  /**
   * Keeps the applied filter and its preset in the active profile, with `filterChosen`, once the user changed either.
   * Nothing else keeps them, so a filter this page only followed or loaded never replaces another page's newer one.
   */
  keepFilter(): void;
  /** `filter`, kept last, wasn't saved, so choosing it again saves it. */
  filterNotKept(filter: KeptFilter): void;
  /**
   * Takes the profile list as the server gave it. The first list gives a device without an active profile the default
   * one. The device keeps the active profile's name as the list names it. A page on Default takes its profile's new
   * default filter. A change to the active profile's sources, or to the tags and categories it hides, sends
   * `profileViewChanged`. An active profile the list lacks stays active, reading as the default profile, until
   * `enterProfile` moves the device on. `newProfiles`, what a profile added later would hide, comes with a whole list;
   * left out, it stays as it was.
   */
  takeProfiles(profiles: Profile[], newProfiles?: NewProfiles): void;
  /** Takes a profile a write saved, as its answer gives it, into the list, in place of its old self or after the others. */
  takeSavedProfile(profile: Profile): void;
  /**
   * How many profile lists the store has taken, so a load can tell that a newer list, such as a write's, overtook it,
   * and not put back the older one.
   */
  profileListsTaken(): number;
  /**
   * Makes the profile with `id` the active one, kept on this device, and applies what it keeps, as `state` has it, in
   * the same batch: its values, and its current filter and preset, or its default filter while it has none. Nothing is
   * saved. Then sends `profileSwitched` when that is another profile than the page was on, even one whose values it
   * never held, and otherwise `profileRead`.
   */
  enterProfile(id: string, state: ProfileState): void;
  /**
   * Takes a tag catalog change into each profile's default filter, as `reviseFilter` revises it and the server
   * revises the default filters it keeps, so a page on Default stays on Default.
   */
  reviseDefaultFilters(change: TagCatalogChange): void;
  /**
   * Takes a tag catalog change into the random pick options, saved and held alike: the categories the catalog lacks
   * leave tag spread's, as the server removes them from the options it keeps, so the Randomization tab shows no change.
   */
  reviseRandomOptions(change: TagCatalogChange): void;
  /** The value of the preset dropdown's selected entry: a preset id, empty for Default, or the starred row. */
  selectedPresetValue(): string;
  /** Sets the Randomization tab's options, which its Apply saves. */
  setRandomOptions(options: RandomOptions): void;
  /** Sets Advance after, as its tab's Apply saves it. Anything but a whole number from 1 to 3600 seconds is ignored. */
  setAdvanceAfter(seconds: number): void;
  setAutoplayMode(mode: AutoplayMode): void;
  setRepeatOneStopsAutoplay(on: boolean): void;
  setPlayBehavior(behavior: PlayBehavior): void;
  setDropOldest(on: boolean): void;
  /** Sets Pick ahead, as its tab's Apply saves it. Anything but a whole number in `PICK_AHEAD_RANGE` is ignored. */
  setPickAhead(count: number): void;
  setQueueLimit(limit: number): void;
  setDontRecordPlays(on: boolean): void;
  /** Sets and keeps this device's Repeat. The player follows the Repeat in effect through `repeatChanged`. */
  setRepeat(repeat: Repeat): void;
  setAutoplay(on: boolean): void;
  /**
   * Makes `item` the playing item, in a new entry: with "next", right after the playing entry, or with nothing playing,
   * the entry last played, as Insert puts a Random pick or a file played from the library; with "end", at the queue's end
   * before the picks, as Jump puts them and as a pick at the end goes, which then passes the picks before it. It takes out
   * the item's own pick, and makes room in a full queue by dropping picks from the tail's end first, then, while Drop
   * oldest files automatically is on, the oldest played entries; a caller checks `queueRoom` first. `pictures` is what a
   * library read said of its pictures, when one did.
   */
  playItem(item: PlayingItem, place: "next" | "end", pictures?: EntryPictures): void;
  /**
   * Makes the entry a step reaches the playing item, before its session starts: the entry before or after the playing
   * one, or with nothing playing, the entry after the one last played forward, or that entry again back, and with Repeat
   * all on, past either end, the queue's first entry forward and its last back. Returns false when there's none.
   */
  stepQueue(step: -1 | 1): boolean;
  /** Makes the entry with `key` the playing item, before its session starts. Returns false when the queue has none. */
  playEntry(key: number): boolean;
  /** Takes `item`, the answer of the playing entry's session, as the playing item, and refreshes the entry from it. */
  takePlaying(item: PlayingItem): void;
  /**
   * Nothing plays, and the queue keeps its entries. With `forgetPlace`, as Stop leaves it, the queue forgets its place and
   * counts as not started, every entry unplayed, so a step forward plays its first entry and one back has none. Without
   * it, as a reload's reopen failing leaves it, the index keeps marking the entry that was playing.
   */
  stopPlaying(forgetPlace: boolean): void;
  /**
   * Puts `items` in the queue at `place`, without playing them, taking out their items' picks and making room as
   * `playItem` does first: next, right after the playing entry, or with nothing playing, the entry last played; at the
   * end, before the picks; or before an entry, as `placeIndex` says.
   */
  addToQueue(items: readonly QueuedItem[], place: QueuePlace): void;
  /**
   * Takes out the entries with `keys`, but not the playing one, as `removeEntries` says, which the player's Remove from
   * queue stops first. Returns whether it took any.
   */
  removeFromQueue(keys: readonly number[]): boolean;
  /** Moves the entries with `keys` together, in their queue order, to `to`, as `moveEntries` says. */
  moveInQueue(keys: readonly number[], to: number): void;
  /**
   * Puts the queue's own entries with `keys` at `place`, as one block in their queue order: copies of the ordinary ones,
   * and the picks themselves, moved out of the tail as ordinary entries, as Picks are edited like queue entries says.
   * Makes room for them all as `addToQueue` does, since the moved picks join the user's files too, and returns how many
   * entries it put there, none for keys that left.
   */
  requeueEntries(keys: readonly number[], place: "next" | "end"): number;
  /** Empties the queue, once nothing plays: the player's Clear queue stops what plays first. */
  clearQueue(): void;
  /** Takes out every entry of the items `itemIds` names, as items leaving the library do, but not the playing one. */
  dropFromQueue(itemIds: readonly string[]): void;
  /**
   * A reload's queue: `items`, with `index` marking the entry that played and their last `picks` picks, while the queue
   * is still empty and nothing plays, so a play the user started meanwhile stands. Returns whether it took them.
   */
  restoreQueue(items: readonly QueuedItem[], index: number, picks: number): boolean;
  /**
   * Makes `items` the queue, in place of every entry, the playing one included, and the first of them the playing item,
   * before its session starts, as a playlist's Play does. `items` holds at least one.
   */
  replaceQueue(items: readonly QueuedItem[]): void;
  /**
   * Makes `items` the queue, in place of every entry, not started, as a playlist's Load leaves it, so a step forward plays
   * its first entry. Only while nothing plays.
   */
  loadQueue(items: readonly QueuedItem[]): void;
  /**
   * Makes `items` the queue, in place of every entry, but keeps the playing entry, as it is, in place of its item's copy
   * in `items`, as `keepingIndexEntry` says, so it plays on, as a playlist's Discard changes does. Returns false, changing
   * nothing, while nothing plays or `items` don't hold the playing item.
   */
  replaceAroundPlaying(items: readonly QueuedItem[]): boolean;
  /**
   * Puts `items` at the queue's end as picks, after the picks there, making room in a full queue only by dropping the
   * oldest played entries while Drop oldest files automatically is on, since picks count toward Max queue size. A caller
   * checks `pickRoom` first.
   */
  addPicks(items: readonly QueuedItem[]): void;
  /** Keeps the queue's first `keep` picks, dropping those after them from the tail's end. */
  trimPicks(keep: number): void;
  /** Drops the picks of the items with `itemIds`, leaving their ordinary entries. */
  dropPicks(itemIds: readonly string[]): void;
  /** Takes what a library read said of each item's pictures, by item id, for every entry of the item. */
  takePictures(pictures: ReadonlyMap<string, EntryPictures>): void;
  /**
   * Takes each item's favorite and blacklist, or its saved place, by item id, as an item event or a library read gives
   * them, for every entry of the item, so its tiles' badges and bars stay current.
   */
  takeItemStates(states: ReadonlyMap<string, QueuedItemState>): void;
  /**
   * Takes `title`, or null for none, as the title of every entry of the item with `itemId`, and `path`, when given, as
   * its path, as `PlayingDetails` takes them for the playing item.
   */
  reviseQueued(itemId: string, details: { title: string | null; path?: string }): void;
  on<K extends keyof AppStoreEvents>(event: K, listener: AppStoreEvents[K]): void;
}

export interface AppStoreOptions {
  identity: ClientIdentity;
  /** Remembers the active profile, Repeat, and Autoplay on this device. */
  device: DeviceStore;
  /** Keeps Advance after, the autoplay settings, Play behavior, Don't record plays, and the random pick options in the profile. */
  values: Pick<ProfileValues, "setting" | "randomOptions" | "take" | "kinds">;
  /** Sends one line to the server log. */
  relay: (level: string, message: string) => void;
  now?: () => number;
}

function isAdvanceAfter(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= MIN_ADVANCE_AFTER_SECONDS && (value as number) <= MAX_ADVANCE_AFTER_SECONDS;
}

function isAutoplayMode(value: unknown): value is AutoplayMode {
  return value === "normal" || value === "timer";
}

function isPlayBehavior(value: unknown): value is PlayBehavior {
  return value === "insert" || value === "jump";
}

function isPickAhead(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= PICK_AHEAD_RANGE.min && (value as number) <= PICK_AHEAD_RANGE.max;
}

function isRepeat(value: unknown): value is Repeat {
  return value === "off" || value === "all" || value === "one";
}

function filterPresetsOf(presets: readonly ApiPreset[]): ApiPreset[] {
  return presets.filter((preset) => preset.kind === "filter");
}

function sameSet(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.size === b.size && [...a].every((id) => b.has(id));
}

/** Whether two lists of the same profile show the same: the same sources, and the same tags and categories hidden. */
function sameView(a: Profile, b: Profile): boolean {
  const hidden = (profile: Profile, list: string[], fold: (id: string) => string = (id) => id) =>
    profile.isDefault ? new Set<string>() : new Set(list.map(fold));
  return (
    sameSet(shownSourceIds(a), shownSourceIds(b)) &&
    sameSet(hidden(a, a.hiddenTagIds), hidden(b, b.hiddenTagIds)) &&
    sameSet(hidden(a, a.hiddenCategoryIds, categoryFold), hidden(b, b.hiddenCategoryIds, categoryFold))
  );
}

export function createAppStore(options: AppStoreOptions): AppStore {
  const now = options.now ?? (() => Date.now());
  const listeners: { [K in keyof AppStoreEvents]: AppStoreEvents[K][] } = {
    headerFilterChanged: [],
    appliedFilterFollowed: [],
    profileRead: [],
    profileSwitched: [],
    filterChosen: [],
    profileViewChanged: [],
    advanceAfterChanged: [],
    autoplaySettingsChanged: [],
    repeatChanged: [],
    queueReplaced: [],
    picksJoined: []
  };
  let lastRelayedStatus = "";
  let lastRelayedStatusAtMs = 0;
  let activeKept = options.device.read<ActiveProfile | null>(ACTIVE_PROFILE_KEY, null, isActiveProfile);
  /** The current filter the active profile keeps, as JSON, as far as this page knows. */
  let keptFilter = "";
  /** Presets have loaded once, so whether the filter is a preset's own can be told. */
  const presetsLoadedOnce = signal(false);
  const profiles = signal<Profile[] | null>(null);
  const newProfiles = signal<NewProfiles | null>(null);
  /** The profile lists taken, which `profileListsTaken` counts. */
  let listsTaken = 0;
  /** The page has entered a profile, with the values it keeps. */
  const entered = signal(false);
  const activeProfileId = signal<string | null>(activeKept?.id ?? null);
  const activeProfileName = signal(activeKept?.name ?? "");
  const activeProfile = computed(() => {
    const list = profiles.value;
    if (!list) {
      return null;
    }
    const id = activeProfileId.value;
    return list.find((profile) => profile.id === id) ?? defaultProfileOf(list);
  });
  const defaultFilter = computed(() => {
    const own = activeProfile.value?.defaultFilter;
    return own ? withoutAndLocalModes(filterStateFromApiObject(own)) : createDefaultFilterState();
  });
  const profileSourceIds = computed(() => shownSourceIds(activeProfile.value));
  const tagCatalog = signal<TagCatalogSnapshot | null>(null);
  const profileHidden = computed(() => hiddenInProfile(activeProfile.value, tagCatalog.value?.tags));
  const presets = signal<ApiPreset[]>([]);
  const filterPresets = computed(() => filterPresetsOf(presets.value));
  const shownFilterPresets = computed(() => {
    const hidden = profileHidden.value;
    return hidden ? filterPresets.value.filter((preset) => showsPreset(hidden, preset.id)) : filterPresets.value;
  });
  const appliedFilter = signal(createDefaultFilterState());
  const filterView = computed<FilterView>(() => {
    const hidden = profileHidden.value;
    const sources = profileSourceIds.value;
    return hidden || sources ? (filter) => filterAsSeen(filter, hidden, sources) : (filter) => filter;
  });

  const libraryState = signal("ready");
  const repeat = signal(options.device.read<Repeat>(REPEAT_KEY, "off", isRepeat));
  const autoplay = signal(options.device.read(AUTOPLAY_KEY, false, isBoolean));
  const { values } = options;
  const advanceAfter = values.setting(ADVANCE_AFTER_KEY, readAccepted(DEFAULT_ADVANCE_AFTER_SECONDS, isAdvanceAfter));
  const autoplayMode = values.setting(AUTOPLAY_MODE_KEY, readAccepted<AutoplayMode>("normal", isAutoplayMode));
  const repeatOneStopsAutoplay = values.setting(REPEAT_ONE_STOPS_AUTOPLAY_KEY, readBoolean(true));
  const playBehavior = values.setting(PLAY_BEHAVIOR_KEY, readAccepted<PlayBehavior>("insert", isPlayBehavior));
  const dropOldest = values.setting(DROP_OLDEST_KEY, readBoolean(false));
  const pickAhead = values.setting(PICK_AHEAD_KEY, readAccepted(DEFAULT_PICK_AHEAD, isPickAhead));
  const queueLimit = signal(STARTING_QUEUE_LIMIT);
  const dontRecordPlays = values.setting(DONT_RECORD_PLAYS_KEY, readBoolean(false));
  const randomOptions = values.randomOptions(readRandomOptions);
  const profileReady = computed(() => entered.value && (profiles.value?.some((profile) => profile.id === activeProfileId.value) ?? false));
  const noLibrary = computed(() => libraryState.value !== "ready");
  const queueState = signal<QueueState>(EMPTY_QUEUE);
  const repeatStatesNow = computed(() => repeatStates(pickStart(queueState.value)));
  const repeatNow = computed(() => repeatInEffect(repeat.value, repeatStatesNow.value));
  let nextQueueKey = 1;

  /**
   * Makes `queue` the queue, with picks never reaching its index, as `withPickRule` keeps them. Every change to the queue
   * goes through here.
   */
  function setQueue(queue: QueueState): void {
    const before = queueState.peek();
    const after = withPickRule(queue);
    queueState.value = after;
    const joined = picksJoining(before, after);
    if (joined.length > 0) {
      emit("picksJoined", joined);
    }
  }

  /**
   * Makes `queue` the queue in place of every entry, which a pick on its way to the old one joins none of. Listeners hear
   * it first, so a pick asked for as the new queue arrives is the new queue's.
   */
  function replaceWith(queue: QueueState): void {
    emit("queueReplaced");
    setQueue(queue);
  }

  /**
   * The queue with room for `count` more of the user's files: picks drop from the tail's end first, as Picks give way to
   * the user's files says, then the oldest played entries, as `makingPickRoom` drops them.
   */
  function makingRoom(queue: QueueState, count: number): QueueState {
    const over = queue.entries.length + count - queueLimit.peek();
    return makingPickRoom(trimPicks(queue, queue.picks - over), count);
  }

  /** The queue with room for `count` more picks, made with its oldest played entries while Drop oldest is on. */
  function makingPickRoom(queue: QueueState, count: number): QueueState {
    if (!dropOldest.value.peek()) {
      return queue;
    }
    const roomy = withRoom(queue, count, queueLimit.peek());
    const dropped = queue.entries.length - roomy.entries.length;
    if (dropped > 0) {
      options.relay("info", `queue=dropped-oldest count=${dropped}`);
    }
    return roomy;
  }

  function keyed(items: readonly QueuedItem[]): QueueEntry[] {
    return items.map((queued) => ({ key: nextQueueKey++, ...queued }));
  }

  /**
   * The queue with the playing entry holding the playing item's details as they are now, which its favorite, blacklist,
   * rating, title, and path may have changed since its session's answer, so a step back to it shows them. Its saved
   * place stays the entry's own, which the item events keep current, since the playing item's is the one its session
   * started from.
   */
  function withPlayingKept(queue: QueueState): QueueState {
    const playing = store.current.peek();
    const entry = queue.entries[queue.index];
    if (!playing || entry?.item.itemId !== playing.itemId) {
      return queue;
    }
    const entries = [...queue.entries];
    entries[queue.index] = { ...entry, item: { ...playbackItemOf(playing), resumePosition: entry.item.resumePosition } };
    return { ...queue, entries };
  }

  /** The queue as the playing entry leaves it, keeping the playing item's details. */
  function leavePlaying(): QueueState {
    return withPlayingKept(queueState.peek());
  }

  /** Makes the entry at `at` the playing item, before its session starts. */
  function playAt(at: number): void {
    batch(() => {
      const queue = leavePlaying();
      setQueue({ ...queue, index: at });
      store.current.value = playingItemOf(queue.entries[at]!);
    });
  }

  const current = signal<PlayingItem | null>(null);
  const store: AppStore = {
    identity: options.identity,
    current,
    playingItemId: computed(() => current.value?.itemId ?? null),
    playAttemptId: signal(0),
    queue: computed(() => queueState.value.entries),
    queueIndex: computed(() => queueState.value.index),
    queuePicks: computed(() => queueState.value.picks),
    ordinaryEntries: computed(() => {
      const queue = queueState.value;
      return queue.picks === 0 ? queue.entries : queue.entries.slice(0, pickStart(queue));
    }),
    ordinaryUnplayed: computed(() => pickStart(queueState.value) - queueState.value.index - 1),
    loadedPlaylistId: signal(null),
    repeat,
    repeatStates: repeatStatesNow,
    repeatInEffect: repeatNow,
    autoplay,
    presets,
    filterPresets,
    shownFilterPresets,
    presetsListed: presetsLoadedOnce,
    presetMenu: signal<PresetMenu>({ entries: [{ label: LIST_LOADING_TEXT, value: "" }], selectedValue: "", message: true }),
    appliedFilter,
    shownApplied: computed(() => projectFilter(appliedFilter.value, profileHidden.value)),
    filterView,
    activePresetId: signal<string | null>(null),
    randomOptions: randomOptions.saved,
    randomOptionsHeld: randomOptions.value,
    randomCycle: signal<RandomCycle | null>(null),
    advanceAfterSeconds: advanceAfter.value,
    autoplayMode: autoplayMode.value,
    repeatOneStopsAutoplay: repeatOneStopsAutoplay.value,
    playBehavior: playBehavior.value,
    dropOldest: dropOldest.value,
    queueLimit,
    queueRoom: computed(() => queueRoom(queueState.value, dropOldest.value.value, queueLimit.value)),
    pickRoom: computed(() => pickRoom(queueState.value, dropOldest.value.value, queueLimit.value)),
    pickAhead: pickAhead.value,
    dontRecordPlays: dontRecordPlays.value,
    recordsPlays: computed(() => profileReady.value && !dontRecordPlays.value.value),
    sources: signal<FilterSource[] | null>(null),
    profiles,
    newProfiles,
    profileReady,
    profileFailure: signal<string | null>(null),
    switchingProfile: signal(false),
    activeProfileId,
    activeProfile,
    activeProfileName,
    profileSourceIds,
    tagCatalog,
    profileHidden,
    defaultFilter,
    pairingRequired: signal(false),
    serverVersion: signal<string | null>(null),
    serverCapabilities: signal<readonly string[]>([]),
    reconnecting: signal(false),
    differentBuild: signal(false),
    libraryState,
    libraryMessage: signal<string | null>(null),
    settingsMessage: signal<string | null>(null),
    noLibrary,
    refreshProgress: signal<RefreshProgress | null>(null),
    loading: createLoadingHolds(),

    relayStatus(logText) {
      const at = now();
      const line = String(logText || "");
      if (line !== lastRelayedStatus || at - lastRelayedStatusAtMs > STATUS_RELAY_REPEAT_MS) {
        lastRelayedStatus = line;
        lastRelayedStatusAtMs = at;
        options.relay("info", statusLogLine(line, store.current.peek(), store.playAttemptId.peek()));
      }
    },

    syncHeaderPresets() {
      showPresetList(headerPresetListForFilter(store.appliedFilter.peek(), shownFilterPresets.peek(), store.activePresetId.peek(), defaultFilter.peek(), filterView.peek()));
    },

    presetsLoaded() {
      presetsLoadedOnce.value = true;
      syncLoadedPresets();
    },

    presetsReloaded(presets, activeBefore) {
      // One batch, so what follows the filter sees the list and the filter it follows together.
      const followed = batch(() => {
        const applied = store.appliedFilter.peek();
        const before = activeBefore?.id === store.activePresetId.peek() ? activeBefore : null;
        const reloaded = before ? findById(filterPresetsOf(presets), before.id) : undefined;
        const wasOwn = !!before && isPresetOwnFilter(applied, [before], before.id, filterView.peek());
        const next = wasOwn && reloaded ? presetFilter(reloaded) : null;
        // The applied filter takes the preset's new filter, so its conditions on what the profile hides stay the preset's
        // own, but only a change the profile sees follows, starting the library over; one only to those conditions, or
        // none, as after a rename, changes nothing the profile shows.
        const follows = !!next && !sameFilterSeen(next, applied, filterView.peek());
        store.presets.value = presets;
        if (next && !filterStatesEqualForPresetMatch(next, applied)) {
          store.appliedFilter.value = next;
        }
        store.presetsLoaded();
        return follows;
      });
      if (followed) {
        emit("appliedFilterFollowed");
      }
      return followed;
    },

    showPresetMenuMessage(text) {
      store.presetMenu.value = { entries: [{ label: text, value: "" }], selectedValue: "", message: true };
    },

    pickHeaderPreset(value) {
      const changed = batch(() => {
        const applied = store.appliedFilter.peek();
        const list = headerPresetListAfterPick(applied, shownFilterPresets.peek(), store.activePresetId.peek(), value, defaultFilter.peek(), filterView.peek());
        const filterChanged = !filterStatesEqualForPresetMatch(list.filter, applied);
        if (filterChanged) {
          store.appliedFilter.value = list.filter;
        }
        showPresetList(list);
        return filterChanged;
      });
      store.keepFilter();
      if (changed) {
        emit("headerFilterChanged");
      }
    },

    keepFilter() {
      const filter = currentFilter();
      const json = JSON.stringify(filter);
      if (json !== keptFilter) {
        keptFilter = json;
        emit("filterChosen", filter);
      }
    },

    filterNotKept(filter) {
      if (JSON.stringify(filter) === keptFilter) {
        keptFilter = "";
      }
    },

    selectedPresetValue() {
      return store.presetMenu.peek().selectedValue;
    },

    takeProfiles(list, listedNewProfiles) {
      listsTaken += 1;
      const before = activeProfile.peek();
      const defaultBefore = defaultFilter.peek();
      // One batch, so what follows the profile sees the list and any filter it brings together.
      const followed = batch(() => {
        profiles.value = list;
        if (listedNewProfiles) {
          newProfiles.value = listedNewProfiles;
        }
        if (activeProfileId.peek() === null) {
          activeProfileId.value = defaultProfileOf(list)?.id ?? null;
        }
        const id = activeProfileId.peek();
        const active = list.find((profile) => profile.id === id);
        if (active) {
          keepActiveProfile(active);
        }
        // A page on Default follows its profile's new default filter, as another device's Update on Default sets it.
        const next = defaultFilter.peek();
        const onDefault =
          profileReady.peek() &&
          before?.id === active?.id &&
          store.activePresetId.peek() === null &&
          filterStatesEqualForPresetMatch(store.appliedFilter.peek(), defaultBefore);
        if (onDefault && !filterStatesEqualForPresetMatch(next, defaultBefore)) {
          applyFilter(next, null);
          return true;
        }
        // Default names the default filter, which the applied filter may now be, or no longer be, and the dropdown
        // lists the presets the profile shows, which the list may have changed.
        syncLoadedPresets();
        return false;
      });
      if (followed) {
        emit("appliedFilterFollowed");
      }
      const after = activeProfile.peek();
      if (before && after && before.id === after.id && !sameView(before, after)) {
        emit("profileViewChanged");
      }
    },

    takeSavedProfile(profile) {
      const list = profiles.peek() ?? [];
      store.takeProfiles(list.some((each) => each.id === profile.id) ? list.map((each) => (each.id === profile.id ? profile : each)) : [...list, profile]);
    },

    profileListsTaken() {
      return listsTaken;
    },

    reviseDefaultFilters(change) {
      let changed = false;
      const next = (profiles.peek() ?? []).map((profile) => {
        const defaultFilter = profile.defaultFilter && reviseFilter(profile.defaultFilter, change);
        if (defaultFilter === profile.defaultFilter) {
          return profile;
        }
        changed = true;
        return { ...profile, defaultFilter };
      });
      if (changed) {
        profiles.value = next;
      }
    },

    reviseRandomOptions(change) {
      const revised = (options: RandomOptions): RandomOptions => {
        const spreadCategoryIds = reviseCategoryIds(options.spreadCategoryIds, change);
        return spreadCategoryIds === options.spreadCategoryIds ? options : { ...options, spreadCategoryIds };
      };
      const saved = randomOptions.saved.peek();
      const savedAfter = revised(saved);
      batch(() => {
        // The saved options are the randomization kind's only values, so they land whole, keeping its preset.
        if (savedAfter !== saved) {
          const kind = values.kinds.randomization;
          kind.landed({ ...savedAfter, spreadCategoryIds: [...savedAfter.spreadCategoryIds] }, kind.preset.peek());
        }
        randomOptions.set(revised(randomOptions.value.peek()));
      });
    },

    enterProfile(id, state) {
      const from = activeProfileId.peek();
      // One batch, so what follows any of it sees all of it, with its profile.
      batch(() => {
        values.take(state);
        entered.value = true;
        store.profileFailure.value = null;
        activeProfileId.value = id;
        const profile = profiles.peek()?.find((candidate) => candidate.id === id);
        if (profile) {
          keepActiveProfile(profile);
        }
        const kept = state.filter;
        applyFilter(kept ? withoutAndLocalModes(filterStateFromApiObject(kept.filterState)) : defaultFilter.peek(), kept?.presetId ?? null);
      });
      keptFilter = JSON.stringify(currentFilter());
      emit(from === null || from === id ? "profileRead" : "profileSwitched");
    },

    setRandomOptions: randomOptions.set,

    setAdvanceAfter(seconds) {
      if (isAdvanceAfter(seconds)) {
        advanceAfter.set(seconds);
      }
    },

    setAutoplayMode: autoplayMode.set,
    setRepeatOneStopsAutoplay: repeatOneStopsAutoplay.set,
    setPlayBehavior: playBehavior.set,
    setDropOldest: dropOldest.set,

    setPickAhead(count) {
      if (isPickAhead(count)) {
        pickAhead.set(count);
      }
    },

    setQueueLimit(limit) {
      queueLimit.value = limit;
    },
    setDontRecordPlays: dontRecordPlays.set,

    setRepeat(value) {
      repeat.value = value;
      options.device.write(REPEAT_KEY, value);
    },

    setAutoplay(on) {
      autoplay.value = on;
      options.device.write(AUTOPLAY_KEY, on);
    },

    playItem(item, place, pictures = { thumbnailVersion: null }) {
      batch(() => {
        const queue = makingRoom(dropPicksOf(leavePlaying(), new Set([item.itemId])), 1);
        const at = place === "next" ? queue.index + 1 : pickStart(queue);
        const entry: QueueEntry = { key: nextQueueKey++, item: playbackItemOf(item), ...pictures };
        setQueue({ ...insertEntries(queue, at, [entry]), index: at });
        store.current.value = item;
      });
    },

    stepQueue(step) {
      const at = stepTarget(queueState.peek(), step, store.current.peek() !== null, repeatNow.peek() === "all");
      if (at === null) {
        return false;
      }
      playAt(at);
      return true;
    },

    playEntry(key) {
      const at = entryIndex(queueState.peek(), key);
      if (at < 0) {
        return false;
      }
      playAt(at);
      return true;
    },

    takePlaying(item) {
      batch(() => {
        store.current.value = item;
        setQueue(withPlayingKept(queueState.peek()));
      });
    },

    stopPlaying(forgetPlace) {
      batch(() => {
        const queue = leavePlaying();
        setQueue(forgetPlace ? { ...queue, index: -1 } : queue);
        store.current.value = null;
      });
    },

    addToQueue(items, place) {
      const before = queueState.peek();
      const settled = tailPlace(before, place);
      const queue = makingRoom(dropPicksOf(before, new Set(items.map((queued) => queued.item.itemId))), items.length);
      setQueue(insertEntries(queue, placeIndex(queue, settled), keyed(items)));
    },

    removeFromQueue(keys) {
      const queue = removeEntries(queueState.peek(), new Set(keys), store.current.peek() !== null);
      if (!queue) {
        return false;
      }
      setQueue(queue);
      return true;
    },

    moveInQueue(keys, to) {
      setQueue(moveEntries(queueState.peek(), new Set(keys), to));
    },

    requeueEntries(keys, place) {
      const before = queueState.peek();
      const start = pickStart(before);
      const wanted = new Set(keys);
      const moved = new Set<number>();
      const block = before.entries.flatMap((entry, at) => {
        if (!wanted.has(entry.key)) {
          return [];
        }
        if (at >= start) {
          moved.add(entry.key);
          return [entry];
        }
        return [{ ...entry, key: nextQueueKey++ }];
      });
      if (block.length === 0) {
        return 0;
      }
      // The moved picks leave the tail first, so only the picks that stay drop for room.
      const queue = makingRoom(removeEntries(before, moved, store.current.peek() !== null) ?? before, block.length);
      setQueue(insertEntries(queue, placeIndex(queue, place), block));
      return block.length;
    },

    clearQueue() {
      replaceWith(EMPTY_QUEUE);
    },

    dropFromQueue(itemIds) {
      setQueue(dropItems(queueState.peek(), new Set(itemIds), store.current.peek() !== null));
    },

    restoreQueue(items, index, picks) {
      if (queueState.peek().entries.length > 0 || store.current.peek()) {
        return false;
      }
      setQueue({ entries: keyed(items), index: Math.max(-1, Math.min(index, items.length - 1)), picks });
      return true;
    },

    replaceQueue(items) {
      batch(() => {
        const entries = keyed(items);
        replaceWith({ entries, index: 0, picks: 0 });
        store.current.value = playingItemOf(entries[0]!);
      });
    },

    loadQueue(items) {
      replaceWith({ entries: keyed(items), index: -1, picks: 0 });
    },

    replaceAroundPlaying(items) {
      const queue = store.current.peek() ? keepingIndexEntry(leavePlaying(), keyed(items)) : null;
      if (!queue) {
        return false;
      }
      replaceWith(queue);
      return true;
    },

    addPicks(items) {
      setQueue(appendPicks(makingPickRoom(queueState.peek(), items.length), keyed(items)));
    },

    dropPicks(itemIds) {
      setQueue(dropPicksOf(queueState.peek(), new Set(itemIds)));
    },

    trimPicks(keep) {
      setQueue(trimPicks(queueState.peek(), keep));
    },

    takePictures(pictures) {
      const queue = queueState.peek();
      let changed = false;
      const entries = queue.entries.map((entry) => {
        const itemPictures = pictures.get(entry.item.itemId);
        if (!itemPictures) {
          return entry;
        }
        changed = true;
        return withPictures(entry, itemPictures);
      });
      if (changed) {
        setQueue({ ...queue, entries });
      }
    },

    takeItemStates(states) {
      const queue = queueState.peek();
      let changed = false;
      const entries = queue.entries.map((entry) => {
        const state = states.get(entry.item.itemId);
        if (!state || holdsState(entry.item, state)) {
          return entry;
        }
        changed = true;
        return { ...entry, item: { ...entry.item, ...state } };
      });
      if (changed) {
        setQueue({ ...queue, entries });
      }
    },

    reviseQueued(itemId, { title, path }) {
      let changed = false;
      const entries = queueState.peek().entries.map((entry) => {
        const item = entry.item;
        if (item.itemId !== itemId) {
          return entry;
        }
        const retitled = (item.title ?? null) !== title;
        const moved = path !== undefined && item.id !== path;
        if (!retitled && !moved) {
          return entry;
        }
        changed = true;
        const { title: _title, ...untitled } = item;
        return { ...entry, item: { ...untitled, ...(title === null ? {} : { title }), id: moved ? path : item.id } };
      });
      if (changed) {
        setQueue({ ...queueState.peek(), entries });
      }
    },

    on(event, listener) {
      listeners[event].push(listener);
    }
  };

  followChanges(advanceAfter.value, () => emit("advanceAfterChanged"));
  followChanges(autoplayMode.value, () => emit("autoplaySettingsChanged"));
  followChanges(repeatOneStopsAutoplay.value, () => emit("autoplaySettingsChanged"));
  followChanges(repeatNow, () => emit("repeatChanged"));
  // Off until the profile's values are read, so a page that loads with it on says so too.
  followChanges(dontRecordPlays.value, (on) => options.relay("info", `developer=dont-record-plays-changed on=${on}`));

  // What the active profile hides changes which presets the dropdown lists and what its matches compare, as when the
  // tag catalog that places a hidden category's tags loads after the presets, so the dropdown is built again.
  effect(() => {
    profileHidden.value;
    untracked(syncLoadedPresets);
  });

  function showPresetList(list: HeaderPresetList): void {
    store.activePresetId.value = list.baseId;
    store.presetMenu.value = { entries: list.entries, selectedValue: list.selectedValue, message: false };
  }

  /**
   * Rebuilds the preset dropdown, which shows "Loading…" until presets have loaded and the page holds the profile's
   * filter, which they name.
   */
  function syncLoadedPresets(): void {
    if (presetsLoadedOnce.peek() && entered.peek()) {
      store.syncHeaderPresets();
    }
  }

  /** Applies `filter`, named for the preset with `presetId` or Default for null, and rebuilds the preset dropdown. */
  function applyFilter(filter: FilterState, presetId: string | null): void {
    store.appliedFilter.value = filter;
    store.activePresetId.value = presetId;
    syncLoadedPresets();
  }

  /**
   * The applied filter and its preset as the profile keeps them. A page on Default with its default filter keeps none,
   * which is the default filter as it is whenever it's read, so a change to that default reaches it.
   */
  function currentFilter(): KeptFilter {
    const filter = store.appliedFilter.peek();
    const presetId = store.activePresetId.peek();
    if (presetId === null && filterStatesEqualForPresetMatch(filter, defaultFilter.peek())) {
      return null;
    }
    return {
      filterState: serializeFilterStateForApi(filter),
      presetId,
      unchanged: isPresetOwnFilter(filter, filterPresets.peek(), presetId, filterView.peek())
    };
  }

  /** Keeps the active profile on this device, writing only a change, as a rename makes. */
  function keepActiveProfile(profile: Profile): void {
    activeProfileName.value = profile.name;
    const record: ActiveProfile = { id: profile.id, name: profile.name };
    if (activeKept?.id !== record.id || activeKept.name !== record.name) {
      activeKept = record;
      options.device.write(ACTIVE_PROFILE_KEY, record);
    }
  }

  function emit<K extends keyof AppStoreEvents>(event: K, ...args: Parameters<AppStoreEvents[K]>): void {
    for (const listener of listeners[event]) {
      (listener as (...values: unknown[]) => void)(...args);
    }
  }

  return store;
}

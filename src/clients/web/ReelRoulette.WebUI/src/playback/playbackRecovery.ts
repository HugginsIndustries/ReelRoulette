import { signal, type ReadonlySignal } from "@preact/signals";
import type { HttpStatusError } from "../api/serverRequest";
import type { AppApi } from "../state/appApi";
import type { AppStore, PlayingItem } from "../state/appStore";
import { probeMedia, type MediaFailure } from "./mediaFailure";
import type { PlaybackStart } from "./playbackSessions";
import type { PlaybackTrace } from "./playbackTrace";
import type { ArmedAttempt, SessionAnswer } from "./player";

/** How long recovery waits before asking again for a fresh session while the connection doesn't know the server is down. */
export const RECOVERY_RETRY_MS = 5_000;

/**
 * How far from the place a video last recovered from, in seconds, a later failure still counts as failing there. A file
 * whose decoding fails at a fixed point fails again once its fresh session plays it on, a little past where it failed
 * first, since the browser decodes ahead of what it shows.
 */
export const SAME_PLACE_SECONDS = 10;

/**
 * How the attempt playing now handles its media's failure: it hasn't failed, it gets a fresh session, it finds out
 * why and goes on from there, or it stopped. The player's timers hold until its video plays again.
 */
export type FailurePhase = "none" | "recovering" | "failing" | "stopped";

/** What recovery needs of the player. */
export interface RecoveryPlayer {
  /** Another attempt has started since `attempt`, or the player let go of its elements. */
  isStale(attempt: ArmedAttempt): boolean;
  /**
   * Where the video is, in seconds, or where it's headed until its metadata loads, such as where it was left, and whether
   * the attempt's video has played.
   */
  video(): { position: number; started: boolean };
  /**
   * Plays the attempt's media on from the stream of the fresh session `start` gives it, taking the item's favorite,
   * blacklist, rating, title, and path from it: a photo shows again, and a video goes on from `position`.
   */
  playOn(attempt: ArmedAttempt, start: PlaybackStart, position: number): void;
  /** A fresh session's start the server refused or didn't answer, which goes on as a history step's does. */
  requestFailed(attempt: ArmedAttempt, answer: Exclude<SessionAnswer, { kind: "started" }>, event: string): void;
  /** Goes on from a failure whose cause is known, skipping the file or stopping on its message. */
  failed(attempt: ArmedAttempt, failure: MediaFailure): void;
  /** The server can't make the stream, and the player stops on its reason, `refusal`'s. */
  streamFailed(refusal: HttpStatusError): void;
  /** Stops on a failure without a notice, as for a 401, whose pairing prompt is the only signal. */
  stopSilently(): void;
}

export interface PlaybackRecoveryOptions {
  store: Pick<AppStore, "current" | "loading" | "reconnecting">;
  api: Pick<AppApi, "request" | "url">;
  trace: PlaybackTrace;
  /**
   * Starts a fresh session for an item, which counts no play, and with `playbackFailed`, says the browser failed to play
   * the item's last session, which the server answers with a transcode.
   */
  renew(itemId: string, options: { playbackFailed: boolean }): Promise<SessionAnswer>;
  player: RecoveryPlayer;
}

/**
 * What the player does when the media of the attempt playing now fails. A video that had played gets a fresh session and
 * plays on from where it was, as after a server restart dropped its session, waiting for the connection while the
 * server can't be reached, unless it failed again at the place it last recovered from, as a file whose decoding fails
 * at a fixed point does, or the server refused its stream, which a fresh session would only wait on again. Anything
 * else, a fresh session that fails before its video plays included, asks the server about the file with a range request
 * to its stream, and a 404 for a stream not renewed since the media last played gets a fresh session first, since the
 * server no longer knowing the session answers the same as a missing file. A video the server has, which the browser
 * failed to play, gets one retry, through a fresh session that says so, which the server answers with a transcode.
 */
export interface PlaybackRecovery {
  readonly phase: FailurePhase;
  /** The video or photo of the attempt playing now failed to load, which hides ambient mode's glow until the next. */
  readonly mediaFailed: ReadonlySignal<boolean>;
  /**
   * The media of the attempt playing now failed, and the player has stopped what moves while it plays. `refused` says the
   * server answered the stream's request with a `503`, its refusal of a stream it can't make, such as one whose wait for
   * an encode slot ran out: a fresh session would only wait again, so the server is asked why at once.
   */
  handleFailure(attempt: ArmedAttempt, refused?: boolean): void;
  /** The attempt's video played, so a later failure of its stream gets a fresh session again. */
  videoPlayed(): void;
  /** The failure's cause is known, and the player goes on from it, skipping the file or stopping on its message. */
  goOn(): void;
  /** The player stopped on the failure. */
  stop(): void;
  /**
   * A pick that skipped on from the failed file played nothing, so the file stays stopped. Returns false, changing
   * nothing, when no failure was being gone on from.
   */
  settle(): boolean;
  /** A new attempt starts, or the player empties: nothing has failed, and nothing was renewed. */
  reset(): void;
}

export function createPlaybackRecovery(options: PlaybackRecoveryOptions): PlaybackRecovery {
  const { store, api, trace, renew, player } = options;
  let phase: FailurePhase = "none";
  const mediaFailed = signal(false);
  /**
   * The attempt got its media a fresh session, and it hasn't played since, so a failure asks about the file without
   * getting another, which can't loop on a fresh session that fails too.
   */
  let renewedSincePlayed = false;
  /** Where the video was when the attempt last got a fresh session, or null before it has. */
  let recoveredAt: number | null = null;
  /**
   * The attempt's video has had its retry, so every fresh session it gets says the browser failed to play it, and a
   * failure its probe reads as the format's goes on from there.
   */
  let retried = false;

  function stale(attempt: ArmedAttempt, event: string): boolean {
    if (!player.isStale(attempt)) return false;
    trace("info", event, { expectedPlayAttemptId: attempt.attemptId });
    return true;
  }

  /** The video failed at the place it last recovered from, or close enough to count as there. */
  function atRecoveredPlace(position: number): boolean {
    return recoveredAt !== null && Math.abs(position - recoveredAt) <= SAME_PLACE_SECONDS;
  }

  /**
   * Resolves once the connection is back: Reconnecting… has shown and ended, or, while it doesn't show, after
   * `RECOVERY_RETRY_MS`, since the connection may not yet know the server is down.
   */
  function connectionBack(): Promise<void> {
    return new Promise((resolve) => {
      let wasDown = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let unsubscribe = () => {};
      const finish = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      // Called at once with whether it shows now, which can't finish the wait.
      unsubscribe = store.reconnecting.subscribe((down) => {
        if (down) {
          wasDown = true;
          clearTimeout(timer);
        } else if (wasDown) {
          finish();
        }
      });
      if (!wasDown) {
        timer = setTimeout(finish, RECOVERY_RETRY_MS);
      }
    });
  }

  /** Plays the attempt's media on from the fresh session `start` gives it, the failure behind it. */
  function playOn(attempt: ArmedAttempt, start: PlaybackStart, position: number): void {
    phase = "none";
    mediaFailed.value = false;
    player.playOn(attempt, start, position);
  }

  /**
   * A video that had played failed, as when a server restart drops its session: it gets a fresh session that counts no
   * second play, and plays on from where it was, playing or paused as it was. While the server can't be
   * reached it waits for the connection, with no dialog. A refused request goes on as a history step's does.
   */
  async function recover(attempt: ArmedAttempt, position: number): Promise<void> {
    const item = store.current.peek()!;
    phase = "recovering";
    renewedSincePlayed = true;
    recoveredAt = position;
    store.loading.hold("media");
    trace("info", "recover-start");
    let answer: SessionAnswer;
    for (;;) {
      if (store.reconnecting.peek()) {
        trace("info", "recover-wait");
        await connectionBack();
        if (stale(attempt, "recover-stale")) return;
      }
      answer = await renew(item.itemId, { playbackFailed: retried });
      if (stale(attempt, "recover-stale")) return;
      if (answer.kind !== "unreachable") break;
      trace("info", "recover-wait");
      await connectionBack();
      if (stale(attempt, "recover-stale")) return;
    }
    if (answer.kind !== "started") {
      player.requestFailed(attempt, answer, "recover-failed");
      return;
    }
    trace("info", "recover");
    playOn(attempt, answer.start, position);
  }

  /**
   * Asks the server about the file whose media failed, keeping Loading… up, and goes on from its answer, unless another
   * play has started by then. The server answers 404 for a session it no longer knows, as after a restart, as well as
   * for a missing file, so a 404 for a stream that hasn't been renewed since the media last played asks for a fresh
   * session first.
   */
  async function probe(attempt: ArmedAttempt): Promise<void> {
    const item = store.current.peek()!;
    phase = "failing";
    store.loading.hold("media");
    // A failed attempt's item has the stream it loaded.
    const result = await probeMedia(api.request, api.url(item.stream!.streamUrl));
    if (stale(attempt, "media-probe-stale")) return;
    if (result.outcome === "unauthorized") {
      trace("warn", "media-probe", { mediaType: attempt.mediaType, statusCode: 401 });
      player.stopSilently();
      return;
    }
    if (result.outcome === "streamFailed") {
      const { statusCode, refusal } = result;
      trace("warn", "media-probe", { mediaType: attempt.mediaType, statusCode, code: refusal.code, failure: result.outcome });
      player.streamFailed(refusal);
      return;
    }
    const { outcome, ...answer } = result;
    trace("warn", "media-probe", { mediaType: attempt.mediaType, ...answer, failure: outcome });
    if (outcome === "missing" && !renewedSincePlayed) {
      await recheck(attempt, item);
      return;
    }
    if (outcome === "format" && attempt.mediaType === "video" && !retried) {
      await retry(attempt, item);
      return;
    }
    player.failed(attempt, outcome);
  }

  /**
   * Plays a video the server has, which the browser failed to play, through a fresh session that says so, which the
   * server answers with a transcode, from where the video failed or was headed. A retry that fails too goes on as a
   * format the browser can't play.
   */
  async function retry(attempt: ArmedAttempt, item: PlayingItem): Promise<void> {
    const { position } = player.video();
    retried = true;
    renewedSincePlayed = true;
    recoveredAt = position;
    const answer = await renew(item.itemId, { playbackFailed: true });
    if (stale(attempt, "retry-stale")) return;
    if (answer.kind !== "started") {
      player.requestFailed(attempt, answer, "retry-failed");
      return;
    }
    trace("info", "retry");
    playOn(attempt, answer.start, position);
  }

  /**
   * Starts a fresh session for a file whose range request answered 404: the session start's 404 means the file is
   * missing, and a fresh session plays on, since only the last one was gone. Any other answer goes on as a history
   * step's does.
   */
  async function recheck(attempt: ArmedAttempt, item: PlayingItem): Promise<void> {
    const { position } = player.video();
    renewedSincePlayed = true;
    recoveredAt = position;
    const answer = await renew(item.itemId, { playbackFailed: retried });
    if (stale(attempt, "media-recheck-stale")) return;
    if (answer.kind !== "started") {
      player.requestFailed(attempt, answer, "media-recheck-failed");
      return;
    }
    trace("info", "media-recheck");
    playOn(attempt, answer.start, position);
  }

  return {
    get phase() {
      return phase;
    },
    mediaFailed,

    handleFailure(attempt, refused = false) {
      if (attempt.mediaType === "video" && !renewedSincePlayed && !refused) {
        const { position, started } = player.video();
        if (started && !atRecoveredPlace(position)) {
          void recover(attempt, position);
          return;
        }
      }
      mediaFailed.value = true;
      void probe(attempt);
    },

    videoPlayed() {
      renewedSincePlayed = false;
    },

    goOn() {
      phase = "failing";
    },

    stop() {
      phase = "stopped";
      mediaFailed.value = true;
    },

    settle() {
      if (phase !== "failing") return false;
      phase = "stopped";
      return true;
    },

    reset() {
      phase = "none";
      mediaFailed.value = false;
      renewedSincePlayed = false;
      recoveredAt = null;
      retried = false;
    }
  };
}

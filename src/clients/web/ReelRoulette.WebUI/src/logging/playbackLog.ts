import type { AppStore } from "../state/appStore";
import type { Checked, Log, WebLogErrorEntry } from "./log";
import type { LogTrace } from "./trace";

/** One play, from its request to its media playing: a random pick's, or any other's. */
export interface PlaybackFlow {
  readonly op: "RandomPickAndPlay" | "PlayItem";
  /** Shared by the play's requests and entries. */
  readonly trace: LogTrace;
}

/** An entry about playback, whose component, category, and context are the same for each. */
interface PlaybackEntry extends Pick<WebLogErrorEntry, "msg" | "data" | "ex"> {
  /** Left out, the play's. */
  op?: string;
}

/** The play an entry is about, when it isn't the one under way, such as one another play took over from. */
interface EntryPlay {
  readonly flow: PlaybackFlow;
  readonly attemptId?: number;
}

type PlaybackLogMethod = <const E extends PlaybackEntry>(entry: E & Checked<E, PlaybackEntry>, play?: EntryPlay) => void;

export interface PlaybackLog {
  info: PlaybackLogMethod;
  warn: PlaybackLogMethod;
}

/**
 * Logs playback steps, each with its play's trace, its attempt's number, which ties an attempt's entries together, and
 * whether an item plays. `flow` is the play under way.
 */
export function createPlaybackLog(store: Pick<AppStore, "current" | "playAttemptId">, log: Log, flow: () => PlaybackFlow): PlaybackLog {
  const method =
    (level: "info" | "warn"): PlaybackLogMethod =>
    (entry: PlaybackEntry, play?: EntryPlay): void => {
      const { op, trace } = play?.flow ?? flow();
      // `PlaybackLogMethod` checked the entry's text, and what's added here is numbers, flags, and the flow's own op.
      const send = log[level] as (whole: WebLogErrorEntry) => Promise<void>;
      void send({
        ...entry,
        comp: "web.player",
        op: entry.op ?? op,
        cat: "action",
        data: { attempt: play?.attemptId ?? store.playAttemptId.peek(), hasCurrent: store.current.peek() !== null, ...entry.data },
        context: { ...trace }
      });
    };
  return { info: method("info"), warn: method("warn") };
}

import { UnauthorizedError } from "../api/serverRequest";
import type { Log } from "./log";
import { newTrace, type LogTrace } from "./trace";

/** What a user changes of items' state, and whether it's set or cleared. */
type ItemStateChange = { change: "favorite" | "blacklist"; on: boolean } | { change: "tags" | "autoTags" };

/**
 * Sends a change to items' state with `send`, and logs one `MutateItemState` entry once the server has taken it, with how
 * many items `countOf` says it covers, or refused it, under the trace `send` gives its request. A failure still throws.
 * A 401 logs nothing, since the pairing prompt asks for what's missing.
 */
export async function mutateItemState<T>(
  log: Log,
  what: ItemStateChange,
  send: (trace: LogTrace) => Promise<T>,
  countOf: (answer: T) => number
): Promise<T> {
  const trace = newTrace();
  const data = { change: what.change, on: "on" in what ? what.on : undefined };
  try {
    const answer = await send(trace);
    void log.info({
      comp: "web.library",
      op: "MutateItemState",
      cat: "action",
      msg: "Item state changed.",
      data: { ...data, count: countOf(answer) },
      context: { ...trace }
    });
    return answer;
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) {
      void log.warn({ comp: "web.library", op: "MutateItemState", cat: "action", msg: "Item state change failed.", data, ex: error, context: { ...trace } });
    }
    throw error;
  }
}

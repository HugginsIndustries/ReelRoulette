import { createLog, type ClientLogRequest, type Log } from "../logging/log";

/** What the page sent to `last.log`: an entry as its request's body carries it. */
export type LoggedEntry = ClientLogRequest;

/** A log that keeps the entries it would send, checked by the same rules as the page's own. */
export function capturedLog(): { log: Log; entries: LoggedEntry[] } {
  const entries: LoggedEntry[] = [];
  return { log: createLog(async (entry) => void entries.push(asSent(entry))), entries };
}

/** The entry through JSON, as its request's body is, so a field left undefined isn't there. */
export function asSent(entry: ClientLogRequest): LoggedEntry {
  return JSON.parse(JSON.stringify(entry)) as LoggedEntry;
}

/** The data of each entry among `entries` whose message is `msg`, with its error, if it has one, as `ex`. */
export function said(entries: readonly LoggedEntry[], msg: string): Array<Record<string, unknown>> {
  return entries.filter((entry) => entry.msg === msg).map(({ data, ex }) => ({ ...data, ...(ex ? { ex } : {}) }));
}

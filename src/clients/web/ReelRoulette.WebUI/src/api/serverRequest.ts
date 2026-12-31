/**
 * Sending requests to the server and reading their JSON, with one wording for each way they fail, whatever the
 * browser or a proxy in between says. `requestFailure` words an error for the user, without a status code or a content
 * type. `last.log` gets an error's type and status from `state/appApi.ts`, never its message.
 */

/** The one message for a request that couldn't reach the server, in every browser. */
export const SERVER_UNREACHABLE_MESSAGE = "Couldn't reach the server.";

/** What the user sees for a success whose body isn't JSON, without its content type. */
const UNEXPECTED_RESPONSE_MESSAGE = "The server sent an unexpected response.";

/** A request that couldn't reach the server, such as one to a server that is stopped. */
export class ServerUnreachableError extends Error {
  constructor() {
    super(SERVER_UNREACHABLE_MESSAGE);
    this.name = "ServerUnreachableError";
  }
}

/**
 * The server answered with a status that isn't a success, with its reason and its code, such as
 * "play_media_unreadable", when it gave them. Its message is "HTTP {status}".
 */
export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string | null = null,
    readonly code: string | null = null,
    message = `HTTP ${status}`
  ) {
    super(message);
    this.name = "HttpStatusError";
  }
}

/** The server answered 401, so the page asks for pairing, which is the only thing to act on. */
export class UnauthorizedError extends HttpStatusError {
  constructor() {
    super(401, null, null, "Unauthorized");
    this.name = "UnauthorizedError";
  }
}

/** A success whose body isn't JSON, such as a proxy's HTML page. Its message names the content type. */
export class UnexpectedResponseError extends Error {
  constructor(contentType: string) {
    super(`The server sent an unexpected response (${contentType}).`);
    this.name = "UnexpectedResponseError";
  }
}

/**
 * Sends a request. The browser reports a request that couldn't reach the server as a `TypeError` in its own words
 * ("Failed to fetch" in Chrome, "Load failed" in Safari, "NetworkError when attempting to fetch resource." in
 * Firefox), which becomes a `ServerUnreachableError`. A cancelled request still throws its `AbortError`.
 */
export async function sendRequest(send: typeof fetch, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await send(input, init);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new ServerUnreachableError();
    }
    throw error;
  }
}

/**
 * Sends requests to the server as `sendRequest` does, and answers every 401 in one place: it asks for pairing, whose
 * prompt is the only thing to act on, and throws an `UnauthorizedError`, for which callers show no failure of their own.
 * Pairing itself, whose 401 means a wrong token, and the `/control` routes, whose 401 means the control token is needed,
 * go around it through `AppApi.requestAroundPairing`.
 */
export function createServerRequester(send: typeof fetch, onUnauthorized: () => void): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await sendRequest(send, input, init);
    if (response.status === 401) {
      onUnauthorized();
      throw new UnauthorizedError();
    }
    return response;
  }) as typeof fetch;
}

/** The response's media type without its parameters, lower-cased, or empty when it has none. */
function mediaType(response: Response): string {
  return (response.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
}

/**
 * Reads a JSON body, as `application/json` or any `+json` type. Any other content type, or a body that doesn't parse,
 * throws an `UnexpectedResponseError` that names the type, in place of a `SyntaxError`.
 */
export async function readJson(response: Response): Promise<unknown> {
  const type = mediaType(response);
  const described = type || "no content type";
  if (type !== "application/json" && !(type.startsWith("application/") && type.endsWith("+json"))) {
    throw new UnexpectedResponseError(described);
  }
  try {
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new UnexpectedResponseError(described);
    }
    throw error;
  }
}

/** A refusal's body, whose `error` and `code` are read only when they are text. */
type RefusalBody = { error?: unknown; code?: unknown };

/**
 * The error for a response whose status isn't a success, with the server's reason and code when its
 * `{ "error": ..., "code": ... }` body gives them.
 */
export async function refusalError(response: Response): Promise<HttpStatusError> {
  let body: RefusalBody | null = null;
  try {
    body = (await readJson(response)) as RefusalBody | null;
  } catch {
    // A body that isn't JSON gives neither.
  }
  const reason = typeof body?.error === "string" && body.error.trim() ? body.error : null;
  const code = typeof body?.code === "string" && body.code ? body.code : null;
  return new HttpStatusError(response.status, reason, code);
}

/** An error's message, or the value itself as text. */
export function errorText(error: unknown): string {
  return (error instanceof Error && error.message) || String(error);
}

/** Where a failure shows: the in-app notice. */
type NoticeDialogs = { notice(message: string): Promise<void> };

/**
 * Words a failed request, with `failed` naming what failed, such as "Saving presets failed". A refusal reads
 * "{failed}: {the server's reason}", or "{failed}." without one. Any other failure reads "{failed}: {why}".
 */
export function requestFailure(failed: string, error: unknown): string {
  if (error instanceof HttpStatusError) {
    return error.reason ? `${failed}: ${error.reason}` : `${failed}.`;
  }
  return `${failed}: ${error instanceof UnexpectedResponseError ? UNEXPECTED_RESPONSE_MESSAGE : errorText(error)}`;
}

/** Words a request the server didn't answer in time, with `failed` naming what failed as for `requestFailure`. */
export function noAnswerFailure(failed: string): string {
  return `${failed}: The server didn't answer in time.`;
}

/**
 * Shows a failed request in `dialogs`' notice, worded as `requestFailure` words it, except a 401, which shows only the
 * pairing prompt the request has asked for.
 */
export function noticeRequestFailure(dialogs: NoticeDialogs, failed: string, error: unknown): void {
  if (error instanceof UnauthorizedError) {
    return;
  }
  void dialogs.notice(requestFailure(failed, error));
}

/**
 * Sends a request with `read`, which throws on a failure as `AppApi.postJson` does, and answers what it read, or null
 * once the failure shows in `dialogs`' notice, as `noticeRequestFailure` shows it.
 */
export async function readWithNotice<T>(dialogs: NoticeDialogs, failed: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    noticeRequestFailure(dialogs, failed, error);
    return null;
  }
}

/**
 * Sends a change with `send` and says whether the server took it. A failure shows in `dialogs`' notice, as
 * `noticeRequestFailure` shows it.
 */
export async function requestWithNotice(dialogs: NoticeDialogs, failed: string, send: () => Promise<Response>): Promise<boolean> {
  const taken = await readWithNotice(dialogs, failed, async () => {
    const response = await send();
    if (!response.ok) {
      throw await refusalError(response);
    }
    return true;
  });
  return taken ?? false;
}

/**
 * How long a playback request may wait for the server before the WebUI cancels it: a random pick, a play request, the
 * range request about a file whose media failed, and the read and the saves of what a profile keeps, which a play and a
 * profile switch wait for.
 */
export const PLAYBACK_REQUEST_TIMEOUT_MS = 10_000;

export type TimedOutcome<T> =
  | { kind: "answered"; value: T }
  | { kind: "failed"; error: unknown }
  /** No answer within the limit, and the request was cancelled. */
  | { kind: "timedOut" };

/** The name of the reason a request past its time limit is cancelled with, which tells it from one the page gave up. */
const TIMED_OUT = "TimeoutError";

/** The reason to cancel a request past its time limit with, so its failure is logged as one the server didn't answer. */
export function timeLimitReason(): DOMException {
  return new DOMException("The server didn't answer in time.", TIMED_OUT);
}

/** Whether the page gave up on a request itself, rather than cancelling it past its time limit. */
export function gaveUp(signal: AbortSignal | null | undefined): boolean {
  return signal?.aborted === true && (signal.reason as { name?: unknown } | undefined)?.name !== TIMED_OUT;
}

/**
 * Runs one request with a time limit: one that doesn't settle in time is cancelled through its signal, with
 * `timeLimitReason`, and its answer is never used, even when it arrives later.
 */
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<TimedOutcome<T>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<TimedOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timedOut" }), timeoutMs);
  });
  const settled = run(controller.signal).then(
    (value): TimedOutcome<T> => ({ kind: "answered", value }),
    (error: unknown): TimedOutcome<T> => ({ kind: "failed", error })
  );
  try {
    const outcome = await Promise.race([settled, timedOut]);
    if (outcome.kind === "timedOut") {
      controller.abort(timeLimitReason());
    }
    return outcome;
  } finally {
    clearTimeout(timer);
  }
}

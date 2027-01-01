import { signal, type ReadonlySignal } from "@preact/signals";
import {
  endpointName,
  jsonPost,
  requestInitOf,
  routePath,
  type ApiRoute,
  type JsonRoute,
  type RouteOptionsArg,
  type RouteFill,
  type RouteResponse
} from "../api/routes";
import { CONTROL_TOKEN_REQUIRED } from "../api/controlRequest";
import { createServerRequester, gaveUp, HttpStatusError, readJson, refusalError, sendRequest } from "../api/serverRequest";
import { sendUpload } from "../api/upload";
import { createLog, errorData, type Log } from "../logging/log";
import { createLogRelay, type LogRelay } from "../logging/logRelay";
import { newTrace, traceparent } from "../logging/trace";

/** A request that fails the same way again within this time adds no entry of its own to `last.log`. */
const FAILURE_REPEAT_MS = 60_000;

/**
 * Server requests the screens share, against the runtime config's API base URL. A request that couldn't reach the
 * server throws a `ServerUnreachableError`, whatever the browser calls it, and every 401 shows the pairing prompt and
 * throws an `UnauthorizedError`, for which no screen shows a failure of its own.
 *
 * Every request to a route carries a trace, its step's or its own, and one that fails logs one `ApiRequest` entry with
 * it, whether the request failed or its answer couldn't be read. A repeat of the same failure within a minute logs
 * nothing, and neither does what isn't a failure: a 401, or an admin route's `control_token_required`, whose prompt asks
 * for what's missing, and a request the page gave up on itself. A caller logs a failed request only as the outcome of a
 * named flow, such as a play or a change to items, under the same trace. `request` alone sends no trace and logs nothing.
 */
export interface AppApi {
  url(path: string): string;
  /** Sends a request to an address that isn't a route of the contract's JSON API, as `fetch` does, with the failures above. */
  request: typeof fetch;
  /**
   * Sends a request to `route`, its path filled as for `post`, whose 401 doesn't mean this device needs pairing:
   * pairing's own, whose 401 is a wrong token, and the `/control` routes', whose 401 means the control token is needed.
   * It goes around the pairing prompt, so only a request that couldn't reach the server throws, as a
   * `ServerUnreachableError`, or `read`, which reads what the caller needs of any answer, so a success whose body fails
   * partway is logged as a failed request.
   */
  requestAroundPairing<R extends ApiRoute<"get" | "post">, T>(
    route: R,
    read: ResponseRead<T>,
    ...options: RouteOptionsArg<R, "get" | "post">
  ): Promise<T>;
  /**
   * Posts a file to `route` with `sendUpload`, around the pairing prompt and read with `read` as `requestAroundPairing`
   * goes. It isn't one of the `postsInFlight`.
   */
  uploadAroundPairing<R extends ApiRoute<"post">, T>(
    route: R,
    read: ResponseRead<T>,
    body: Blob,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal
  ): Promise<T>;
  /**
   * Posts a JSON body, or none without a payload, to `route`, its path filled from the options' `params` and `query`, as
   * `routePath` fills it. The caller checks the response, reading only a refusal's body: `postJson` reads a success's.
   */
  post<R extends ApiRoute<"post">>(route: R, payload?: unknown, ...options: RouteOptionsArg<R, "post">): Promise<Response>;
  /**
   * Reads `route`'s JSON answer, typed as the contract types it, its path filled as for `post`. A failed status throws
   * an `HttpStatusError`, with the server's reason when it gave one, and a body that isn't JSON an
   * `UnexpectedResponseError`.
   */
  getJson<R extends JsonRoute<"get">>(route: R, ...options: RouteOptionsArg<R, "get">): Promise<RouteResponse<R, "get">>;
  /** Posts a JSON body to `route` and reads its JSON answer, failing as `getJson` does. */
  postJson<R extends JsonRoute<"post">>(
    route: R,
    payload?: unknown,
    ...options: RouteOptionsArg<R, "post">
  ): Promise<RouteResponse<R, "post">>;
  /** Logs a structured entry to the server's `last.log`, as `logging/log.ts` describes. Best effort: it never fails. */
  log: Log;
  /** What the log's entries wait in, which the page tells as it goes and as it unmounts. */
  logRelay: Pick<LogRelay, "pageGoes" | "stop">;
  /**
   * The POSTs sent through these requests and not yet answered, which a reload would cut off: every write is one, and so
   * are reads that send a body, such as the library's query. The `last.log` entries aren't counted.
   */
  readonly postsInFlight: ReadonlySignal<number>;
}

/** Reads an answer, whatever its status. */
export type ResponseRead<T> = (response: Response) => T | Promise<T>;

export interface AppApiOptions {
  /** Called when the server answers 401, so the page can ask for pairing. */
  onUnauthorized: () => void;
  /** Defaults to the global `fetch`, looked up on each request. */
  fetch?: typeof fetch;
}

export function createAppApi(apiBaseUrl: string, options: AppApiOptions): AppApi {
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const postsInFlight = signal(0);
  /**
   * `send`, counting each POST until it is answered or fails, and telling the log's relay of an answer from the server,
   * which a proxy's 5xx isn't. It hands back `send`'s own promise, so an answer reaches its caller no later than it would
   * without them.
   */
  const sendTracked: typeof fetch = (input, init) => {
    const sent = send(input, init);
    if (init?.method?.toUpperCase() === "POST") {
      postsInFlight.value += 1;
      const settled = () => {
        postsInFlight.value -= 1;
      };
      void sent.then(settled, settled);
    }
    void sent.then(
      ({ status }) => status < 500 && logRelay.serverAnswered(),
      () => {}
    );
    return sent;
  };
  const request = createServerRequester(sendTracked, options.onUnauthorized);

  function url(path: string): string {
    const normalized = path.startsWith("/") ? path.slice(1) : path;
    return new URL(normalized, `${base}/`).toString();
  }

  // Past the requester and the count, so a 401 never asks for pairing and a waiting entry never holds a reload.
  const logRelay = createLogRelay((entry, signal) => send(url("/api/logs/client"), { ...jsonPost(entry), keepalive: true, signal }));
  const log = createLog(logRelay.add);

  /** When each failure was last logged, by what repeats: its endpoint, method, and error. */
  const failuresLoggedAt = new Map<string, number>();

  /**
   * Sends a request to `route` with `sendWith`, under its step's trace or a new one, and answers what `read` makes of
   * its response, having logged a failure of either.
   */
  async function sendToRoute<T>(
    method: "GET" | "POST",
    route: string,
    options: RouteFill & RequestInit,
    sendWith: (input: string, init: RequestInit) => Promise<Response>,
    read: ResponseRead<T>
  ): Promise<T> {
    const trace = options.trace ?? newTrace();
    const startedAt = performance.now();

    function logFailure(failure: unknown): void {
      const { signal } = options;
      if (gaveUp(signal)) {
        return;
      }
      const ex = signal?.aborted ? signal.reason : failure;
      const endpoint = endpointName(route as ApiRoute<"get" | "post">);
      const { type, code } = errorData(ex);
      const key = [method, endpoint, type, code].join(" ");
      const now = performance.now();
      const loggedAt = failuresLoggedAt.get(key);
      if (loggedAt !== undefined && now - loggedAt < FAILURE_REPEAT_MS) {
        return;
      }
      failuresLoggedAt.set(key, now);
      void log.warn({
        comp: "web.api",
        op: "ApiRequest",
        // A 403 is a permission's outcome.
        cat: code === "403" ? "access" : "general",
        msg: "API request failed.",
        data: { endpoint, method, durationMs: Math.round(now - startedAt) },
        ex,
        context: { ...trace }
      });
    }

    let response: Response;
    try {
      const headers = { ...(options.headers as Record<string, string> | undefined), traceparent: traceparent(trace) };
      response = await sendWith(url(routePath(route, options)), { ...requestInitOf(options), headers });
    } catch (error) {
      // A 401 has asked for pairing.
      if (!(error instanceof HttpStatusError)) {
        logFailure(error);
      }
      throw error;
    }
    if (!response.ok) {
      if (response.status === 403) {
        void refusalError(response.clone()).then((refusal) => refusal.code !== CONTROL_TOKEN_REQUIRED && logFailure(refusal));
      } else if (response.status !== 401) {
        logFailure(new HttpStatusError(response.status));
      }
      return read(response);
    }
    try {
      return await read(response);
    } catch (error) {
      logFailure(error);
      throw error;
    }
  }

  /** A success's JSON, or the refusal `getJson` describes. */
  async function readSuccess(response: Response): Promise<unknown> {
    if (!response.ok) {
      throw await refusalError(response);
    }
    return readJson(response);
  }

  const asAnswered = (response: Response): Response => response;
  const sendAround = (input: string, init: RequestInit): Promise<Response> => sendRequest(sendTracked, input, init);

  return {
    url,
    request,
    // The contract's types check each caller's route, values, and read; here every route is a string.
    requestAroundPairing: ((route: string, read: ResponseRead<unknown>, options: RouteFill & RequestInit = {}) =>
      sendToRoute(options.method === "POST" ? "POST" : "GET", route, options, sendAround, read)) as AppApi["requestAroundPairing"],
    uploadAroundPairing: (route, read, body, onProgress, signal) =>
      sendToRoute("POST", route, { signal }, (input, { headers }) => sendUpload(input, body, onProgress, signal, headers as Record<string, string>), read),
    post: ((route: string, payload?: unknown, options: RouteFill & RequestInit = {}) =>
      sendToRoute("POST", route, { ...jsonPost(payload), ...options }, request, asAnswered)) as AppApi["post"],
    getJson: ((route: string, options: RouteFill & RequestInit = {}) => sendToRoute("GET", route, options, request, readSuccess)) as AppApi["getJson"],
    postJson: ((route: string, payload?: unknown, options: RouteFill & RequestInit = {}) =>
      sendToRoute("POST", route, { ...jsonPost(payload), ...options }, request, readSuccess)) as AppApi["postJson"],
    log,
    logRelay,
    postsInFlight
  };
}

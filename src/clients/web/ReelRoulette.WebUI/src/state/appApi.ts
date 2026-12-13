import { signal, type ReadonlySignal } from "@preact/signals";
import {
  jsonPost,
  requestInitOf,
  routePath,
  type ApiRoute,
  type JsonRoute,
  type RouteOptionsArg,
  type RouteFill,
  type RouteResponse
} from "../api/routes";
import { createServerRequester, readJson, refusalError, sendRequest } from "../api/serverRequest";
import { createLog, type Log } from "../logging/log";

/**
 * Server requests the screens share, against the runtime config's API base URL. A request that couldn't reach the
 * server throws a `ServerUnreachableError`, whatever the browser calls it, and every 401 shows the pairing prompt,
 * sends one `last.log` line naming its route, which the server refuses from a device that isn't paired, and throws an
 * `UnauthorizedError`, for which no screen shows or logs a failure of its own.
 */
export interface AppApi {
  url(path: string): string;
  /** Sends a request to the server, as `fetch` does, with the failures above. */
  request: typeof fetch;
  /**
   * Sends a request to `route`, its path filled as for `post`, whose 401 doesn't mean this device needs pairing:
   * pairing's own, whose 401 is a wrong token, and the `/control` routes', whose 401 means the control token is needed.
   * It goes around the pairing prompt, so only a request that couldn't reach the server throws, as a
   * `ServerUnreachableError`.
   */
  requestAroundPairing<R extends ApiRoute<"get" | "post">>(route: R, ...options: RouteOptionsArg<R, "get" | "post">): Promise<Response>;
  /**
   * Posts a JSON body, or none without a payload, to `route`, its path filled from the options' `params` and `query`, as
   * `routePath` fills it. The caller checks the response.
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
  /** Logs a structured entry to the server's `last.log`, as `logging/log.ts` describes. Best effort: a failure is ignored. */
  log: Log;
  /**
   * Sends one text line to the server's `last.log`, with `comp` `legacy` and `op` `unmigrated` and without `log`'s
   * checks. Temporary, until every line moves to `log`. Best effort: a failure is ignored.
   */
  relayLog(level: string, message: string): Promise<void>;
  /**
   * The POSTs sent through these requests and not yet answered, which a reload would cut off: every write is one, and so
   * are reads that send a body, such as the library's query. The `last.log` lines aren't counted.
   */
  readonly postsInFlight: ReadonlySignal<number>;
}

export interface AppApiOptions {
  /**
   * Called when the server answers 401, so the page can ask for pairing and send its `last.log` line, with the
   * request's route without ids, such as "POST /api/show-in-file-manager/{itemId}".
   */
  onUnauthorized: (route: string) => void;
  /** Defaults to the global `fetch`, looked up on each request. */
  fetch?: typeof fetch;
}

export function createAppApi(apiBaseUrl: string, options: AppApiOptions): AppApi {
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const postsInFlight = signal(0);
  /**
   * `send`, counting each POST until it is answered or fails. It hands back `send`'s own promise, so an answer reaches
   * its caller no later than it would without the count.
   */
  const sendCounted: typeof fetch = (input, init) => {
    const sent = send(input, init);
    if (init?.method?.toUpperCase() === "POST") {
      postsInFlight.value += 1;
      const settled = () => {
        postsInFlight.value -= 1;
      };
      void sent.then(settled, settled);
    }
    return sent;
  };
  const request = createServerRequester(sendCounted, options.onUnauthorized);

  function url(path: string): string {
    const normalized = path.startsWith("/") ? path.slice(1) : path;
    return new URL(normalized, `${base}/`).toString();
  }

  /** Posts to the route's path, as `AppApi.post` describes. */
  function postRoute(route: string, payload: unknown, options: RouteFill & RequestInit = {}): Promise<Response> {
    return request(url(routePath(route, options)), { ...jsonPost(payload), ...requestInitOf(options) });
  }

  const { log, relay } = createLog((entry) => send(url("/api/logs/client"), jsonPost(entry)));

  /** A success's JSON, or the refusal `getJson` describes. */
  async function readSuccess(response: Response): Promise<unknown> {
    if (!response.ok) {
      throw await refusalError(response);
    }
    return readJson(response);
  }

  return {
    url,
    request,
    // The contract's types check each caller's route, values, and read; here every route is a string.
    requestAroundPairing: ((route: string, options?: RouteFill & RequestInit) =>
      sendRequest(sendCounted, url(routePath(route, options)), requestInitOf(options))) as AppApi["requestAroundPairing"],
    post: postRoute as AppApi["post"],
    getJson: (async (route: string, options?: RouteFill & RequestInit) =>
      readSuccess(await request(url(routePath(route, options)), requestInitOf(options)))) as AppApi["getJson"],
    postJson: (async (route: string, payload: unknown, options?: RouteFill & RequestInit) =>
      readSuccess(await postRoute(route, payload, options))) as AppApi["postJson"],
    log,
    relayLog: relay,
    postsInFlight
  };
}

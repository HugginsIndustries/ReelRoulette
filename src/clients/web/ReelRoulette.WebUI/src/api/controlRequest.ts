import type { AppApi } from "../state/appApi";
import { jsonPost, routePath, type ApiRoute, type JsonRoute, type RouteFill, type RouteOptionsArg, type RouteResponse } from "./routes";
import { HttpStatusError, readJson, refusalError } from "./serverRequest";
import { sendUpload } from "./upload";

/** The code of an admin route's 403 from another machine without a control session, such as a source route's. */
export const CONTROL_TOKEN_REQUIRED = "control_token_required";

/**
 * This device has no control session any more, as after the control token changed on another machine, so admin asks
 * for the token again rather than for pairing: a control route's 401, or an admin route's 403 with the code
 * `control_token_required`.
 */
export class ControlSessionEnded extends HttpStatusError {
  constructor(status = 401) {
    super(status, null, null, "Control session ended");
    this.name = "ControlSessionEnded";
  }
}

/**
 * JSON requests to the routes admin uses, around the pairing prompt, since a `/control` route's 401 means the control
 * token is needed. A 401, or a 403 with the code `control_token_required`, throws `ControlSessionEnded`; any other
 * refusal an `HttpStatusError` with the server's reason, from its `error`, or from its `message` where a route words its
 * refusal there, as restart does; a request that couldn't reach the server a `ServerUnreachableError`. A success with no
 * body, as a source's removal answers, resolves to undefined.
 */
export interface ControlRequests {
  /** Reads `route`'s JSON answer, its path filled from `params` and `query`, as `routePath` fills it. */
  get<R extends JsonRoute<"get">>(route: R, ...options: RouteOptionsArg<R, "get">): Promise<RouteResponse<R, "get">>;
  /** Posts `body` as JSON, or nothing without one, to `route`, filled as for `get`, and reads its answer. */
  post<R extends ApiRoute<"post">>(route: R, body?: unknown, ...options: RouteOptionsArg<R, "post">): Promise<RouteResponse<R, "post">>;
  /** A GET whose success is a file rather than JSON, as the library export's: its response, refused as `get` refuses. */
  file<R extends ApiRoute<"get">>(route: R, ...options: RouteOptionsArg<R, "get">): Promise<Response>;
  /**
   * Posts a file, as the library import's upload does, reporting how much of it has gone with `onProgress`, from 0 to
   * 1, and reads its answer and refuses as `post` does. Aborting `signal` ends the upload, which then throws the
   * signal's reason.
   */
  upload<R extends JsonRoute<"post">>(
    route: R,
    body: Blob,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal
  ): Promise<RouteResponse<R, "post">>;
}

export function createControlRequests(api: Pick<AppApi, "requestAroundPairing" | "url">): ControlRequests {
  async function refusal(response: Response): Promise<HttpStatusError> {
    const error = await refusalError(response.clone());
    if (error.reason) return error;
    try {
      const body = (await readJson(response)) as { message?: unknown } | null;
      if (typeof body?.message === "string" && body.message.trim()) return new HttpStatusError(response.status, body.message, error.code);
    } catch {
      // A body that isn't JSON gives no reason.
    }
    return error;
  }

  /** The response of a success, or the refusal `ControlRequests` describes. */
  async function accepted(response: Response): Promise<Response> {
    if (response.status === 401) throw new ControlSessionEnded();
    if (!response.ok) {
      const error = await refusal(response);
      if (response.status === 403 && error.code === CONTROL_TOKEN_REQUIRED) throw new ControlSessionEnded(403);
      throw error;
    }
    return response;
  }

  // The contract's types check each caller's route, values, and read; here every route is a string.
  const requestAround = api.requestAroundPairing as (route: string, options?: RouteFill & RequestInit) => Promise<Response>;

  async function respond(route: string, options?: RouteFill & RequestInit): Promise<Response> {
    return accepted(await requestAround(route, options));
  }

  /** A success's JSON, or undefined for one with no body. */
  async function read(response: Response): Promise<unknown> {
    if (!(await response.clone().text()).trim()) return undefined;
    return readJson(response);
  }

  return {
    get: (async (route: string, options?: RouteFill & RequestInit) => read(await respond(route, options))) as ControlRequests["get"],
    file: ((route: string, options?: RouteFill & RequestInit) => respond(route, options)) as ControlRequests["file"],
    upload: (async (route: string, body: Blob, onProgress: (fraction: number) => void, signal?: AbortSignal) =>
      read(await accepted(await sendUpload(api.url(routePath(route)), body, onProgress, signal)))) as ControlRequests["upload"],
    post: (async (route: string, body?: unknown, options?: RouteFill & RequestInit) =>
      read(await respond(route, { ...jsonPost(body), ...options }))) as ControlRequests["post"]
  };
}

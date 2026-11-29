import type { AppApi } from "../state/appApi";
import { HttpStatusError, readJson, refusalError } from "./serverRequest";

/**
 * A control route's 401: this device has no control session any more, as after the control token changed on another
 * machine, so admin asks for the token again rather than for pairing.
 */
export class ControlSessionEnded extends HttpStatusError {
  constructor() {
    super(401, null, null, "Control session ended");
    this.name = "ControlSessionEnded";
  }
}

/**
 * JSON requests to the routes admin uses, around the pairing prompt, since a `/control` route's 401 means the control
 * token is needed. A 401 throws `ControlSessionEnded`; any other refusal an `HttpStatusError` with the server's reason,
 * from its `error`, or from its `message` where a route words its refusal there, as restart does; a request that
 * couldn't reach the server a `ServerUnreachableError`.
 */
export interface ControlRequests {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

export function createControlRequests(api: Pick<AppApi, "requestAroundPairing">): ControlRequests {
  async function refusal(response: Response): Promise<HttpStatusError> {
    const error = await refusalError(response.clone());
    if (error.reason) return error;
    try {
      const body = await readJson<{ message?: unknown }>(response);
      if (typeof body.message === "string" && body.message.trim()) return new HttpStatusError(response.status, body.message, error.code);
    } catch {
      // A body that isn't JSON gives no reason.
    }
    return error;
  }

  async function send<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await api.requestAroundPairing(path, init);
    if (response.status === 401) throw new ControlSessionEnded();
    if (!response.ok) throw await refusal(response);
    return readJson<T>(response);
  }

  return {
    get: (path) => send(path),
    post: (path, body) =>
      send(path, body === undefined ? { method: "POST" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  };
}

import type { LogTrace } from "../logging/trace";
import type { paths } from "../types/openapi.generated";

/**
 * The server's routes as the generated contract names them, such as "/api/profiles/{profileId}/state", and the types
 * of what each takes and answers. A request names its route and the values that fill it, and `routePath` builds the
 * path it requests, so the compiler checks each read against its route's answer and each value against its name.
 */

/** A method the WebUI sends. */
type RouteMethod = "get" | "post";

/** The routes that take `M`. */
export type ApiRoute<M extends RouteMethod> = {
  [R in keyof paths]: paths[R][M] extends undefined ? never : R;
}[keyof paths];

type Operation<R extends ApiRoute<M>, M extends RouteMethod> = NonNullable<paths[R][M]>;

/** The JSON a route answers a success with, or undefined for a success without JSON. */
export type RouteResponse<R extends ApiRoute<M>, M extends RouteMethod> =
  Operation<R, M> extends { responses: { 200: { content: { "application/json": infer Body } } } } ? Body : undefined;

/** The routes that answer a success with JSON. */
export type JsonRoute<M extends RouteMethod> = {
  [R in ApiRoute<M>]: [RouteResponse<R, M>] extends [undefined] ? never : R;
}[ApiRoute<M>];

/**
 * The values that fill a route's `{name}` parts, or never for a route without any, taken for each route of a union, so
 * a union with any route that has them needs them.
 */
type PathValues<R extends ApiRoute<M>, M extends RouteMethod> = R extends unknown
  ? Operation<R, M>["parameters"] extends { path: infer Values }
    ? Values
    : never
  : never;

/** The query a route takes, or never for a route without one. */
type QueryValues<R extends ApiRoute<M>, M extends RouteMethod> = NonNullable<Operation<R, M>["parameters"]["query"]>;

/** What fills a route's path and query: `params` whenever it has `{name}` parts, and `query` when it takes one. */
type RouteValues<R extends ApiRoute<M>, M extends RouteMethod> = ([PathValues<R, M>] extends [never]
  ? { params?: undefined }
  : { params: PathValues<R, M> }) &
  ([QueryValues<R, M>] extends [never] ? { query?: undefined } : { query?: QueryValues<R, M> });

/** A request's options, with the values that fill its route, and the trace of the step it belongs to, when it has one. */
type RouteRequestInit<R extends ApiRoute<M>, M extends RouteMethod> = RequestInit & { trace?: LogTrace } & RouteValues<R, M>;

/** The trailing options argument, which a route with `{name}` parts requires. */
export type RouteOptionsArg<R extends ApiRoute<M>, M extends RouteMethod> = [PathValues<R, M>] extends [never]
  ? [options?: RouteRequestInit<R, M>]
  : [options: RouteRequestInit<R, M>];

type QueryValue = string | number | boolean;

/** The values `routePath` takes, as `RouteValues` types them for a route, and the request's trace. */
export interface RouteFill {
  trace?: LogTrace;
  params?: Readonly<Record<string, string>>;
  query?: Readonly<Record<string, QueryValue | readonly QueryValue[] | null | undefined>>;
}

/**
 * The path to request for `route`: each `{name}` part filled with its value from `params`, encoded, and the query's
 * values appended, an array's as repeated keys, leaving out a missing one.
 */
export function routePath(route: string, values: RouteFill = {}): string {
  const path = route.replace(/\{(\w+)\}/g, (_part, name: string) => encodeURIComponent(values.params![name]!));
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values.query ?? {})) {
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one !== null && one !== undefined) search.append(name, String(one));
    }
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** The request options without the trace and the values that fill the route, for `fetch`. */
export function requestInitOf(options: RouteFill & RequestInit = {}): RequestInit {
  const { params: _params, query: _query, trace: _trace, ...init } = options;
  return init;
}

/** A POST's request options: `payload` as its JSON body, or no body without one. */
export function jsonPost(payload: unknown): RequestInit {
  return payload === undefined
    ? { method: "POST" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
}

/** A route's name in a log entry: its path in the contract, joined by `-`, such as `api-profiles-profileId-state`. */
type EndpointName<R> = R extends `/${infer Rest}` ? PartName<Rest> : never;
type PartName<P extends string> = P extends `${infer A}/${infer B}`
  ? `${PartName<A>}-${PartName<B>}`
  : P extends `{${infer Name}}${infer Rest}`
    ? `${Name}${PartName<Rest>}`
    : P extends `${infer A}.${infer B}`
      ? `${A}-${B}`
      : P;

/** Names `route` for a log entry. It's made of the contract's own text, so it never holds an id or a token. */
export function endpointName(route: ApiRoute<RouteMethod>): EndpointName<ApiRoute<RouteMethod>> {
  return route.slice(1).replace(/[{}]/g, "").replace(/[/.]/g, "-") as EndpointName<ApiRoute<RouteMethod>>;
}

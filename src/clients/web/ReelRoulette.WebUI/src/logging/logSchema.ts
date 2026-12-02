import type { components } from "../types/openapi.generated";

type Schemas = components["schemas"];

export type LogLevel = Schemas["LogLevel"];
export type LogCategory = Schemas["LogCategory"];
export type LogSource = Schemas["LogSource"];

/** The list as given, which compiles only when it holds every value of `T`, so none the contract adds is left out. */
function every<T>() {
  return <const L extends readonly T[]>(list: L & ([Exclude<T, L[number]>] extends [never] ? unknown : never)): L => list;
}

export const LOG_LEVELS = every<LogLevel>()(["trace", "debug", "info", "warn", "error", "fatal"]);
export const LOG_CATEGORIES = every<LogCategory>()(["action", "access", "job", "lifecycle", "connection", "general"]);
export const LOG_SOURCES = every<LogSource>()(["server", "webui"]);

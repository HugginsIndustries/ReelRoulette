/**
 * The WebUI's log API: a method for each level, each taking an entry with its component and operation, which goes to
 * the server's `last.log` through `POST /api/logs/client`. Privacy is by construction: the types take `msg`, `op`,
 * `evt`, and `data`'s keys and text only as written in the source, which can't hold the user's names, paths, or
 * secrets, and `logRules.ts` checks each entry before it's sent. An entry that breaks a rule is replaced by one that
 * names only the rule. An error is sent as the entry's `ex`, with its type and code, never its message or stack, and
 * the server writes it as `data.error`.
 */

import { HttpStatusError } from "../api/serverRequest";
import type { components } from "../types/openapi.generated";
import { brokenRule, type LogContext, type LogData, type LogRule, type WebLogComp } from "./logRules";
import type { LogCategory, LogLevel } from "./logSchema";

type Schemas = components["schemas"];
export type ClientLogRequest = Schemas["ClientLogRequest"];
type LogError = Schemas["ClientLogException"];

/** An entry, which every level's method takes. */
export interface WebLogEntry {
  comp: WebLogComp;
  /** A PascalCase name, such as `SetFavorite`. */
  op: string;
  /** A stable event name, dot-delimited and lowercase, when it adds something `op` doesn't. */
  evt?: string;
  /** A fixed text, such as "API request failed.", with counts, flags, and durations in `data`. */
  msg: string;
  data?: LogData;
  /** Left out, the server writes `general`. */
  cat?: LogCategory;
  context?: LogContext;
}

/** An entry for `error` and `fatal`, which can also take the error. */
export interface WebLogErrorEntry extends WebLogEntry {
  /** Sent as the entry's `ex`, with its type and code only, which the server writes as `data.error`. */
  ex?: unknown;
}

/** Whether `T` is `any`, which takes any text, as a field of a response read without its type does. */
type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * Text written in the source: a literal or a union of them, never text built at run time, such as a template string,
 * or typed `any`.
 */
type Fixed<T> = IsAny<T> extends true ? never : T extends string ? ({} extends Record<T, 1> ? never : T) : T;

/** Data whose keys and text are all written in the source. */
type FixedData<D> = IsAny<D> extends true ? never : { [K in keyof D]: {} extends Record<K, 1> ? never : FixedValue<D[K]> };

/** A value in data, checked for each member of a union, so an object that can be null or left out is checked too. */
type FixedValue<V> = V extends object ? FixedData<V> : Fixed<V>;

/** The entry with every field it can't take, a field outside `Allowed` or text built at run time, made `never`. */
type Checked<E, Allowed> = {
  [K in keyof E]: K extends "data"
    ? FixedData<E[K]>
    : K extends "msg" | "op" | "evt"
      ? Fixed<E[K]>
      : K extends "context"
        ? { [C in keyof E[K]]: C extends keyof LogContext ? E[K][C] : never }
        : K extends keyof Allowed
          ? E[K]
          : never;
};

/** Logs an entry at the method's level. Best effort: it never fails, and a failure to send is ignored. */
type LogMethod = <const E extends WebLogEntry>(entry: E & Checked<E, WebLogEntry>) => Promise<void>;
type ErrorLogMethod = <const E extends WebLogErrorEntry>(entry: E & Checked<E, WebLogErrorEntry>) => Promise<void>;

export interface Log {
  trace: LogMethod;
  debug: LogMethod;
  info: LogMethod;
  warn: LogMethod;
  error: ErrorLogMethod;
  fatal: ErrorLogMethod;
}

/** The message of the entry that replaces one that broke a rule. */
export const REFUSED_MESSAGE = "Refused a log entry that broke the privacy rules.";

/** An error's name, which `ex` keeps only when it is a plain identifier. */
const ERROR_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/**
 * The log API, and the relay, which sends a text line as it is, with `comp` `legacy` and `op` `unmigrated`, without
 * the API's checks, which can't tell every name in it. The relay is temporary, until every line moves to the API.
 */
export function createLog(post: (entry: ClientLogRequest) => Promise<unknown>): {
  log: Log;
  relay(level: string, message: string): Promise<void>;
} {
  async function send(entry: ClientLogRequest): Promise<void> {
    try {
      await post(entry);
    } catch {
      // Client logging is best-effort and must never break UX flow.
    }
  }

  const method =
    (lvl: LogLevel) =>
    (entry: WebLogErrorEntry): Promise<void> => {
      const rule = brokenRule(entry);
      return send(rule ? refusal(lvl, entry, rule) : request(lvl, entry));
    };

  return {
    log: {
      trace: method("trace"),
      debug: method("debug"),
      info: method("info"),
      warn: method("warn"),
      error: method("error"),
      fatal: method("fatal")
    },
    relay(level, message) {
      return send({
        lvl: (level || "info") as LogLevel,
        svc: "webui",
        comp: "legacy",
        op: "unmigrated",
        msg: String(message || "")
      });
    }
  };
}

function request(lvl: LogLevel, { comp, op, evt, msg, data, cat, context, ex }: WebLogErrorEntry): ClientLogRequest {
  return {
    ...context,
    lvl,
    cat,
    svc: "webui",
    comp,
    op,
    evt,
    msg,
    data,
    ex: ex === undefined ? undefined : errorData(ex)
  };
}

/**
 * The entry that replaces one that broke `rule`, at its level, naming only the rule, with its `comp` and `op` once
 * they've passed their checks, else `web.app` and `Log`.
 */
function refusal(lvl: LogLevel, entry: WebLogEntry, rule: LogRule): ClientLogRequest {
  return {
    lvl,
    svc: "webui",
    comp: rule === "comp" ? "web.app" : entry.comp,
    op: rule === "comp" || rule === "op" ? "Log" : entry.op,
    msg: REFUSED_MESSAGE,
    data: { rule }
  };
}

/**
 * What an entry's `ex` keeps of an error: its type and its code. The type is an error's name, another object's class,
 * such as `MediaError` for a video's error, or what a thrown value is, such as `string`. The code is a failed
 * request's HTTP status, or an error's own number, such as a `MediaError`'s or a `DOMException`'s. Never its message,
 * which can hold a file name or a URL, or its stack.
 */
export function errorData(ex: unknown): LogError {
  if (typeof ex !== "object" || ex === null) return { type: typeof ex };
  const name: unknown = ex instanceof Error ? ex.name : Object.getPrototypeOf(ex)?.constructor?.name;
  const type = typeof name === "string" && ERROR_TYPE.test(name) ? name : ex instanceof Error ? "Error" : "object";
  const code = ex instanceof HttpStatusError ? ex.status : (ex as { code?: unknown }).code;
  // A DOMException's code is 0 for the kinds that have none, such as NotAllowedError.
  return typeof code === "number" && Number.isFinite(code) && code !== 0 ? { type, code: String(code) } : { type };
}

/**
 * The rules an entry logged through the WebUI's log API keeps, so `last.log` never gets a file name or path, a tag,
 * category, preset, profile, or source name, search text, a token, cookie, PIN, or other secret, or an id that can
 * name an item. The API's types take only text written in the source (`log.ts`); these checks find, by its shape,
 * what gets past them, such as a value cast to another type.
 */

import type { components } from "../types/openapi.generated";
import { LOG_CATEGORIES } from "./logSchema";

/** The WebUI's components. New code can add to them. */
const WEB_LOG_COMPONENTS = ["web.app", "web.player", "web.library", "web.api", "web.sse"] as const;
export type WebLogComp = (typeof WEB_LOG_COMPONENTS)[number];

/** A value in `data`. One left undefined isn't sent. */
type LogValue = string | number | boolean | null | undefined;

/** Values that describe the event, and objects of them, one level deep. */
export interface LogData {
  readonly [key: string]: LogValue | { readonly [key: string]: LogValue };
}

/** The fields of an entry that a client sends as its context, each one the contract names. */
const LOG_CONTEXT_FIELDS = [
  "clientOpId",
  "traceId",
  "spanId",
  "clientId",
  "sessionId",
  "ver",
  "build"
] as const satisfies ReadonlyArray<keyof components["schemas"]["ClientLogRequest"]>;

/** What ties an entry to others, and the client's version, each sent as the entry's own field. */
export type LogContext = Pick<components["schemas"]["ClientLogRequest"], (typeof LOG_CONTEXT_FIELDS)[number]>;

/** The rule an entry broke, which the safe entry that replaces it names. */
export type LogRule =
  | "comp"
  | "op"
  | "evt"
  | "cat"
  | "msg"
  | "context"
  | "data.shape"
  | "data.size"
  | "data.key"
  | "data.text"
  | "data.name"
  | "data.secret";

const MAX_MSG_LENGTH = 200;
const MAX_EVT_LENGTH = 96;
/** The most fields `data` or an object in it has. */
const MAX_DATA_FIELDS = 16;
/** The most bytes `data` takes as JSON, which leaves room for `ex` within the server's 4 KB for both. */
const MAX_DATA_BYTES = 2048;

/** A PascalCase name, as the server's operations have. */
const OP = /^[A-Z][A-Za-z0-9]{0,63}$/;
/** Dot-delimited and lowercase. */
const EVT = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)*$/;
/**
 * A control character or line break, a path's or URL's slash or backslash, a `key=value` pair, an address's `@`, or a
 * dot between two letters or digits, as in a file name, a domain, or a version.
 */
const MSG_REFUSED = /[\u0000-\u001f\u007f\u2028\u2029/\\=@]|[A-Za-z0-9]\.[A-Za-z0-9]/;
/** camelCase. */
const DATA_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;
/** Letters, digits, `_`, and `-`, so no path, URL, file name, or words with spaces between them. */
const DATA_TEXT = /^[A-Za-z0-9_-]{1,64}$/;
const CONTEXT_TEXT = /^[A-Za-z0-9._:+-]{1,128}$/;

/** Last words of a key that say its text is a name, a path, search text, or an id, besides any ending in `name` or `path`. */
const NAME_WORDS = new Set([
  "title",
  "label",
  "tag",
  "category",
  "preset",
  "playlist",
  "profile",
  "source",
  "search",
  "query",
  "text",
  "file",
  "folder",
  "directory",
  "url",
  "uri",
  "href",
  "id"
]);

/** Last words of a key that say its text or number is a secret, such as a PIN. */
const SECRET_WORDS = new Set(["token", "cookie", "pin", "password", "passcode", "secret", "authorization", "credential"]);

/** The rule the entry breaks, or null when it keeps them all. */
export function brokenRule(entry: {
  comp: unknown;
  op: unknown;
  evt?: unknown;
  msg: unknown;
  data?: unknown;
  cat?: unknown;
  context?: unknown;
}): LogRule | null {
  if (!(WEB_LOG_COMPONENTS as readonly unknown[]).includes(entry.comp)) return "comp";
  if (typeof entry.op !== "string" || !OP.test(entry.op)) return "op";
  if (entry.evt !== undefined && (typeof entry.evt !== "string" || entry.evt.length > MAX_EVT_LENGTH || !EVT.test(entry.evt))) {
    return "evt";
  }
  if (entry.cat !== undefined && !(LOG_CATEGORIES as readonly unknown[]).includes(entry.cat)) return "cat";
  if (!fixedMessage(entry.msg)) return "msg";
  if (entry.context !== undefined && !safeContext(entry.context)) return "context";
  return entry.data === undefined ? null : dataRule(entry.data);
}

function fixedMessage(msg: unknown): boolean {
  return typeof msg === "string" && msg.trim() !== "" && msg.length <= MAX_MSG_LENGTH && !MSG_REFUSED.test(msg);
}

function safeContext(context: unknown): boolean {
  return (
    isPlainObject(context) &&
    Object.entries(context).every(
      ([field, value]) =>
        (LOG_CONTEXT_FIELDS as readonly string[]).includes(field) && (value === undefined || (typeof value === "string" && CONTEXT_TEXT.test(value)))
    )
  );
}

function dataRule(data: unknown): LogRule | null {
  const rule = objectRule(data, true);
  if (rule) return rule;
  return new TextEncoder().encode(JSON.stringify(data)).length > MAX_DATA_BYTES ? "data.size" : null;
}

function objectRule(data: unknown, topLevel: boolean): LogRule | null {
  if (!isPlainObject(data)) return "data.shape";
  const fields = Object.entries(data);
  if (fields.length > MAX_DATA_FIELDS) return "data.size";
  for (const [key, value] of fields) {
    // `error` is what `ex` becomes.
    if (!DATA_KEY.test(key) || (topLevel && key === "error")) return "data.key";
    const rule = topLevel && isPlainObject(value) ? objectRule(value, false) : valueRule(key, value);
    if (rule) return rule;
  }
  return null;
}

/**
 * The rule a value breaks under its key. Text is refused under a key whose last word says it holds a name, a path, search
 * text, an id, or a secret, and a number only under a secret's, such as `pin`. So a number under any other key is sent,
 * and so is text under one whose last word says none of those, such as `sourceType` or `pinAttempts`.
 */
function valueRule(key: string, value: unknown): LogRule | null {
  // Undefined is left out of the JSON that's sent, and null and booleans hold nothing private.
  if (value === undefined || value === null || typeof value === "boolean") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "data.shape";
    return SECRET_WORDS.has(lastWord(key)) ? "data.secret" : null;
  }
  if (typeof value !== "string") return "data.shape";
  const word = lastWord(key);
  if (SECRET_WORDS.has(word)) return "data.secret";
  // `name` and `path`, and words such as `filename`, `pathname`, and `hostname`.
  if (NAME_WORDS.has(word) || /(?:name|path)$/.test(word)) return "data.name";
  return DATA_TEXT.test(value) && !looksLikeToken(value) ? null : "data.text";
}

/**
 * The key's last camelCase word, in lowercase and without a plural `s`, which says what its value is, as `name` does
 * for `tagNames` and `type` for `sourceType`.
 */
function lastWord(key: string): string {
  return key
    .replace(/^.*[a-z0-9](?=[A-Z])/, "")
    .toLowerCase()
    .replace(/(?:ie)?s$/, (plural) => (plural === "ies" ? "y" : ""));
}

/** Long text that mixes letters and digits, as a token, a GUID, or another generated id does. */
function looksLikeToken(text: string): boolean {
  return text.length >= 20 && /[A-Za-z]/.test(text) && /[0-9]/.test(text);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

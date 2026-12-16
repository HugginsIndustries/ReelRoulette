import { describe, expect, it } from "vitest";
import { HttpStatusError, ServerUnreachableError } from "../api/serverRequest";
import { createLog, REFUSED_MESSAGE, type ClientLogRequest, type Log } from "../logging/log";
import type { LogRule } from "../logging/logRules";
import { createAppApi } from "../state/appApi";

const PATH = "/home/user/Videos/private.mp4";

function recordingLog() {
  const sent: ClientLogRequest[] = [];
  // Through JSON, as the request's body is, so a field left undefined isn't sent.
  const { log, relay } = createLog(async (entry) => void sent.push(JSON.parse(JSON.stringify(entry))));
  return { log, relay, sent };
}

/** The `info` method as code that gets past the types sees it, such as code that casts a value to another type. */
function untyped(log: Log): (entry: object) => Promise<void> {
  return log.info as unknown as (entry: object) => Promise<void>;
}

const BASE = { comp: "web.library", op: "Refresh", msg: "Library refreshed." } as const;

/** Stands in for a video's `MediaError`, which isn't an `Error` and which Node doesn't have. */
class FakeMediaError {
  constructor(
    readonly code: number,
    readonly message: string
  ) {}
}

function refusal(rule: LogRule, comp = "web.library", op = "Refresh"): ClientLogRequest {
  return { lvl: "info", svc: "webui", comp, op, msg: REFUSED_MESSAGE, data: { rule } };
}

describe("log", () => {
  it("sends each level's entries at that level, with their comp, op, evt, msg, and data", async () => {
    const { log, sent } = recordingLog();
    const entry = {
      comp: "web.player",
      op: "Play",
      evt: "web.player.started",
      msg: "Playback started.",
      data: { muted: false, durationMs: 1200.5, mediaType: "video", stage: { attempt: 2, none: null } }
    } as const;

    await log.trace(entry);
    await log.debug(entry);
    await log.info(entry);
    await log.warn(entry);
    await log.error(entry);
    await log.fatal(entry);

    const { comp, op, evt, msg, data } = entry;
    expect(sent).toEqual(
      (["trace", "debug", "info", "warn", "error", "fatal"] as const).map((lvl) => ({ lvl, svc: "webui", comp, op, evt, msg, data }))
    );
  });

  it("sends each context field as the entry's own field", async () => {
    const { log, sent } = recordingLog();
    const context = {
      clientOpId: "op-7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7",
      clientId: "c1",
      sessionId: "s1",
      ver: "0.15.1",
      build: "abc123",
      clientTs: "2026-12-02T10:00:00.000Z"
    };

    await log.info({ ...BASE, context });
    await untyped(log)({ ...BASE, context: { srcIp: "10.0.0.1" } });
    await untyped(log)({ ...BASE, context: { ingestReqId: "1" } });
    await untyped(log)({ ...BASE, context: { userAgent: "curl" } });
    await untyped(log)({ ...BASE, context: { clientId: PATH } });

    expect(sent).toEqual([
      { lvl: "info", svc: "webui", ...BASE, ...context },
      refusal("context"),
      refusal("context"),
      refusal("context"),
      refusal("context")
    ]);
  });

  it("sends the category an entry gives, and leaves it out of one that gives none", async () => {
    const { log, sent } = recordingLog();

    await log.info({ ...BASE, cat: "job" });
    await log.info(BASE);
    await untyped(log)({ ...BASE, cat: "debug" });

    expect(sent).toEqual([{ lvl: "info", svc: "webui", ...BASE, cat: "job" }, { lvl: "info", svc: "webui", ...BASE }, refusal("cat")]);
  });

  it("sends an error as the entry's ex, with its type and code and never its message or stack", async () => {
    const { log, sent } = recordingLog();
    const named = new Error(`Could not read ${PATH}`);
    named.name = PATH;
    const errors: Array<[unknown, object]> = [
      [new HttpStatusError(404, `No item at ${PATH}`, "item_missing"), { type: "HttpStatusError", code: "404" }],
      [new TypeError(`Cannot read ${PATH}`), { type: "TypeError" }],
      [new DOMException(`Aborted ${PATH}`, "AbortError"), { type: "AbortError", code: "20" }],
      [new DOMException(`Not allowed ${PATH}`, "NotAllowedError"), { type: "NotAllowedError" }],
      [new FakeMediaError(4, `Unsupported ${PATH}`), { type: "FakeMediaError", code: "4" }],
      [{ code: 2, message: PATH }, { type: "Object", code: "2" }],
      [Object.assign(Object.create(null), { message: PATH }), { type: "object" }],
      [new ServerUnreachableError(), { type: "ServerUnreachableError" }],
      [named, { type: "Error" }],
      [PATH, { type: "string" }]
    ];

    for (const [ex] of errors) {
      await log.error({ comp: "web.api", op: "SetFavorite", msg: "API request failed.", data: { attempt: 2 }, ex });
    }
    await log.fatal({ comp: "web.app", op: "Start", msg: "Start failed.", ex: new RangeError(PATH) });

    expect(sent.map((entry) => [entry.lvl, entry.data, entry.ex])).toEqual([
      ...errors.map(([, error]) => ["error", { attempt: 2 }, error]),
      ["fatal", undefined, { type: "RangeError" }]
    ]);
    const text = JSON.stringify(sent);
    expect(text).not.toContain("private");
    expect(text).not.toContain("Cannot read");
    expect(text).not.toContain("    at ");
  });

  it("sends data at its limits, and refuses data that's too big or isn't plain values", async () => {
    const { log, sent } = recordingLog();
    const fields = (count: number, value: unknown = 1) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`field${i}`, value]));
    // 2,048 bytes of JSON: two objects of 16 fields, and one more field whose text fills it up.
    const inner = fields(16, "x".repeat(50));
    const atLimit = { a: inner, b: inner, rest: "y".repeat(2048 - JSON.stringify({ a: inner, b: inner, rest: "" }).length) };
    expect(new TextEncoder().encode(JSON.stringify(atLimit)).length).toBe(2048);
    const allowed = [fields(16), { nested: fields(16) }, atLimit];
    const refused: Array<[unknown, LogRule]> = [
      [fields(17), "data.size"],
      [{ nested: fields(17) }, "data.size"],
      [{ ...atLimit, rest: `${atLimit.rest}y` }, "data.size"],
      [[1, 2], "data.shape"],
      ["text", "data.shape"],
      [{ list: [1, 2] }, "data.shape"],
      [{ at: new Date(0) }, "data.shape"],
      [{ seen: new Map() }, "data.shape"],
      [{ run: () => 1 }, "data.shape"],
      [{ ratio: Number.NaN }, "data.shape"],
      [{ ratio: Number.POSITIVE_INFINITY }, "data.shape"],
      [{ a: { b: { c: 1 } } }, "data.shape"],
      [{ "bad-key": 1 }, "data.key"],
      [{ BadKey: 1 }, "data.key"],
      [{ error: { type: "Error" } }, "data.key"]
    ];

    for (const data of [...allowed, ...refused.map(([data]) => data)]) {
      await untyped(log)({ ...BASE, data });
    }

    expect(sent).toEqual([
      ...allowed.map((data) => ({ lvl: "info", svc: "webui", ...BASE, data })),
      ...refused.map(([, rule]) => refusal(rule))
    ]);
  });

  it("refuses a path, a name, or a secret in the shapes the privacy rules list, and sends none of it", async () => {
    const { log, sent } = recordingLog();
    const refused: Array<[object, LogRule, string]> = [
      // Messages
      [{ msg: `Could not read ${PATH}.` }, "msg", PATH],
      [{ msg: "Could not read C:\\Videos\\Beach." }, "msg", "Videos"],
      [{ msg: "Loaded clip.mp4 again." }, "msg", "clip"],
      [{ msg: "Opened example.com today." }, "msg", "example"],
      [{ msg: "Request to https://x failed." }, "msg", "https"],
      [{ msg: "Saved tag=Beach." }, "msg", "Beach"],
      [{ msg: "Signed in as someone@mail." }, "msg", "someone"],
      [{ msg: "Saved Beach\nand more." }, "msg", "Beach"],
      [{ msg: "   " }, "msg", "   "],
      [{ msg: "Long ".repeat(41) }, "msg", "Long Long"],
      // Text in data
      [{ data: { kind: PATH } }, "data.text", PATH],
      [{ data: { kind: "C:\\Videos" } }, "data.text", "Videos"],
      [{ data: { kind: "clip.mp4" } }, "data.text", "clip"],
      [{ data: { endpoint: "http://192.168.1.20:51301/api/media/abc" } }, "data.text", "192.168"],
      [{ data: { kind: "beach at sunset" } }, "data.text", "sunset"],
      [{ data: { kind: "0123456789abcdef0123456789abcdef" } }, "data.text", "0123456789abcdef"],
      [{ data: { kind: "3f2504e0-4f89-11d3-9a0c-0305e82c3301" } }, "data.text", "3f2504e0"],
      [{ data: { kind: "x".repeat(65) } }, "data.text", "xxxx"],
      [{ data: { kind: "" } }, "data.text", '"kind"'],
      // Names, search text, and ids, by their key
      [{ data: { tag: "Beach" } }, "data.name", "Beach"],
      [{ data: { tagNames: "Beach" } }, "data.name", "Beach"],
      [{ data: { categoryName: "People" } }, "data.name", "People"],
      [{ data: { categories: "People" } }, "data.name", "People"],
      [{ data: { presetName: "Favorites" } }, "data.name", "Favorites"],
      [{ data: { playlist: "Trips" } }, "data.name", "Trips"],
      [{ data: { deletedPlaylist: "Trips" } }, "data.name", "Trips"],
      [{ data: { profile: "Kids" } }, "data.name", "Kids"],
      [{ data: { source: "Nas" } }, "data.name", "Nas"],
      [{ data: { searchText: "sunset" } }, "data.name", "sunset"],
      [{ data: { query: "sunset" } }, "data.name", "sunset"],
      [{ data: { title: "Holiday" } }, "data.name", "Holiday"],
      [{ data: { fileName: "clip" } }, "data.name", "clip"],
      [{ data: { filename: "clip" } }, "data.name", "clip"],
      [{ data: { sourcePath: "Videos" } }, "data.name", "Videos"],
      [{ data: { pathname: "Videos" } }, "data.name", "Videos"],
      [{ data: { username: "someone" } }, "data.name", "someone"],
      [{ data: { hostname: "nas" } }, "data.name", "nas"],
      [{ data: { itemIds: "abc" } }, "data.name", "abc"],
      [{ data: { folder: "Videos" } }, "data.name", "Videos"],
      [{ data: { itemId: "abc" } }, "data.name", "abc"],
      [{ data: { mediaURL: "abc" } }, "data.name", "abc"],
      [{ data: { filter: { tag: "Beach" } } }, "data.name", "Beach"],
      // Secrets, by their key
      [{ data: { token: "abc" } }, "data.secret", "abc"],
      [{ data: { controlToken: "abc" } }, "data.secret", "abc"],
      [{ data: { pin: 4826 } }, "data.secret", "4826"],
      [{ data: { adminPin: 4826 } }, "data.secret", "4826"],
      [{ data: { cookie: "abc" } }, "data.secret", "abc"],
      [{ data: { password: "hunter2" } }, "data.secret", "hunter2"],
      [{ data: { secret: "abc" } }, "data.secret", "abc"],
      [{ data: { authorization: "Bearer" } }, "data.secret", "Bearer"],
      [{ data: { credentials: "abc" } }, "data.secret", "abc"]
    ];

    for (const [fields] of refused) {
      await untyped(log)({ ...BASE, ...fields });
    }

    expect(sent).toEqual(refused.map(([, rule]) => refusal(rule)));
    for (const [, , secret] of refused) {
      expect(JSON.stringify(sent)).not.toContain(secret);
    }
  });

  it("sends text under a key whose last word names nothing private, numbers, flags, and null under a name's, and flags under a secret's", async () => {
    const { log, sent } = recordingLog();
    const data = {
      sourceType: "nas",
      tagMatchMode: "any",
      fileType: "video",
      grid: "dense",
      endpoint: "SetFavorite",
      pinAttempts: 3,
      tagCount: 3,
      tags: 3,
      hasSource: true,
      itemIds: null,
      tokenRequired: true,
      pin: false,
      statusCode: 404,
      elapsedMs: 12.5
    } as const;

    await log.warn({ ...BASE, msg: "Couldn't reach the server, so it tried again (once): 3 left.", data });

    expect(sent).toEqual([{ lvl: "warn", svc: "webui", ...BASE, msg: "Couldn't reach the server, so it tried again (once): 3 left.", data }]);
  });

  it("refuses a comp outside the WebUI's, legacy included, an op that isn't PascalCase, and an evt that isn't lowercase", async () => {
    const { log, sent } = recordingLog();

    await untyped(log)({ ...BASE, comp: "legacy" });
    await untyped(log)({ ...BASE, comp: "server", op: "not an op" });
    await untyped(log)({ ...BASE, op: "refresh" });
    await untyped(log)({ ...BASE, op: `Refresh${PATH}` });
    await untyped(log)({ ...BASE, evt: "Web.Library.Refreshed" });
    await untyped(log)({ ...BASE, evt: "web.library./home" });

    expect(sent).toEqual([
      refusal("comp", "web.app", "Log"),
      refusal("comp", "web.app", "Log"),
      refusal("op", "web.library", "Log"),
      refusal("op", "web.library", "Log"),
      refusal("evt"),
      refusal("evt")
    ]);
    expect(sent.some((entry) => entry.comp === "legacy")).toBe(false);
  });

  it("relays a line as it is, at its own level, as the only entry with comp legacy", async () => {
    const { relay, sent } = recordingLog();

    await relay("warn", "library=item-read-failed status=404");
    await relay("error", "ui-error screen=player error=TypeError");
    await relay("", "status=Ready");

    expect(sent).toEqual([
      { lvl: "warn", svc: "webui", comp: "legacy", op: "unmigrated", msg: "library=item-read-failed status=404" },
      { lvl: "error", svc: "webui", comp: "legacy", op: "unmigrated", msg: "ui-error screen=player error=TypeError" },
      { lvl: "info", svc: "webui", comp: "legacy", op: "unmigrated", msg: "status=Ready" }
    ]);
  });

  it("posts each entry to the server's client log, and ignores a failure to send it", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const api = createAppApi("http://localhost:51301", {
      onUnauthorized: () => {},
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return new Response(null, { status: 401 });
      }) as typeof fetch
    });

    await api.log.info(BASE);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "http://localhost:51301/api/logs/client", init: { method: "POST", headers: { "Content-Type": "application/json" } } });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ lvl: "info", svc: "webui", ...BASE });

    const failing = createLog(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(failing.log.error({ ...BASE, ex: new Error("x") })).resolves.toBeUndefined();
  });
});

/**
 * What the types refuse, which the typecheck `npm run verify` runs checks: text built at run time in `msg`, `op`,
 * `evt`, or `data`, a key built at run time, `comp` `legacy`, a field the server adds, and `ex` outside `error` and
 * `fatal`. Never called.
 */
export function refusedAtCompileTime(log: Log, tagName: string, count: number, read: any, maybe: boolean): void {
  let message = "Saved.";
  message = `${message} `;
  // @ts-expect-error a message built at run time
  void log.info({ ...BASE, msg: `Saved ${tagName}.` });
  // @ts-expect-error a message in a variable
  void log.info({ ...BASE, msg: message });
  // @ts-expect-error an op built at run time
  void log.info({ ...BASE, op: `Refresh${tagName}` });
  // @ts-expect-error an evt built at run time
  void log.info({ ...BASE, evt: `web.library.${tagName}` });
  // @ts-expect-error a name in data
  void log.info({ ...BASE, data: { tag: tagName } });
  // @ts-expect-error a name in an object in data
  void log.info({ ...BASE, data: { filter: { tag: tagName } } });
  // @ts-expect-error a key built at run time
  void log.info({ ...BASE, data: { [tagName]: count } });
  // @ts-expect-error a list
  void log.info({ ...BASE, data: { counts: [count] } });
  // @ts-expect-error an object two levels deep
  void log.info({ ...BASE, data: { a: { b: { count } } } });
  // @ts-expect-error comp legacy, which only the relay sends
  void log.info({ ...BASE, comp: "legacy" });
  // @ts-expect-error a level as a field
  void log.info({ ...BASE, lvl: "error" });
  // @ts-expect-error a field the server adds
  void log.info({ ...BASE, context: { srcIp: "10.0.0.1" } });
  // @ts-expect-error a field the server adds
  void log.info({ ...BASE, context: { userAgent: "curl" } });
  // @ts-expect-error a field the server adds
  void log.info({ ...BASE, context: { ingestReqId: "1" } });
  // @ts-expect-error an error outside error and fatal
  void log.warn({ ...BASE, ex: new Error("x") });
  // @ts-expect-error no comp
  void log.info({ op: "Refresh", msg: "Library refreshed." });
  // @ts-expect-error no op
  void log.info({ comp: "web.library", msg: "Library refreshed." });
  // @ts-expect-error a message typed any, as a response's field is
  void log.info({ ...BASE, msg: read });
  // @ts-expect-error an op typed any
  void log.info({ ...BASE, op: read.op });
  // @ts-expect-error an evt typed any
  void log.info({ ...BASE, evt: read });
  // @ts-expect-error a value in data typed any
  void log.info({ ...BASE, data: { kind: read.name } });
  // @ts-expect-error a value typed any in an object in data
  void log.info({ ...BASE, data: { filter: { kind: read } } });
  // @ts-expect-error data typed any
  void log.info({ ...BASE, data: read });
  // @ts-expect-error a name in an object in data that can be null
  void log.info({ ...BASE, data: { filter: maybe ? { kind: tagName } : null } });
  // @ts-expect-error a name in an object in data that can be left out
  void log.info({ ...BASE, data: { filter: maybe ? { kind: tagName } : undefined } });
  // Counts and text written in the source are what the types take.
  void log.info({ ...BASE, data: { count, kind: count > 1 ? "many" : "one", filter: { tagCount: count } } });
  // An object in a conditional loses its literals' types without `as const`.
  void log.info({ ...BASE, data: { filter: maybe ? ({ kind: "many" } as const) : null, other: maybe ? { tagCount: count } : undefined } });
}

import { describe, expect, it, vi } from "vitest";
import { HttpStatusError, ServerUnreachableError, UnauthorizedError } from "../api/serverRequest";
import { createAppApi } from "../state/appApi";
import { REMOTE_CONNECTIONS_OFF } from "./serverReasons";

function recordingFetch(reply: () => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return reply();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function failingFetch(error: Error): typeof fetch {
  return (async () => {
    throw error;
  }) as typeof fetch;
}

describe("createAppApi", () => {
  it("builds URLs against the API base, with or without a trailing slash", () => {
    const api = createAppApi("http://localhost:51301/", { onUnauthorized: () => {} });
    expect(api.url("/api/version")).toBe("http://localhost:51301/api/version");
    expect(api.url("api/presets")).toBe("http://localhost:51301/api/presets");
  });

  it("posts JSON", async () => {
    const { calls, fetchImpl } = recordingFetch(() => new Response("{}"));
    const api = createAppApi("http://localhost:51301", { onUnauthorized: () => {}, fetch: fetchImpl });
    await api.post("/api/favorite", { itemId: "item-1", isFavorite: true });

    expect(calls[0]!.url).toBe("http://localhost:51301/api/favorite");
    expect(calls[0]!.init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId: "item-1", isFavorite: true })
    });
  });

  it("reads JSON, asks for pairing on 401, and throws on any failure", async () => {
    const onUnauthorized = vi.fn();
    let status = 200;
    const { calls, fetchImpl } = recordingFetch(() => new Response(JSON.stringify({ ok: true }), { status, headers: { "Content-Type": "application/json" } }));
    const api = createAppApi("http://localhost:51301", { onUnauthorized, fetch: fetchImpl });

    await expect(api.getJson("/api/presets")).resolves.toEqual({ ok: true });
    expect(calls[0]!.url).toBe("http://localhost:51301/api/presets");

    status = 401;
    await expect(api.getJson("/api/presets")).rejects.toThrow("Unauthorized");
    await expect(api.getJson("/api/presets")).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);

    status = 503;
    await expect(api.getJson("/api/presets")).rejects.toThrow("HTTP 503");
    await expect(api.getJson("/api/presets")).rejects.toMatchObject({ status: 503, reason: null });
    await expect(api.getJson("/api/presets")).rejects.toBeInstanceOf(HttpStatusError);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
  });

  it("carries the server's reason on a failed read, and none for the empty body an unhandled error gets", async () => {
    let reply = () =>
      new Response(JSON.stringify({ error: REMOTE_CONNECTIONS_OFF }), {
        status: 403,
        headers: { "Content-Type": "application/json" }
      });
    const { fetchImpl } = recordingFetch(() => reply());
    const api = createAppApi("http://localhost:51301", { onUnauthorized: () => {}, fetch: fetchImpl });

    await expect(api.getJson("/api/presets")).rejects.toMatchObject({ status: 403, reason: REMOTE_CONNECTIONS_OFF, message: "HTTP 403" });
    await expect(api.postJson("/api/library/query", {})).rejects.toMatchObject({ status: 403, reason: REMOTE_CONNECTIONS_OFF });

    reply = () => new Response(null, { status: 500 });
    await expect(api.getJson("/api/presets")).rejects.toMatchObject({ status: 500, reason: null });
  });

  it("posts JSON and reads the JSON answer, failing as a read does", async () => {
    const onUnauthorized = vi.fn();
    let reply = () => new Response(JSON.stringify({ tags: [] }), { headers: { "Content-Type": "application/json" } });
    const { calls, fetchImpl } = recordingFetch(() => reply());
    const api = createAppApi("http://localhost:51301", { onUnauthorized, fetch: fetchImpl });

    await expect(api.postJson("/api/tag-editor/model", { itemIds: ["item-1"] })).resolves.toEqual({ tags: [] });
    expect(calls[0]!.url).toBe("http://localhost:51301/api/tag-editor/model");
    expect(calls[0]!.init).toMatchObject({ method: "POST", body: JSON.stringify({ itemIds: ["item-1"] }) });

    reply = () => new Response("{}", { status: 401 });
    await expect(api.postJson("/api/tag-editor/model", {})).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    reply = () => new Response("{}", { status: 500 });
    await expect(api.postJson("/api/tag-editor/model", {})).rejects.toThrow("HTTP 500");

    reply = () => new Response("<html>proxy</html>", { headers: { "Content-Type": "text/html" } });
    await expect(api.postJson("/api/tag-editor/model", {})).rejects.toThrow("The server sent an unexpected response (text/html).");
    await expect(api.getJson("/api/presets")).rejects.toThrow("The server sent an unexpected response (text/html).");
  });

  it("asks for pairing on a 401 to a post or any request, naming its route, and throws an UnauthorizedError", async () => {
    const onUnauthorized = vi.fn();
    const { fetchImpl } = recordingFetch(() => new Response("{}", { status: 401 }));
    const api = createAppApi("http://localhost:51301", { onUnauthorized, fetch: fetchImpl });

    await expect(api.post("/api/favorite", {})).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(api.request(api.url("/api/random"), { method: "POST" })).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(api.getJson("/api/sources")).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized.mock.calls).toEqual([["POST /api/favorite"], ["POST /api/random"], ["GET /api/sources"]]);
  });

  it("says the server couldn't be reached, whatever the browser calls it", async () => {
    const unreachable = createAppApi("http://localhost:51301", {
      onUnauthorized: () => {},
      fetch: (async () => {
        throw new TypeError("Load failed");
      }) as typeof fetch
    });
    await expect(unreachable.post("/api/favorite", {})).rejects.toBeInstanceOf(ServerUnreachableError);
    await expect(unreachable.getJson("/api/presets")).rejects.toThrow("Couldn't reach the server.");
    await expect(unreachable.postJson("/api/tag-editor/model", {})).rejects.toThrow("Couldn't reach the server.");
  });

  it("sends a control route's request around the pairing prompt, answering its 401 as it is", async () => {
    const onUnauthorized = vi.fn();
    let reply = () => new Response(JSON.stringify({ error: "The control token is wrong." }), { status: 401, headers: { "Content-Type": "application/json" } });
    const { calls, fetchImpl } = recordingFetch(() => reply());
    const api = createAppApi("http://localhost:51301", { onUnauthorized, fetch: fetchImpl });

    const refused = await api.requestAroundPairing("/control/pair", { method: "POST", body: JSON.stringify({ token: "wrong" }) });
    expect(refused.status).toBe(401);
    expect(calls[0]).toMatchObject({ url: "http://localhost:51301/control/pair", init: { method: "POST", body: JSON.stringify({ token: "wrong" }) } });
    reply = () => new Response(null, { status: 204 });
    expect((await api.requestAroundPairing("/control/access")).status).toBe(204);
    expect(calls[1]!.url).toBe("http://localhost:51301/control/access");
    expect(onUnauthorized).not.toHaveBeenCalled();

    const unreachable = createAppApi("http://localhost:51301", { onUnauthorized, fetch: failingFetch(new TypeError("Load failed")) });
    await expect(unreachable.requestAroundPairing("/control/access")).rejects.toBeInstanceOf(ServerUnreachableError);
  });

  it("counts each POST until it is answered or fails, but not a GET or a log line", async () => {
    const held: Array<{ url: string; settle: (response: Response | Error) => void }> = [];
    const fetchImpl = ((input: RequestInfo | URL) =>
      new Promise<Response>((resolve, reject) => {
        held.push({ url: String(input), settle: (answer) => (answer instanceof Error ? reject(answer) : resolve(answer)) });
      })) as typeof fetch;
    const api = createAppApi("http://localhost:51301", { onUnauthorized: () => {}, fetch: fetchImpl });
    const answer = async (path: string, reply: Response | Error) => {
      held.find((call) => call.url.endsWith(path))!.settle(reply);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const writes = [
      api.post("/api/favorite", { itemId: "item-1", isFavorite: true }),
      api.postJson("/api/random", {}).catch(() => {}),
      api.requestAroundPairing("/control/restart", { method: "POST" })
    ];
    const reads = [api.getJson("/api/version").catch(() => {}), api.relayLog("info", "status=Ready")];
    expect(api.postsInFlight.value).toBe(3);

    await answer("/api/favorite", new Response("{}"));
    await answer("/api/random", new TypeError("Failed to fetch"));
    expect(api.postsInFlight.value).toBe(1);
    await answer("/control/restart", new Response(null, { status: 204 }));
    expect(api.postsInFlight.value).toBe(0);
    await answer("/api/version", new Response("{}"));
    await answer("/api/logs/client", new Response(null, { status: 204 }));
    await Promise.all([...writes, ...reads]);
  });

  it("relays a log line as a structured entry with its own level, and ignores a failure to send it", async () => {
    const { calls, fetchImpl } = recordingFetch(() => new Response(null, { status: 204 }));
    const api = createAppApi("http://localhost:51301", { onUnauthorized: () => {}, fetch: fetchImpl });
    const entry = { svc: "webui", comp: "legacy", op: "unmigrated" };
    for (const [index, lvl] of ["info", "warn", "error"].entries()) {
      await api.relayLog(lvl, "playback=start");
      expect(JSON.parse(String(calls[index]!.init?.body))).toEqual({ ...entry, lvl, msg: "playback=start" });
    }

    const failing = createAppApi("http://localhost:51301", {
      onUnauthorized: () => {},
      fetch: (async () => {
        throw new TypeError("Failed to fetch");
      }) as typeof fetch
    });
    await expect(failing.relayLog("info", "status=Ready")).resolves.toBeUndefined();
  });
});

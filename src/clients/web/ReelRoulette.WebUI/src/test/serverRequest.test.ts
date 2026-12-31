import { describe, expect, it, vi } from "vitest";
import {
  createServerRequester,
  HttpStatusError,
  noAnswerFailure,
  noticeRequestFailure,
  readJson,
  readWithNotice,
  refusalError,
  requestFailure,
  requestWithNotice,
  sendRequest,
  SERVER_UNREACHABLE_MESSAGE,
  ServerUnreachableError,
  UnauthorizedError,
  UnexpectedResponseError
} from "../api/serverRequest";
import { FILE_NOT_IN_LIBRARY } from "./serverReasons";

function failingWith(error: unknown): typeof fetch {
  return (async () => {
    throw error;
  }) as typeof fetch;
}

function body(text: string, contentType: string | null): Response {
  return new Response(text, contentType === null ? {} : { headers: { "Content-Type": contentType } });
}

describe("sendRequest", () => {
  it.each([
    ["Chrome", "Failed to fetch"],
    ["Safari", "Load failed"],
    ["Firefox", "NetworkError when attempting to fetch resource."]
  ])("words %s's network failure as the server being unreachable", async (_browser, message) => {
    const request = sendRequest(failingWith(new TypeError(message)), "http://server/api/version");
    await expect(request).rejects.toBeInstanceOf(ServerUnreachableError);
    await expect(request).rejects.toThrow(SERVER_UNREACHABLE_MESSAGE);
    expect(SERVER_UNREACHABLE_MESSAGE).toBe("Couldn't reach the server.");
  });

  it("passes on a cancelled request and any other failure as they are", async () => {
    const aborted = new DOMException("The operation was aborted.", "AbortError");
    await expect(sendRequest(failingWith(aborted), "http://server/api/random")).rejects.toBe(aborted);
    const other = new Error("boom");
    await expect(sendRequest(failingWith(other), "http://server/api/random")).rejects.toBe(other);
  });

  it("returns the server's answer, whatever its status", async () => {
    const answer = new Response(null, { status: 503 });
    const send = (async () => answer) as typeof fetch;
    await expect(sendRequest(send, "http://server/api/version", { method: "GET" })).resolves.toBe(answer);
  });
});

describe("createServerRequester", () => {
  it("asks for pairing on every 401, and throws an UnauthorizedError, and returns any other answer", async () => {
    let answer = new Response(null, { status: 401 });
    const asked = vi.fn();
    const request = createServerRequester((async () => answer) as typeof fetch, asked);

    await expect(request("http://server/api/favorite", { method: "POST" })).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(request("http://server/api/presets")).rejects.toThrow("Unauthorized");
    expect(asked).toHaveBeenCalledTimes(2);

    answer = new Response(null, { status: 500 });
    await expect(request("http://server/api/favorite")).resolves.toBe(answer);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("says the server couldn't be reached, as sendRequest does", async () => {
    const request = createServerRequester(failingWith(new TypeError("Load failed")), () => {});
    await expect(request("http://server/api/favorite")).rejects.toBeInstanceOf(ServerUnreachableError);
  });
});

describe("refusalError", () => {
  const answer = (body: string | null, type = "application/json") =>
    new Response(body, { status: 409, headers: type ? { "Content-Type": type } : {} });

  it("carries the status and the server's reason and code, or neither for a body without them", async () => {
    const refused = await refusalError(answer(JSON.stringify({ error: 'Another preset is named "Cats".' })));
    expect(refused).toBeInstanceOf(HttpStatusError);
    expect(refused).toMatchObject({ status: 409, reason: 'Another preset is named "Cats".', code: null, message: "HTTP 409" });
    expect(await refusalError(answer(JSON.stringify({ error: "Media can't be read", code: "play_media_unreadable" })))).toMatchObject({
      reason: "Media can't be read",
      code: "play_media_unreadable"
    });
    for (const body of ["{}", '{"error":"","code":""}', '{"error":3,"code":3}', "[]", "not json"]) {
      expect(await refusalError(answer(body)), body).toMatchObject({ reason: null, code: null });
    }
    expect((await refusalError(answer(null, ""))).reason).toBeNull();
    expect((await refusalError(answer('{"error":"Proxy"}', "text/html"))).reason).toBeNull();
  });
});

describe("requestFailure", () => {
  it("gives the server's reason, or only says what failed", () => {
    expect(requestFailure("Saving presets failed", new HttpStatusError(409, 'Another preset is named "Cats".'))).toEqual('Saving presets failed: Another preset is named "Cats".');
    expect(requestFailure("Saving presets failed", new HttpStatusError(500))).toEqual("Saving presets failed.");
  });

  it("says the server couldn't be reached, and leaves out a response's content type", () => {
    expect(requestFailure("Filter load failed", new ServerUnreachableError())).toEqual("Filter load failed: Couldn't reach the server.");
    expect(requestFailure("Filter load failed", new UnexpectedResponseError("text/html"))).toEqual("Filter load failed: The server sent an unexpected response.");
    expect(requestFailure("Filter load failed", "Boom")).toEqual("Filter load failed: Boom");
  });
});

describe("noAnswerFailure", () => {
  it("says the server didn't answer in time", () => {
    expect(noAnswerFailure("Playback failed")).toEqual("Playback failed: The server didn't answer in time.");
  });
});

describe("noticeRequestFailure", () => {
  it("shows the failure, and nothing for a 401", () => {
    const notice = vi.fn(async (_message: string) => {});
    noticeRequestFailure({ notice }, "Rating update failed", new HttpStatusError(404, "The file isn't on disk."));
    noticeRequestFailure({ notice }, "Rating update failed", new UnauthorizedError());
    expect(notice.mock.calls).toEqual([["Rating update failed: The file isn't on disk."]]);
  });
});

describe("requestWithNotice", () => {
  it("says whether the server took the change, showing why it didn't", async () => {
    const notice = vi.fn(async (_message: string) => {});
    const dialogs = { notice };
    const send = (response: Response | Error) => async () => {
      if (response instanceof Error) {
        throw response;
      }
      return response;
    };
    const refused = new Response(JSON.stringify({ error: FILE_NOT_IN_LIBRARY }), { status: 404, headers: { "Content-Type": "application/json" } });

    expect(await requestWithNotice(dialogs, "Favorite update failed", send(new Response(null, { status: 204 })))).toBe(true);
    expect(await requestWithNotice(dialogs, "Favorite update failed", send(refused))).toBe(false);
    expect(await requestWithNotice(dialogs, "Favorite update failed", send(new Response(null, { status: 500 })))).toBe(false);
    expect(await requestWithNotice(dialogs, "Favorite update failed", send(new ServerUnreachableError()))).toBe(false);
    expect(await requestWithNotice(dialogs, "Favorite update failed", send(new UnauthorizedError()))).toBe(false);
    expect(notice.mock.calls).toEqual([
      [`Favorite update failed: ${FILE_NOT_IN_LIBRARY}`],
      ["Favorite update failed."],
      ["Favorite update failed: Couldn't reach the server."]
    ]);
  });
});

describe("readWithNotice", () => {
  it("answers what the request read, or null once its failure shows, and nothing for a 401", async () => {
    const notice = vi.fn(async (_message: string) => {});
    const dialogs = { notice };
    const failing = (error: Error) => async () => {
      throw error;
    };

    await expect(readWithNotice(dialogs, "Add to favorites failed", async () => ({ count: 1200 }))).resolves.toEqual({ count: 1200 });
    await expect(readWithNotice(dialogs, "Add to favorites failed", failing(new HttpStatusError(503, "The library is busy.")))).resolves.toBeNull();
    await expect(readWithNotice(dialogs, "Add to favorites failed", failing(new UnauthorizedError()))).resolves.toBeNull();
    expect(notice.mock.calls).toEqual([["Add to favorites failed: The library is busy."]]);
  });
});

describe("readJson", () => {
  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON", "application/problem+json"])(
    "reads a %s body",
    async (contentType) => {
      await expect(readJson(body('{"ok":true}', contentType))).resolves.toEqual({ ok: true });
    }
  );

  it("names the type of a body that isn't JSON, such as a proxy's HTML page, in place of a SyntaxError", async () => {
    const html = readJson(body("<html>proxy</html>", "text/html; charset=utf-8"));
    await expect(html).rejects.toBeInstanceOf(UnexpectedResponseError);
    await expect(html).rejects.toThrow("The server sent an unexpected response (text/html).");
    await expect(readJson(body("{}", null))).rejects.toThrow("The server sent an unexpected response (text/plain).");
    await expect(readJson(new Response(null))).rejects.toThrow("The server sent an unexpected response (no content type).");
  });

  it("names the type of a JSON-labelled body that doesn't parse", async () => {
    await expect(readJson(body("<html>proxy</html>", "application/json"))).rejects.toThrow(
      "The server sent an unexpected response (application/json)."
    );
  });
});

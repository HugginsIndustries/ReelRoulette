import { describe, expect, it } from "vitest";
import { ControlSessionEnded, createControlRequests } from "../api/controlRequest";
import { HttpStatusError } from "../api/serverRequest";

function answering(response: Response) {
  return createControlRequests({ requestAroundPairing: async () => response, url: (path) => path });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("control requests", () => {
  it("reads a success's JSON, and a success with no body as nothing", async () => {
    await expect(answering(json({ id: "s1" })).post("/api/sources/s1/rename", { displayName: "Films" })).resolves.toEqual({ id: "s1" });
    await expect(answering(new Response(null, { status: 200 })).post("/api/sources/s1/remove")).resolves.toBeUndefined();
  });

  it("takes a control route's 401, and an admin route's 403 that needs the control token, as the control session ending", async () => {
    await expect(answering(json({ error: "Unauthorized" }, 401)).get("/control/status")).rejects.toBeInstanceOf(ControlSessionEnded);
    await expect(answering(json({ error: "Admin needs the control token.", code: "control_token_required" }, 403)).post("/api/sources/add", { rootPath: "/media" })).rejects.toBeInstanceOf(ControlSessionEnded);
  });

  it("refuses with the server's reason for any other 403 or failure", async () => {
    const forbidden = answering(json({ error: "Remote connections are off." }, 403)).post("/api/sources/add", { rootPath: "/media" });
    await expect(forbidden).rejects.not.toBeInstanceOf(ControlSessionEnded);
    await expect(forbidden).rejects.toMatchObject({ status: 403, reason: "Remote connections are off." });
    const refused = answering(json({ error: "A refresh is already running." }, 409)).post("/api/refresh/start");
    await expect(refused).rejects.toBeInstanceOf(HttpStatusError);
    await expect(refused).rejects.toMatchObject({ status: 409, reason: "A refresh is already running." });
  });
});

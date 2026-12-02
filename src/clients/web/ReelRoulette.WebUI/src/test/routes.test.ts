import { describe, expect, it } from "vitest";
import type { ControlRequests } from "../api/controlRequest";
import { jsonPost, requestInitOf, routePath } from "../api/routes";
import type { AppApi } from "../state/appApi";

describe("routePath", () => {
  it("is the route itself without values", () => {
    expect(routePath("/api/presets")).toBe("/api/presets");
  });

  it("fills each part of the route with its value, encoded", () => {
    expect(routePath("/api/profiles/{profileId}/state", { params: { profileId: "kids/1 2" } })).toBe("/api/profiles/kids%2F1%202/state");
  });

  it("appends the query, an array's values as repeated keys, leaving out a missing value", () => {
    expect(routePath("/api/library/stats", { query: { profileId: "kids" } })).toBe("/api/library/stats?profileId=kids");
    expect(routePath("/api/library/stats", { query: { profileId: undefined } })).toBe("/api/library/stats");
    expect(routePath("/control/log-viewer", { query: { limit: 200, lvl: ["warn", "error"], text: "a b" } })).toBe(
      "/control/log-viewer?limit=200&lvl=warn&lvl=error&text=a+b"
    );
  });
});

describe("requestInitOf", () => {
  it("keeps the request's options without the values that fill its route", () => {
    const signal = new AbortController().signal;
    expect(requestInitOf({ params: { profileId: "kids" }, query: { v: "1" }, signal, keepalive: true })).toEqual({ signal, keepalive: true });
  });
});

describe("a request to a route of a union", () => {
  it("needs the values of any of its routes with {name} parts, which the typecheck checks", () => {
    // Only the typecheck reads these calls, each of which leaves out a route's `params`.
    const unfilled = (
      api: AppApi,
      control: ControlRequests,
      route: "/api/presets/{presetId}/delete" | "/api/presets/reorder",
      read: "/api/profiles/{profileId}/state" | "/api/profiles"
    ) => {
      // @ts-expect-error The delete route needs its preset's id.
      void api.post(route, {});
      // @ts-expect-error The state route needs its profile's id.
      void api.getJson(read);
      // @ts-expect-error As for `api.post`.
      void control.post(route, {});
    };
    expect(unfilled).toBeTypeOf("function");
  });
});

describe("jsonPost", () => {
  it("posts a payload as JSON, and no body without one", () => {
    expect(jsonPost({ token: "a" })).toEqual({ method: "POST", headers: { "Content-Type": "application/json" }, body: '{"token":"a"}' });
    expect(jsonPost(undefined)).toEqual({ method: "POST" });
  });
});

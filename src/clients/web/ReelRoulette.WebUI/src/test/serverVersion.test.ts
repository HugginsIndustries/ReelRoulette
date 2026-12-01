import { describe, expect, it } from "vitest";
import { serverCapabilitiesOf, serverVersionOf } from "../state/serverVersion";

describe("serverVersionOf", () => {
  it("is the release version, trimmed, or empty without one", () => {
    expect(serverVersionOf({ assetsVersion: " 0.15.0-dev.1 " })).toBe("0.15.0-dev.1");
    expect(serverVersionOf({ assetsVersion: null })).toBe("");
    expect(serverVersionOf(null)).toBe("");
  });
});

describe("serverCapabilitiesOf", () => {
  it("is the list the server sent, as text, or none without a list", () => {
    expect(serverCapabilitiesOf({ capabilities: ["api.showInFileManager", 1] })).toEqual(["api.showInFileManager", "1"]);
    expect(serverCapabilitiesOf({})).toEqual([]);
    expect(serverCapabilitiesOf({ capabilities: "api.showInFileManager" })).toEqual([]);
    expect(serverCapabilitiesOf(null)).toEqual([]);
  });
});

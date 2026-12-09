// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import { click, FakeServer, json, mountPage, pageReady, resetPage, settle, stubLayoutSize } from "./pageHarness";

const SOURCES = [{ id: "source-1", rootPath: "/media", displayName: "Media", isEnabled: true, mediaTypes: "all", contents: "any" }];

beforeEach(() => {
  resetPage();
});

describe("resetPage", () => {
  // The Filter tab shows first either time, since the sources load again only once something has loaded them.
  it.each([
    ["Filter", ["filter"]],
    ["Tags", ["filter", "tags"]]
  ])("leaves the next test's server no request from a reload the page was still gathering, with the %s tab showing", async (_name, tabs) => {
    stubLayoutSize();
    const server = new FakeServer();
    server.on("GET", "/api/sources", () => json(SOURCES));
    server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], items: [] }));
    const page = mountPage({ server });
    await pageReady(server);
    await settle();
    await click(document.getElementById("right-panel-btn")!);
    for (const tab of tabs) {
      await click(document.getElementById(`panel-tab-${tab}`)!);
    }
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS * 2));

    page.stream().emit("presetCatalogChanged", 2, { presetId: "preset-1", clientId: "another-client" });
    page.stream().emit("tagCatalogChanged", 3, { reason: "deleteTag", categories: [], tags: [], merges: [] });
    page.stream().emit("sourceStateChanged", 4, { sourceId: "source-1", isEnabled: false });
    resetPage();

    const next = new FakeServer();
    vi.stubGlobal("fetch", next.fetch);
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS * 2));
    expect(next.calls.map((call) => `${call.method} ${call.path}`)).toEqual([]);
  });
});

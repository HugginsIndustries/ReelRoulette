import { describe, expect, it, vi } from "vitest";
import { ADMIN_LAYOUT_KEY, createAdminLayout, RESET_LAYOUT_MESSAGE } from "../admin/adminLayout";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";

const KEY = `rr_device.${ADMIN_LAYOUT_KEY}`;

function setup(saved?: unknown, confirm = true) {
  const storage = memoryStorage(saved === undefined ? {} : { [KEY]: JSON.stringify(saved) });
  const device = createDeviceStore(storage);
  const dialogs = { confirm: vi.fn(async () => confirm) };
  return { storage, device, dialogs, layout: createAdminLayout({ device, dialogs }) };
}

describe("admin layout", () => {
  it("starts as the default, with each list card's default height", () => {
    const { layout } = setup();
    expect(layout.columns.value).toBeNull();
    expect(layout.heights.value).toEqual({ backups: 31, sources: 25 });
    expect(layout.editing.value).toBe(false);
  });

  it("places Sources, TMDB, Library transfer, Resume, and Playback, in a layout saved before them, after the card before each in the default order, each list card at its default height", () => {
    const { layout } = setup({ columns: [["server", "web"], ["control", "refresh", "backups", "duplicates"]], heights: { backups: 22 } });
    expect(layout.columns.value).toEqual([["server", "web"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]]);
    expect(layout.heights.value).toEqual({ backups: 22, sources: 25 });
  });

  // A device that arranged its layout while admin had the Testing suite still has that card, "testing", in it.
  it.each([
    ["beside other cards", [["web", "server"], ["control", "testing", "refresh", "transfer"], ["backups", "sources", "duplicates"]]],
    ["alone in its column", [["web", "server"], ["testing"], ["control", "refresh", "transfer"], ["backups", "sources", "duplicates"]]]
  ])("loads a saved layout with a card admin no longer has %s, its other cards as they were arranged and sized", (_, columns) => {
    const { layout } = setup({ columns, heights: { backups: 40, sources: 12, testing: 22 } });
    expect(layout.columns.value).toEqual([["web", "server"], ["control", "refresh", "transfer"], ["backups", "resume", "playback", "sources", "tmdb", "duplicates"]]);
    expect(layout.heights.value).toEqual({ backups: 40, sources: 12 });
  });

  it("keeps the columns and heights it saves on the device, which the next page load reads", () => {
    const { storage, device, dialogs, layout } = setup();
    layout.save([["web", "server"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]], { sources: 22 });
    expect(JSON.parse(storage.values.get(KEY)!)).toEqual({ columns: [["web", "server"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]], heights: { sources: 22 } });

    const again = createAdminLayout({ device, dialogs });
    expect(again.columns.value).toEqual([["web", "server"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]]);
    expect(again.heights.value).toEqual({ backups: 31, sources: 22 });
  });

  it("reads a height that isn't a whole number of steps as the default", () => {
    expect(setup({ columns: [["server", "web", "control", "sources"]], heights: { sources: 2.5 } }).layout.heights.value).toEqual({ backups: 31, sources: 25 });
  });

  it("asks before Reset Layout, and on Reset goes back to the default", async () => {
    const { storage, dialogs, layout } = setup({ columns: [["server", "web", "control", "sources"]], heights: { sources: 30 } });
    await layout.reset();
    expect(dialogs.confirm).toHaveBeenCalledWith({ message: RESET_LAYOUT_MESSAGE, confirmLabel: "Reset", danger: true });
    expect(layout.columns.value).toBeNull();
    expect(layout.heights.value).toEqual({ backups: 31, sources: 25 });
    expect(storage.values.get(KEY)).toBe("null");
  });

  it("keeps the layout when Reset Layout is cancelled", async () => {
    const { layout } = setup({ columns: [["server", "web", "control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]] }, false);
    await layout.reset();
    expect(layout.columns.value).toEqual([["server", "web", "control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"]]);
  });
});

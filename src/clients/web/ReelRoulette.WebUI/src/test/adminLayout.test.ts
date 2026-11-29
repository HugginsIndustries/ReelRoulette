import { describe, expect, it, vi } from "vitest";
import { ADMIN_CARD_ORDER, ADMIN_LAYOUT_KEY, createAdminLayout, RESET_LAYOUT_MESSAGE } from "../admin/adminLayout";
import { createSettings } from "../settings/settings";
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
    expect(layout.heights.value).toEqual({ backups: 31, sources: 25, testing: 17 });
    expect(layout.editing.value).toBe(false);
  });

  it("has Sources in its default order before the Testing suite", () => {
    expect(ADMIN_CARD_ORDER.indexOf("sources")).toBeGreaterThan(-1);
    expect(ADMIN_CARD_ORDER.indexOf("sources")).toBeLessThan(ADMIN_CARD_ORDER.indexOf("testing"));
  });

  it("places Sources and Library transfer, in a layout saved before them, after the card before each in the default order, each list card at its default height", () => {
    const { layout } = setup({ columns: [["server", "web"], ["control", "refresh", "backups", "duplicates", "testing"]], heights: { testing: 22 } });
    expect(layout.columns.value).toEqual([["server", "web"], ["control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]]);
    expect(layout.heights.value).toEqual({ backups: 31, sources: 25, testing: 22 });
  });

  it("keeps the columns and heights it saves on the device, which the next page load reads", () => {
    const { storage, device, dialogs, layout } = setup();
    layout.save([["web", "server"], ["control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]], { sources: 25, testing: 22 });
    expect(JSON.parse(storage.values.get(KEY)!)).toEqual({ columns: [["web", "server"], ["control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]], heights: { sources: 25, testing: 22 } });

    const again = createAdminLayout({ device, dialogs });
    expect(again.columns.value).toEqual([["web", "server"], ["control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]]);
    expect(again.heights.value).toEqual({ backups: 31, sources: 25, testing: 22 });
  });

  it("reads a height that isn't a whole number of steps as the default", () => {
    expect(setup({ columns: [["server", "web", "control", "testing"]], heights: { testing: 2.5 } }).layout.heights.value).toEqual({ backups: 31, sources: 25, testing: 17 });
  });

  it("asks before Reset Layout, and on Reset goes back to the default", async () => {
    const { storage, dialogs, layout } = setup({ columns: [["server", "web", "control", "testing"]], heights: { testing: 30 } });
    await layout.reset();
    expect(dialogs.confirm).toHaveBeenCalledWith({ message: RESET_LAYOUT_MESSAGE, confirmLabel: "Reset", danger: true });
    expect(layout.columns.value).toBeNull();
    expect(layout.heights.value).toEqual({ backups: 31, sources: 25, testing: 17 });
    expect(storage.values.get(KEY)).toBe("null");
  });

  it("keeps the layout when Reset Layout is cancelled", async () => {
    const { layout } = setup({ columns: [["server", "web", "control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]] }, false);
    await layout.reset();
    expect(layout.columns.value).toEqual([["server", "web", "control", "refresh", "transfer", "backups", "sources", "duplicates", "testing"]]);
  });

  it("goes with Reset this device's settings", async () => {
    const { device, dialogs } = setup({ columns: [["web"], ["server", "control", "testing"]] });
    const settings = createSettings({ device, dialogs, reloadPage: () => {} });
    await settings.resetDevice();
    expect(createAdminLayout({ device, dialogs }).columns.value).toBeNull();
  });
});

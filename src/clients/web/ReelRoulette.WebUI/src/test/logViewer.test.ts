import { describe, expect, it } from "vitest";
import { checkedText, entryMs, logChips, logTimeText, withinWindow, type LogEntry, type LogFilters, type LogRow } from "../admin/logViewer";

describe("entryMs", () => {
  it("reads an entry's time, written with seven digits after the second, to the millisecond", () => {
    expect(entryMs("2026-12-01T10:00:00.1239999Z")).toBe(Date.UTC(2026, 11, 1, 10, 0, 0, 123));
  });
});

describe("withinWindow", () => {
  const row = (id: number, ts: string): LogRow => {
    const entry: LogEntry = { ts, lvl: "info", cat: "general", svc: "server", comp: "server", op: "Log", msg: `row ${id}`, ingestReqId: String(id) };
    return { id, entry, line: JSON.stringify(entry) };
  };
  const held = [row(3, "2026-12-01T10:00:00.0010000Z"), row(2, "2026-12-01T10:00:00.0004000Z"), row(1, "2026-12-01T09:59:59.9996000Z")];

  it("keeps the rows written at or after the window's start, as the server does, and every row without a window", () => {
    expect(withinWindow(held, "2026-12-01T10:00:00.000Z").map((kept) => kept.id)).toEqual([3, 2]);
    expect(withinWindow(held, undefined)).toBe(held);
  });
});

describe("the Log Viewer's chips", () => {
  const filters = (patch: Partial<LogFilters> = {}): LogFilters => ({
    hiddenLevels: new Set(),
    hiddenCategories: new Set(),
    hiddenSources: new Set(),
    component: "",
    text: "",
    window: "day",
    ...patch
  });

  it("says All, None, or the values checked in the order offered", () => {
    expect(checkedText(["info", "warn", "error"], new Set())).toBe("All");
    expect(checkedText(["info", "warn", "error"], new Set(["warn"]))).toBe("info, error");
    expect(checkedText(["info", "warn", "error"], new Set(["info", "warn", "error"]))).toBe("None");
  });

  it("always shows the same six chips, with Component: any and Search: any while nothing is typed", () => {
    expect(logChips(filters())).toEqual(["Levels: All", "Category: All", "Source: All", "Component: any", "Search: any", "Last 24 hours"]);
    expect(
      logChips(
        filters({
          hiddenLevels: new Set(["trace", "debug", "info"]),
          hiddenCategories: new Set(["action", "access", "connection", "general"]),
          hiddenSources: new Set(["webui"]),
          component: " legacy ",
          text: " failed ",
          window: "hour"
        })
      )
    ).toEqual(["Levels: warn, error, fatal", "Category: job, lifecycle", "Source: server", "Component: legacy", "Search: “failed”", "Last hour"]);
    expect(logChips(filters({ component: "  ", text: "   ", window: "all" })).slice(3)).toEqual(["Component: any", "Search: any", "All"]);
  });
});

describe("logTimeText", () => {
  it("shows an entry's time of day on this device's clock, with its milliseconds, and MM-DD before it for another day", () => {
    const at = (local: Date, ms: string) => `${new Date(local.getTime()).toISOString().slice(0, 20)}${ms}0000Z`;
    const now = new Date(2026, 10, 29, 12, 30).getTime();
    expect(logTimeText(at(new Date(2026, 10, 29, 9, 5, 7), "042"), now)).toBe("09:05:07.042");
    expect(logTimeText(at(new Date(2026, 10, 28, 23, 59, 59), "999"), now)).toBe("11-28 23:59:59.999");
    expect(logTimeText(at(new Date(2025, 10, 29, 9, 5, 7), "000"), now)).toBe("11-29 09:05:07.000");
  });
});

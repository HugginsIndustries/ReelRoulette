import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkedText, linesAfter, logChips, logTimeText, parseLogLine, withinWindow, type LogEntry, type LogFilters, type LogLineParts } from "../admin/logViewer";

// The server's ServerLogService.ParseLine reads the same fixture.
const fixture: Array<{ line: string; parts: LogLineParts | null }> = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/log-lines.json", import.meta.url), "utf8")
);

describe("parseLogLine", () => {
  it("splits each line of the shared fixture as the server does", () => {
    expect(fixture.length).toBeGreaterThan(0);
    for (const { line, parts } of fixture) {
      expect(parseLogLine(line), line).toEqual(parts);
    }
  });
});

describe("linesAfter", () => {
  it("returns the lines after the newest line held, or null when a poll doesn't reach it", () => {
    expect(linesAfter("b", ["a", "b", "c", "d"])).toEqual(["c", "d"]);
    expect(linesAfter("d", ["a", "b", "c", "d"])).toEqual([]);
    // More new lines than the poll asked for, a restart that started the log again, or a window that moved past it.
    expect(linesAfter("x", ["a", "b"])).toBeNull();
  });

  it("asks for every line again when lines come while none were held, and for nothing while none come", () => {
    expect(linesAfter(null, [])).toEqual([]);
    expect(linesAfter(null, ["a"])).toBeNull();
  });
});

describe("withinWindow", () => {
  const entry = (id: number, line: string): LogEntry => ({ id, line, parts: parseLogLine(line) });
  const held = [
    entry(3, "[2026-11-29 10:00:00.001] [server] [info] newest"),
    entry(2, "[2026-11-29 10:00:00.000] [server] [info] at the start"),
    entry(1, "[2026-11-29 09:59:59.999] [server] [info] before the start")
  ];

  it("keeps the lines written at or after the window's start, and every line without a window", () => {
    expect(withinWindow(held, "2026-11-29 10:00:00.000").map((kept) => kept.id)).toEqual([3, 2]);
    expect(withinWindow(held, null)).toBe(held);
  });
});

describe("the Log Viewer's chips", () => {
  const filters = (patch: Partial<LogFilters> = {}): LogFilters => ({ hiddenLevels: new Set(), hiddenSources: new Set(), text: "", window: "day", ...patch });

  it("says All, None, or the values checked in the order offered", () => {
    expect(checkedText(["info", "warn", "error"], new Set())).toBe("All");
    expect(checkedText(["info", "warn", "error"], new Set(["warn"]))).toBe("info, error");
    expect(checkedText(["info", "warn", "error"], new Set(["info", "warn", "error"]))).toBe("None");
  });

  it("always shows the same four chips, with Message: any while no text is entered", () => {
    expect(logChips(filters(), ["info", "warn", "error"], ["server", "webui"])).toEqual(["Levels: All", "Source: All", "Message: any", "Last 24 hours"]);
    expect(logChips(filters({ hiddenLevels: new Set(["info"]), hiddenSources: new Set(["webui"]), text: " failed ", window: "hour" }), ["info", "warn", "error"], ["server", "webui"])).toEqual([
      "Levels: warn, error",
      "Source: server",
      "Message: “failed”",
      "Last hour"
    ]);
    expect(logChips(filters({ text: "   ", window: "all" }), ["info"], ["server"])[2]).toBe("Message: any");
  });
});

describe("logTimeText", () => {
  it("shows a line's time of day with its milliseconds, with MM-DD before it for another day", () => {
    const now = new Date(2026, 10, 29, 12, 30).getTime();
    expect(logTimeText("2026-11-29 09:05:07.042", now)).toBe("09:05:07.042");
    expect(logTimeText("2026-11-28 23:59:59.999", now)).toBe("11-28 23:59:59.999");
    expect(logTimeText("2025-11-29 09:05:07.000", now)).toBe("11-29 09:05:07.000");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inEndWindow } from "../playback/endWindow";

// Core's ResumePositionTests read the same fixture, so a play counts where the server counts a saved place as finished.
const cases: { name: string; positionSeconds: number; durationSeconds: number; endWindowPercent: number; inEndWindow: boolean }[] = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/resume-end-window.json", import.meta.url), "utf8")
);

describe("inEndWindow", () => {
  it.each(cases)("$name", (testCase) => {
    expect(inEndWindow(testCase.positionSeconds, testCase.durationSeconds, testCase.endWindowPercent)).toBe(testCase.inEndWindow);
  });

  it("finds no end window in a video whose length the browser can't know", () => {
    expect(inEndWindow(100, Number.POSITIVE_INFINITY, 10)).toBe(false);
    expect(inEndWindow(100, Number.NaN, 10)).toBe(false);
  });
});

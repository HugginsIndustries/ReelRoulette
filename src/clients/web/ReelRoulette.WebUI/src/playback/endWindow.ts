/**
 * Whether a video at `positionSeconds` is in its end window, the last `endWindowPercent` of its length: its play counts
 * once it gets there, the same point where the server counts a saved place as finished, so one setting decides both. It
 * checks as the server's `ResumePositionService.InEndWindow` does, and both are locked to
 * `shared/fixtures/resume-end-window.json`. A video whose length the browser can't know has no end window.
 */
export function inEndWindow(positionSeconds: number, durationSeconds: number, endWindowPercent: number): boolean {
  return Number.isFinite(durationSeconds) && durationSeconds > 0 && positionSeconds >= durationSeconds * (1 - endWindowPercent / 100);
}

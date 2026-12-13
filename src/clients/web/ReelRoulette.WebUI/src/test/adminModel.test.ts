import { describe, expect, it } from "vitest";
import {
  clientRows,
  controlTokenProblem,
  CONVERSION_TEXT,
  eventLine,
  hostnameProblem,
  libraryLine,
  MODE_TEXT,
  NO_CLIENT_TEXT,
  osFromUserAgent,
  playbackCounts,
  playbackSessionRows,
  portProblem,
  REASON_TEXT,
  refreshLine,
  removeItemsMessage,
  removeSourceMessage,
  rowsText,
  runningForText,
  sharedTokenProblem,
  sourceNameProblem,
  sourceStatsLine,
  updateView,
  wholeNumberProblem
} from "../admin/adminModel";
import { EMPTY_FIELD } from "../validation/fieldValidation";
import { refreshStatus } from "./refreshStatus";

const installed = (phase: string, targetVersion: string | null = "0.15.1") =>
  ({ phase, runningVersion: "0.15.0", targetVersion, message: "", velopackInstalled: true }) as never;

describe("admin update wording", () => {
  it("says where the update is, with each button disabled for its reason while it can't be used", () => {
    expect(updateView(installed("upToDate", null), false)).toMatchObject({
      line: "Up to date.",
      reasons: { check: null, download: "There's no update to download.", apply: "Download an update first." }
    });
    expect(updateView(installed("updateAvailable"), false)).toMatchObject({
      line: "0.15.1 is available.",
      reasons: { check: null, download: null, apply: "Download an update first." }
    });
    expect(updateView(installed("updateReady"), false)).toMatchObject({
      line: "0.15.1 is ready to apply.",
      reasons: { check: null, download: "The update is already downloaded.", apply: null }
    });
    expect(updateView(installed("restarting"), false)).toMatchObject({
      line: "Restarting on 0.15.1…",
      reasons: { check: "The server is restarting.", download: "The server is restarting.", apply: "The server is restarting." }
    });
    expect(updateView(installed("idle", null), false).line).toBe("Check for updates to see whether one is available.");
    expect(updateView(installed("noReleases", null), false).line).toBe("No releases on this channel.");
    expect(updateView(installed("checkFailed", null), false).line).toBe("The last update check failed.");
  });

  it("disables the buttons with Wait for the download to finish while this page's download is under way, or the server's", () => {
    const waiting = { check: "Wait for the download to finish.", download: "Wait for the download to finish.", apply: "Wait for the download to finish." };
    expect(updateView(installed("updateAvailable"), true)).toMatchObject({ line: "Downloading 0.15.1…", reasons: waiting });
    expect(updateView(installed("downloading"), false)).toMatchObject({ line: "Downloading 0.15.1…", reasons: waiting });
  });

  it("says a server that wasn't installed can't update, with every button disabled", () => {
    const view = updateView({ phase: "notInstalled", runningVersion: "0.15.0-dev.1", targetVersion: null, message: "", velopackInstalled: false }, false);
    expect(view.line).toBe("Updates apply only to an installed server, not a dev run.");
    expect(Object.values(view.reasons)).toEqual(Array(3).fill("Updates apply only to an installed server."));
  });
});

describe("admin server facts", () => {
  it("says how long the server has been running in its two largest units", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const ago = (minutes: number) => now - minutes * 60_000;
    expect(runningForText(ago(0.5), now)).toBe("Less than a minute");
    expect(runningForText(ago(1), now)).toBe("1 minute");
    expect(runningForText(ago(12), now)).toBe("12 minutes");
    expect(runningForText(ago(60), now)).toBe("1 hour");
    expect(runningForText(ago(4 * 60 + 12), now)).toBe("4 hours, 12 minutes");
    expect(runningForText(ago(24 * 60), now)).toBe("1 day");
    expect(runningForText(ago(3 * 24 * 60 + 4 * 60 + 30), now)).toBe("3 days, 4 hours");
  });

  it("counts the library's items in its enabled sources, or says why there is none", () => {
    const source = (isEnabled: boolean) => ({ sourceId: "s", isEnabled }) as never;
    const stats = { global: { totalMedia: 49055 }, sources: [source(true), source(true), source(false), source(true)] } as never;
    expect(libraryLine("ready", stats)).toBe(`${(49055).toLocaleString()} items in 3 sources`);
    expect(libraryLine("ready", { global: { totalMedia: 1 }, sources: [source(true)] } as never)).toBe("1 item in 1 source");
    expect(libraryLine("newer", null)).toBe("None (newer catalog version)");
    expect(libraryLine("damaged", null)).toBe("None (catalog damaged)");
    expect(libraryLine("missing", null)).toBe("None (catalog missing)");
    expect(libraryLine("unreadable", null)).toBe("None (catalog unreadable)");
  });
});

describe("admin connected clients and API events", () => {
  it("reads the operating system a user agent names", () => {
    expect(osFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0")).toBe("Windows");
    expect(osFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)")).toBe("iOS");
    expect(osFromUserAgent("Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)")).toBe("iPadOS");
    expect(osFromUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 8)")).toBe("Android");
    expect(osFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macOS");
    expect(osFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
    expect(osFromUserAgent("curl/8.0")).toBeNull();
    expect(osFromUserAgent(null)).toBeNull();
  });

  it("shows each client's id with its operating system, its type, address, and connection time, with seconds when asked, and no session id", () => {
    const now = new Date(2026, 10, 28, 15, 0).getTime();
    const clients = [
      { connectionId: "c1", clientId: "web-3f9c2e81", sessionId: "secret-session", clientType: "web", userAgent: "Mozilla/5.0 (Windows NT 10.0)", remoteAddress: "192.168.1.20", connectedUtc: new Date(2026, 10, 28, 9, 5, 7).toISOString() },
      { connectionId: "c2", clientId: null, sessionId: null, clientType: "mobile-web", userAgent: "curl/8.0", remoteAddress: "192.168.1.31", connectedUtc: new Date(2026, 10, 27, 22, 41, 30).toISOString() }
    ] as never;
    expect(clientRows(clients, now, true).map((row) => row.detail)).toEqual(["web · 192.168.1.20 · connected 09:05:07", "mobile-web · 192.168.1.31 · connected 11-27 22:41:30"]);
    const rows = clientRows(clients, now, false);
    expect(rows).toEqual([
      { key: "c1", name: "web-3f9c2e81 · Windows", detail: "web · 192.168.1.20 · connected 09:05" },
      { key: "c2", name: "c2 · OS not reported", detail: "mobile-web · 192.168.1.31 · connected 11-27 22:41" }
    ]);
    expect(JSON.stringify(rows)).not.toContain("secret-session");
    expect(rowsText(rows)).toBe("web-3f9c2e81 · Windows — web · 192.168.1.20 · connected 09:05\nc2 · OS not reported — mobile-web · 192.168.1.31 · connected 11-27 22:41");
  });

  it("names each playback session's item as the Library does, with its mode and why, its conversion, its device, and its last use, and no session id", () => {
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    const used = new Date(2026, 11, 11, 14, 58, 9).toISOString();
    const session = { itemId: "i", fileName: "Holiday.mp4", title: null, clientId: "web-a71d09c4", sessionId: "secret-page", lastUsedUtc: used, encodesVideo: true };
    const clients = [
      { connectionId: "c1", clientId: "web-a71d09c4", sessionId: "secret-page", clientType: "mobile-web", userAgent: "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)", connectedUtc: used }
    ] as never;
    const sessions = [
      { ...session, title: "Holiday at the Lake", mode: "transcode", reason: "videoCodecNotPlayable", conversion: "running" },
      { ...session, sessionId: "secret-other-page", mode: "remux", reason: "containerNotPlayable", conversion: "waiting" },
      { ...session, clientId: null, sessionId: null, mode: "transcode", reason: "playbackFailed", conversion: "none" },
      { ...session, mode: "transcode", reason: "noProbeResult", conversion: "finished" },
      { ...session, mode: "transcode", reason: "audioCodecNotPlayable", conversion: "failed" },
      { ...session, mode: "direct", reason: "directPlayable", conversion: "none", encodesVideo: false },
      { ...session, fileName: "Beach.jpg", mode: "direct", reason: "photo", conversion: "none", encodesVideo: false }
    ] as never;
    const page = "web-a71d09c4 · iPadOS";
    const usedAt = "used 14:58:09";

    const rows = playbackSessionRows(sessions, clients, now, true);

    expect(rows.map((row) => [row.name, row.detail])).toEqual([
      ["Holiday at the Lake", `${MODE_TEXT.transcode} (${REASON_TEXT.videoCodecNotPlayable}) · ${CONVERSION_TEXT.running} · ${page} · ${usedAt}`],
      ["Holiday", `${MODE_TEXT.remux} (${REASON_TEXT.containerNotPlayable}) · ${CONVERSION_TEXT.waiting} · web-a71d09c4 · ${usedAt}`],
      ["Holiday", `${MODE_TEXT.transcode} (${REASON_TEXT.playbackFailed}) · ${CONVERSION_TEXT.none} · ${NO_CLIENT_TEXT} · ${usedAt}`],
      ["Holiday", `${MODE_TEXT.transcode} (${REASON_TEXT.noProbeResult}) · ${CONVERSION_TEXT.finished} · ${page} · ${usedAt}`],
      ["Holiday", `${MODE_TEXT.transcode} (${REASON_TEXT.audioCodecNotPlayable}) · ${CONVERSION_TEXT.failed} · ${page} · ${usedAt}`],
      ["Holiday", `${MODE_TEXT.direct} · ${page} · ${usedAt}`],
      ["Beach", `${MODE_TEXT.direct} (${REASON_TEXT.photo}) · ${page} · ${usedAt}`]
    ]);
    expect(REASON_TEXT.directPlayable).toBeNull();
    expect(playbackSessionRows(sessions, clients, now, false)[0]!.detail).toMatch(/ · used 14:58$/);
    expect(JSON.stringify(rows)).not.toContain("secret");
  });

  it("counts the encodes running of the limit, those waiting, and the sessions, each 0 before the first read", () => {
    const diagnostics = { maxConcurrentVideoEncodes: 2, videoEncodesRunning: 2, videoEncodesWaiting: 1, sessions: [{}, {}, {}] } as never;
    expect(playbackCounts(diagnostics).map(([, count]) => count)).toEqual(["2 of 2", "1", "3"]);
    expect(playbackCounts(null).map(([, count]) => count)).toEqual(["0", "0", "0"]);
  });

  it("words an API event with its time, then its stream event, or its method, path, and response status", () => {
    const at = new Date(2026, 10, 28, 10, 20, 3).toISOString();
    expect(eventLine({ timestampUtc: at, direction: "incoming", method: "GET", path: "/api/library/stats" })).toBe("10:20:03 GET /api/library/stats");
    expect(eventLine({ timestampUtc: at, direction: "outgoing", method: "POST", path: "/api/random", statusCode: 200 })).toBe("10:20:03 POST /api/random 200");
    expect(eventLine({ timestampUtc: at, direction: "outgoing", method: "SSE", path: "/api/events", eventType: "itemStateChanged" })).toBe("10:20:03 itemStateChanged");
  });
});

describe("admin settings fields", () => {
  it("accepts a port from 1024 to 65535", () => {
    expect(portProblem("45123")).toBeNull();
    expect(portProblem(" 1024 ")).toBeNull();
    expect(portProblem("65535")).toBeNull();
    for (const value of ["80", "1023", "65536", "4512a", "45.1", "-1"]) {
      expect([value, portProblem(value)]).toEqual([value, { message: "Use a whole number from 1024 to 65535." }]);
    }
    expect(portProblem("  ")).toBe(EMPTY_FIELD);
  });

  it("names a setting's unit in its range message", () => {
    expect(wholeNumberProblem("4", 5, 1440, "minutes")).toEqual({ message: "Use a whole number from 5 to 1440 minutes." });
    expect(wholeNumberProblem("17", 1, 16)).toEqual({ message: "Use a whole number from 1 to 16." });
    expect(wholeNumberProblem("0", 0, 365, "days")).toBeNull();
  });

  it("accepts a LAN hostname of letters, digits, and hyphens that neither starts nor ends with a hyphen", () => {
    for (const value of ["reel", "Reel-Server", "a", "x".repeat(63)]) expect(hostnameProblem(value)).toBeNull();
    for (const value of ["my reel", "-reel", "reel-", "reel.local", "x".repeat(64)]) {
      expect([value, hostnameProblem(value)]).toEqual([value, { message: "Use letters, digits, and hyphens, without spaces." }]);
    }
    expect(hostnameProblem("")).toBe(EMPTY_FIELD);
  });

  it("needs a shared token only while authentication is on, and always a control token", () => {
    expect(sharedTokenProblem("", false)).toBeNull();
    expect(sharedTokenProblem(" ", true)).toBe(EMPTY_FIELD);
    expect(sharedTokenProblem("b7e1", true)).toBeNull();
    expect(controlTokenProblem("  ")).toBe(EMPTY_FIELD);
    expect(controlTokenProblem("x")).toBeNull();
  });
});

describe("admin sources", () => {
  const source = (overrides: Record<string, unknown>) =>
    ({
      sourceId: "s1",
      rootPath: "/media/videos",
      displayName: "Videos",
      isEnabled: true,
      mediaTypes: "all",
      contents: "any",
      totalVideos: 0,
      totalPhotos: 0,
      totalMedia: 0,
      videosWithAudio: 0,
      videosWithoutAudio: 0,
      totalDurationSeconds: 0,
      averageDurationSeconds: null,
      ...overrides
    }) as never;

  it("words a source's statistics, its numbers grouped as the device writes them and its duration in whole hours", () => {
    const videos = source({ totalMedia: 17423, totalVideos: 17423, totalPhotos: 0, videosWithAudio: 16890, videosWithoutAudio: 533, totalDurationSeconds: 2140.4 * 3600 });
    expect(sourceStatsLine(videos)).toBe(
      `${(17423).toLocaleString()} media: ${(17423).toLocaleString()} videos, 0 photos · ${(2140).toLocaleString()} h · ${(16890).toLocaleString()} with audio, 533 without`
    );
    // Half an hour and more rounds up; one video or photo is counted in the singular.
    expect(sourceStatsLine(source({ totalMedia: 2, totalVideos: 1, totalPhotos: 1, videosWithAudio: 1, totalDurationSeconds: 1800 }))).toBe("2 media: 1 video, 1 photo · 1 h · 1 with audio, 0 without");
    // A source that takes only one type says so.
    expect(sourceStatsLine(source({ mediaTypes: "videos" }))).toContain("Videos only");
    expect(sourceStatsLine(source({ mediaTypes: "photos" }))).toContain("Photos only");
    // A source of movies says so, after its one media type.
    expect(sourceStatsLine(source({ contents: "movies" }))).toMatch(/ · Movies$/);
    expect(sourceStatsLine(source({ mediaTypes: "videos", contents: "movies" }))).toMatch(/ · Videos only · Movies$/);
    expect(sourceStatsLine(source({}))).not.toContain("Movies");
  });

  it("asks before a source stops taking a type it has items of, with how many, and not otherwise", () => {
    const lost = "Their tags, favorites, ratings, and play history will be lost. Their files stay on disk.";
    const both = source({ totalVideos: 1, totalPhotos: 2300 });
    expect(removeItemsMessage(both, "videos")).toBe(`Remove ${(2300).toLocaleString()} photos from the library? ${lost}`);
    expect(removeItemsMessage(source({ totalVideos: 2 }), "photos")).toBe(`Remove 2 videos from the library? ${lost}`);
    expect(removeItemsMessage(both, "photos")).toBe(
      "Remove 1 video from the library? Its tags, favorites, rating, and play history will be lost. Its file stays on disk."
    );
    expect(removeItemsMessage(source({ totalVideos: 2 }), "videos")).toBeNull();
    expect(removeItemsMessage(source({ mediaTypes: "videos", totalVideos: 2 }), "all")).toBeNull();
    // It already doesn't take photos: the ones left go at the next refresh, whatever this save changes.
    expect(removeItemsMessage(source({ mediaTypes: "videos", totalPhotos: 5 }), "videos")).toBeNull();
  });

  it("flags an Edit Source name another source has, ignoring case, and leaves an empty name unflagged", () => {
    const sources = [source({}), source({ sourceId: "s2", rootPath: "/media/phone", displayName: "Phone backup" })];
    expect(sourceNameProblem(" phone BACKUP ", "s1", sources)).toEqual({ message: "Use a name no other source has." });
    expect(sourceNameProblem("VIDEOS", "s1", sources)).toBeNull();
    expect(sourceNameProblem("Films", "s1", sources)).toBeNull();
    expect(sourceNameProblem("  ", "s1", sources)).toBe(EMPTY_FIELD);
  });

  it("asks before removing a source, saying its files stay on disk", () => {
    expect(removeSourceMessage("Videos")).toBe('Remove the source "Videos"? Its items leave the library; its files stay on disk.');
  });
});

describe("admin Library refresh line", () => {
  it("says no refresh has run for a run that ended without finishing or failing, as one cancelled when a source changed", () => {
    const cancelled = refreshStatus({ runId: "run-1", startedUtc: "2026-11-28T12:00:00Z" });
    expect(refreshLine(null, cancelled, Date.now(), false)).toBe("No refresh since the server started.");
    expect(refreshLine(null, null, Date.now(), false)).toBe("No refresh since the server started.");
  });

  it("shows a running refresh's stage and percent alone before its stage has counted any work", () => {
    expect(refreshLine({ stage: "Starting", percent: 0, line: null }, null, Date.now(), false)).toBe("Starting (0%)");
  });
});

import { describe, expect, it } from "vitest";
import { adjustmentText, fileRows, loudnessText, MIXED, summaryRows, tagGroupsOf, timeAgo, truePeakText, type ItemSummary } from "../info/infoModel";
import { projectionItemOf, type LibraryProjectionItem } from "../library/libraryProjectionModel";
import { formatPlaybackTime } from "../playback/nowPlaying";
import { hiddenInProfile } from "../profiles/profileVisibility";
import { ratingText } from "../rating/rating";
import { exactTimeText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import { testItemResponse } from "./contractFixtures";
import { KIDS_PROFILE } from "./profileFixtures";

const NOW = Date.parse("2026-10-13T20:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function item(fields: Partial<components["schemas"]["LibraryProjectionItem"]>): LibraryProjectionItem {
  return projectionItemOf(testItemResponse({ fileName: "clip.mp4", ...fields }));
}

const rowsOf = (from: LibraryProjectionItem, exactTimes = false) =>
  Object.fromEntries(fileRows(from, from.lastPlayedUtcMs, NOW, "Off", exactTimes).map((row) => [row.label, row.value]));

/** Noon on 22 October 2026 on this device, which the calendar wording counts from. */
const LOCAL_NOW = new Date(2026, 9, 22, 12, 0, 0).getTime();

describe("info model", () => {
  it.each([
    ["30 seconds before", "Just now", LOCAL_NOW - 30_000],
    ["a time after now", "Just now", LOCAL_NOW + 5 * MINUTE],
    ["a minute before", "1 minute ago", LOCAL_NOW - MINUTE],
    ["2 minutes before", "2 minutes ago", LOCAL_NOW - 2 * MINUTE],
    ["59 minutes before", "59 minutes ago", LOCAL_NOW - 59 * MINUTE],
    ["an hour before", "1 hour ago", LOCAL_NOW - HOUR],
    ["a second short of a day before", "23 hours ago", LOCAL_NOW - DAY + 1_000],
    ["a day before", "1 day ago", LOCAL_NOW - DAY],
    ["23 September at midnight, a day short of a month", "29 days ago", new Date(2026, 8, 23, 0, 0, 0).getTime()],
    ["22 September at 13:00, on the month's own day", "1 month ago", new Date(2026, 8, 22, 13, 0, 0).getTime()],
    ["3 months before", "3 months ago", new Date(2026, 6, 10, 9, 0, 0).getTime()],
    ["23 October last year, a day short of a year", "11 months ago", new Date(2025, 9, 23, 12, 0, 0).getTime()],
    ["22 October last year", "1 year ago", new Date(2025, 9, 22, 12, 0, 0).getTime()],
    ["5 years before", "5 years ago", new Date(2021, 2, 1, 8, 0, 0).getTime()]
  ])("says %s as %s", (_, text, at) => {
    expect(timeAgo(at, LOCAL_NOW)).toBe(text);
  });

  it.each([
    ["a measured video", { hasAudio: true, integratedLoudness: -23.44, peakDb: -1.25 }, "-23.4 LUFS", "-1.3 dBTP"],
    ["a track without a peak yet", { hasAudio: true, integratedLoudness: -30 }, "-30.0 LUFS", "Not measured"],
    ["a track with audio and no loudness", { hasAudio: true }, "Unknown", "Not measured"],
    ["a video without audio", { hasAudio: false }, "N/A", "N/A"],
    ["a video not scanned yet", {}, "Unknown", "Not measured"]
  ])("shows %s's loudness and true peak", (_, fields, loudness, peak) => {
    const scanned = item(fields);
    expect([loudnessText(scanned), truePeakText(scanned)]).toEqual([loudness, peak]);
  });

  it.each([
    ["a cut", { kind: "applied", db: -4.5, limitedByPeak: false }, true, "-4.5 dB"],
    ["a boost", { kind: "applied", db: 6, limitedByPeak: false }, true, "+6.0 dB"],
    ["a boost the headroom held back", { kind: "applied", db: 3.24, limitedByPeak: true }, true, "+3.2 dB (limited by peak)"],
    ["no boost, as the peak leaves no headroom", { kind: "applied", db: 0, limitedByPeak: true }, true, "+0.0 dB (limited by peak)"],
    ["normalization off", { kind: "off" }, true, "Off"],
    ["Enhanced audio off", { kind: "applied", db: -4.5, limitedByPeak: false }, false, "Off"],
    ["a file without loudness data", { kind: "none" }, true, "N/A"],
    ["a file without loudness data, with Enhanced audio off", { kind: "none" }, false, "N/A"]
  ] as const)("shows the adjustment for %s", (_, adjustment, enhanced, text) => {
    expect(adjustmentText(adjustment, enhanced)).toBe(text);
  });

  it("lists a video's plays, last played, added, created, flags, duration, and audio", () => {
    const video = item({
      playCount: 3,
      isFavorite: true,
      durationSeconds: 3725,
      hasAudio: true,
      integratedLoudness: -20,
      peakDb: -0.5,
      dateAddedUtc: new Date(NOW - 5 * DAY).toISOString(),
      dateCreatedUtc: new Date(NOW - 3 * HOUR).toISOString()
    });

    expect(fileRows(video, NOW - 2 * DAY, NOW, "+2.0 dB", false)).toEqual([
      { label: "Plays", value: "3" },
      { label: "Last played", value: "2 days ago" },
      { label: "Added", value: "5 days ago" },
      { label: "Created", value: "3 hours ago" },
      { label: "Favorite", value: "Yes" },
      { label: "Blacklisted", value: "No" },
      { label: "Duration", value: "1:02:05" },
      { label: "Has audio", value: "Yes" },
      { label: "Loudness", value: "-20.0 LUFS" },
      { label: "Adjustment", value: "+2.0 dB" },
      { label: "True peak", value: "-0.5 dBTP" }
    ]);
  });

  it("leaves a photo's duration and audio out, and says Unknown for a video without a duration", () => {
    expect(Object.keys(rowsOf(item({ mediaType: 1 })))).toEqual(["Plays", "Last played", "Added", "Created", "Favorite", "Blacklisted"]);
    expect(rowsOf(item({})).Duration).toBe("Unknown");
    expect(rowsOf(item({}))["Has audio"]).toBe("Unknown");
  });

  it("shows a photo's added and created, and says Never and Unknown for a file without the times", () => {
    const photo = item({ mediaType: 1, dateAddedUtc: new Date(NOW - 40 * MINUTE).toISOString(), dateCreatedUtc: new Date(NOW - DAY).toISOString() });
    expect([rowsOf(photo).Added, rowsOf(photo).Created]).toEqual(["40 minutes ago", "1 day ago"]);

    const unknown = rowsOf(item({}));
    expect([unknown["Last played"], unknown.Added, unknown.Created]).toEqual(["Never", "Unknown", "Unknown"]);
    const unknownExact = rowsOf(item({}), true);
    expect([unknownExact["Last played"], unknownExact.Added, unknownExact.Created]).toEqual(["Never", "Unknown", "Unknown"]);
  });

  it("shows all three times exactly with exact times on", () => {
    const [played, added, created] = [new Date(2026, 9, 12, 7, 8, 9), new Date(2024, 0, 2, 23, 59, 58), new Date(2019, 5, 30, 0, 0, 1)];
    const video = item({ lastPlayedUtc: played.toISOString(), dateAddedUtc: added.toISOString(), dateCreatedUtc: created.toISOString() });

    const exact = rowsOf(video, true);
    expect([exact["Last played"], exact.Added, exact.Created]).toEqual(["2026-10-12 07:08:09", "2024-01-02 23:59:58", "2019-06-30 00:00:01"]);
  });

  it("names the file's tags from the catalog by id, under their categories in their saved order, each by name, with Uncategorized last", () => {
    const catalog = {
      categories: [
        { id: "people", name: "People", sortOrder: 2 },
        { id: "places", name: "Places", sortOrder: 0 },
        { id: "mood", name: "Mood", sortOrder: 1 },
        // The server may give Uncategorized any sort order; it still comes last.
        { id: "uncategorized", name: "Uncategorized", sortOrder: -1 }
      ],
      tags: [
        { id: "t-bob", name: "Bob", categoryId: "people" },
        { id: "t-alice", name: "alice", categoryId: "people" },
        { id: "t-beach", name: "Beach", categoryId: "places" },
        { id: "t-calm", name: "Calm", categoryId: "mood" },
        { id: "t-loose", name: "Loose", categoryId: "" },
        { id: "t-stray", name: "Stray", categoryId: "gone-category" }
      ]
    };
    const groups = (shown: ReturnType<typeof tagGroupsOf>) => shown.map((group) => [group.category.name, group.items.map((tag) => tag.name)]);

    // An id the catalog lacks, as a tag another device deleted, has no name to show, and a tag of a category the catalog
    // lacks shows under Uncategorized.
    expect(groups(tagGroupsOf(["t-loose", "t-bob", "t-calm", "t-gone", "t-stray", "t-alice", "t-beach"], catalog, null))).toEqual([
      ["Places", ["Beach"]],
      ["Mood", ["Calm"]],
      ["People", ["alice", "Bob"]],
      ["Uncategorized", ["Loose", "Stray"]]
    ]);
    expect(tagGroupsOf(["t-loose", "t-bob"], null, null)).toEqual([]);

    // A profile's hidden tags are left out, those of a category it hides too, and so is a category left without tags.
    const hidden = hiddenInProfile({ ...KIDS_PROFILE, hiddenTagIds: ["t-beach"], hiddenCategoryIds: ["people"] }, catalog.tags);
    expect(groups(tagGroupsOf(["t-loose", "t-bob", "t-calm", "t-alice", "t-beach"], catalog, hidden))).toEqual([
      ["Mood", ["Calm"]],
      ["Uncategorized", ["Loose"]]
    ]);
  });
});

describe("several files together", () => {
  const NONE = { mixed: false, value: null };
  const MIXED_VALUE = { mixed: true, value: null };
  const ADDED = "2026-03-01T00:00:00Z";

  function summary(details: Partial<ItemSummary["details"]> = {}, counts: Partial<ItemSummary> = {}): ItemSummary {
    return {
      count: 3,
      favoriteCount: 0,
      blacklistedCount: 3,
      playedCount: 0,
      inMovieSourceCount: 0,
      resumeCount: 0,
      ...counts,
      details: {
        playCount: 1234,
        lastPlayedUtc: null,
        videoCount: 0,
        durationSeconds: 0,
        dateAddedUtc: { mixed: false, value: ADDED },
        dateCreatedUtc: MIXED_VALUE,
        rating: NONE,
        hasAudio: NONE,
        releaseDate: { mixed: false, value: "1977-05-25" },
        title: MIXED_VALUE,
        tagIds: [],
        ...details
      }
    };
  }

  const rows = (value: ItemSummary, exact = true) => Object.fromEntries(summaryRows(value, Date.parse("2026-12-07T00:00:00Z"), exact).map((row) => [row.label, row.value]));

  it("shows each field's shared value or Mixed, leaving out the metadata none has, and adds up the plays", () => {
    const shown = rows(summary());
    expect(shown).toMatchObject({ Title: MIXED, "Release date": "1977-05-25", Created: MIXED, Plays: (1234).toLocaleString(), Rating: ratingText(null) });
    expect(Object.keys(rows(summary({ title: NONE })))).not.toContain("Title");
    expect(shown.Added).toBe(exactTimeText(Date.parse(ADDED)));
  });

  it("says Favorite and Blacklisted are shared only when every file agrees", () => {
    const shown = rows(summary({}, { favoriteCount: 1, blacklistedCount: 3 }));
    expect(shown.Favorite).toBe(MIXED);
    // Every file blacklisted, and no file a favorite, are each shared, and say different things.
    const none = rows(summary({}, { favoriteCount: 0 })).Favorite;
    expect([shown.Blacklisted === MIXED, none === MIXED, shown.Blacklisted === none]).toEqual([false, false, false]);
  });

  it("shows the rating they share in words, or Mixed", () => {
    expect(rows(summary({ rating: { mixed: false, value: 3.5 } })).Rating).toBe(ratingText(3.5));
    expect(rows(summary({ rating: MIXED_VALUE })).Rating).toBe(MIXED);
  });

  it("shows the latest play, and the videos' duration added up and audio only with videos among them", () => {
    const withVideos = summary({ lastPlayedUtc: "2026-12-06T00:00:00Z", videoCount: 2, durationSeconds: 3725, hasAudio: MIXED_VALUE });
    const shown = rows(withVideos, false);
    expect(shown["Last played"]).toBe(timeAgo(Date.parse("2026-12-06T00:00:00Z"), Date.parse("2026-12-07T00:00:00Z")));
    expect([shown.Duration, shown["Has audio"]]).toEqual([formatPlaybackTime(3725), MIXED]);
    expect(Object.keys(rows(summary()))).not.toContain("Duration");
    expect(Object.keys(rows(summary()))).not.toContain("Has audio");
  });
});

import { METADATA_FIELDS } from "../library/itemMetadata";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import { compareTagNames } from "../library/tagNameOrder";
import type { NormalizationAdjustment } from "../playback/loudnessNormalization";
import { formatPlaybackTime } from "../playback/nowPlaying";
import { showsTag, tagFold, type ProfileHidden } from "../profiles/profileVisibility";
import { ratingText } from "../rating/rating";
import type { TagCatalogSnapshot } from "../tags/tagCatalog";
import { bySortOrderThenName } from "../tags/tagEditorModel";
import { isUncategorizedCategoryId } from "../tags/uncategorized";
import { exactTimeText } from "../time/timeText";
import type { components } from "../types/openapi.generated";

export type LibraryStats = components["schemas"]["LibraryStatsResponse"];

/** One line of a file's info: its label and its value. */
export interface InfoRow {
  label: string;
  value: string;
}

/** One of the library's cards: a value over its label. */
export interface StatsCard {
  label: string;
  value: string;
}

/** What the Info tab shows of a file, the playing one or the selected one. */
export interface InfoFileView {
  itemId: string;
  /** Its title, or else its file's name, the section's heading. */
  name: string;
  /** The file's name, which its menu's Copy name copies. */
  fileName: string;
  /** The file's full path. */
  path: string;
  /** Its info, or null until it loads, and while the server runs without a library or asks for pairing. */
  rows: InfoRow[] | null;
  /** Its rating in stars, or null for none, which shows with the rows. */
  rating: number | null;
  /** Its tags in the tag catalog's order, in a row of their own below the rows. */
  tags: string[];
  /** Its comment, as written, under the rows, or null without one. */
  comment: string | null;
  /** Why its info doesn't show, which is why its Edit can't open, or null while it shows. */
  infoReason: string | null;
}

/** Why a file's info doesn't show: its load under way or failed, its read finding it gone, or the server's state. */
export const INFO_LOADING_REASON = "Its info is loading";
export const INFO_FAILED_REASON = "Its info couldn't load";
export const INFO_GONE_REASON = "It's no longer in the library";
export const INFO_NO_LIBRARY_REASON = "The server is running without a library";
export const INFO_NOT_PAIRED_REASON = "This device isn't paired";

/** The server's summary of several items, as `POST /api/library/item-summary` answers it with `details`. */
export type ItemSummary = components["schemas"]["LibraryItemSummaryResponse"] & {
  details: components["schemas"]["LibraryItemSummaryDetails"];
};

/** What the Info tab shows of several selected files together, the selection Edit metadata… chose. */
export interface InfoSeveralView {
  /** How many files: the selection's, then how many of them the summary found in the library. */
  count: number;
  /** Each row's shared value, "Mixed", or a total, or null until the summary loads. */
  rows: InfoRow[] | null;
  /** The comment every file shares, "Mixed" when they differ, or null when none has one. */
  comment: string | null;
  /** The tags every file has, in the tag catalog's order. */
  tags: string[];
}

/** A row's value, and the comment, where the selected files differ. */
export const MIXED = "Mixed";

/** What the Info tab shows of the library: its cards, a message in their place, or nothing yet. */
export type InfoLibraryView = { kind: "cards"; cards: StatsCard[] } | { kind: "message"; text: string } | { kind: "none" };

export interface InfoView {
  /** The playing file, or null while nothing plays. */
  file: InfoFileView | null;
  /** The file Show info or a tile's Edit metadata… in the library's menus last chose, or null for none. */
  selected: InfoFileView | null;
  /** The files Edit metadata… on the selection chose, together, or null while it shows one file or none. */
  selectedSeveral: InfoSeveralView | null;
  library: InfoLibraryView;
}

const yesNo = (value: boolean): string => (value ? "Yes" : "No");

/** The metadata a file's rows show: all but the title, its heading, and the comment, which shows under the rows. */
const METADATA_ROWS = METADATA_FIELDS.filter(({ field }) => field !== "title" && field !== "comment");

/** The metadata several files' rows show together: the title too, since they have no one heading. */
const METADATA_ROWS_TOGETHER = METADATA_FIELDS.filter(({ field }) => field !== "comment");

/**
 * How long ago `utcMs` was: Just now, then minutes, hours, and days, then months once a whole calendar month has
 * passed, and years once a whole year has, such as "2 minutes ago" or "3 months ago". A time after `nowMs` is Just now.
 */
export function timeAgo(utcMs: number, nowMs: number): string {
  const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  const minutes = Math.floor(Math.max(0, nowMs - utcMs) / 60_000);
  if (minutes < 1) {
    return "Just now";
  }
  if (minutes < 60) {
    return ago(minutes, "minute");
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return ago(hours, "hour");
  }
  const now = new Date(nowMs);
  const then = new Date(utcMs);
  // Whole calendar months on this device, one fewer while this month hasn't reached the day of the month it was on.
  const months = (now.getFullYear() - then.getFullYear()) * 12 + now.getMonth() - then.getMonth() - (now.getDate() < then.getDate() ? 1 : 0);
  if (months < 1) {
    return ago(Math.floor(hours / 24), "day");
  }
  return months < 12 ? ago(months, "month") : ago(Math.floor(months / 12), "year");
}

/** Yes, No, or Unknown before the loudness scan has looked at the file. */
export function hasAudioText(hasAudio: boolean | null): string {
  return hasAudio === null ? "Unknown" : yesNo(hasAudio);
}

/** The integrated loudness, N/A without audio, or Unknown without a measurement. */
export function loudnessText(item: Pick<LibraryProjectionItem, "hasAudio" | "integratedLoudness">): string {
  if (item.hasAudio === false) {
    return "N/A";
  }
  return item.integratedLoudness === null ? "Unknown" : `${item.integratedLoudness.toFixed(1)} LUFS`;
}

/**
 * The scan's true peak, N/A without audio, or Not measured. A digitally silent track has no audio, since the server
 * counts it as a file without an audio track.
 */
export function truePeakText(item: Pick<LibraryProjectionItem, "hasAudio" | "peakDb">): string {
  if (item.hasAudio === false) {
    return "N/A";
  }
  return item.peakDb === null ? "Not measured" : `${item.peakDb.toFixed(1)} dBTP`;
}

/**
 * What loudness normalization applies to the playing file, signed, such as "+6.0 dB" or "-4.5 dB", with "(limited by
 * peak)" when its headroom held a boost back. N/A for a file without loudness data, or while Automatic waits for the
 * library's baseline, and Off while normalization or Enhanced audio is off.
 */
export function adjustmentText(adjustment: NormalizationAdjustment, enhanced: boolean): string {
  if (adjustment.kind === "none") {
    return "N/A";
  }
  if (adjustment.kind === "off" || !enhanced) {
    return "Off";
  }
  const signed = `${adjustment.db >= 0 ? "+" : ""}${adjustment.db.toFixed(1)} dB`;
  return adjustment.limitedByPeak ? `${signed} (limited by peak)` : signed;
}

/**
 * A file's rows: its year, genre, creator, and album, each only while it's set, then plays, when it was last played,
 * added, and created, favorite, and blacklisted, then for a video its duration and audio, with the adjustment
 * normalization applies to it, left out while null. The three times say how long ago, or with `exactTimes` the time
 * itself. The rating comes before them, and the comment and the tags after, in the tab.
 */
export function fileRows(
  item: LibraryProjectionItem,
  lastPlayedUtcMs: number | null,
  nowMs: number,
  adjustment: string | null,
  exactTimes: boolean
): InfoRow[] {
  const time = (utcMs: number | null, none: string) => {
    if (utcMs === null) {
      return none;
    }
    return exactTimes ? exactTimeText(utcMs) : timeAgo(utcMs, nowMs);
  };
  const rows: InfoRow[] = [
    ...METADATA_ROWS.flatMap(({ field, label }) => {
      const value = item.metadata[field];
      return value === null ? [] : [{ label, value: String(value) }];
    }),
    { label: "Plays", value: String(item.playCount) },
    { label: "Last played", value: time(lastPlayedUtcMs, "Never") },
    { label: "Added", value: time(item.dateAddedUtcMs, "Unknown") },
    { label: "Created", value: time(item.dateCreatedUtcMs, "Unknown") },
    { label: "Favorite", value: yesNo(item.isFavorite) },
    { label: "Blacklisted", value: yesNo(item.isBlacklisted) }
  ];
  if (item.mediaType !== "photo") {
    rows.push(
      { label: "Duration", value: item.durationSeconds === null ? "Unknown" : formatPlaybackTime(item.durationSeconds) },
      { label: "Has audio", value: hasAudioText(item.hasAudio) },
      { label: "Loudness", value: loudnessText(item) },
      ...(adjustment === null ? [] : [{ label: "Adjustment", value: adjustment }]),
      { label: "True peak", value: truePeakText(item) }
    );
  }
  return rows;
}

/**
 * Several files' rows together: Title, Year, Genre, Creator or artist, Album or series, and Rating, Added, Created,
 * Favorite, and Blacklisted, each the value every file shares or "Mixed", the metadata left out while none has one;
 * Plays added up and Last played the latest; and with videos among them, their Duration added up and Has audio as
 * they share it. The times say how long ago, or with `exactTimes` the time itself.
 */
export function summaryRows(summary: ItemSummary, nowMs: number, exactTimes: boolean): InfoRow[] {
  const { details, count } = summary;
  const time = (utc: string | null | undefined, none: string) => {
    const utcMs = utc ? Date.parse(utc) : Number.NaN;
    if (!Number.isFinite(utcMs)) {
      return none;
    }
    return exactTimes ? exactTimeText(utcMs) : timeAgo(utcMs, nowMs);
  };
  const shared = <T>(field: { mixed: boolean; value?: T | null }, text: (value: T) => string, none: string) =>
    field.mixed ? MIXED : field.value === null || field.value === undefined ? none : text(field.value);
  const flag = (flagged: number) => (flagged === count ? yesNo(true) : flagged === 0 ? yesNo(false) : MIXED);
  const metadata = METADATA_ROWS_TOGETHER.flatMap(({ field, label }) => {
    const value = details[field];
    return value.mixed || value.value !== null ? [{ label, value: shared<string | number>(value, String, "") }] : [];
  });
  const rows: InfoRow[] = [
    ...metadata,
    { label: "Rating", value: shared(details.rating, (stars) => ratingText(stars), ratingText(null)) },
    { label: "Plays", value: details.playCount.toLocaleString() },
    { label: "Last played", value: time(details.lastPlayedUtc, "Never") },
    { label: "Added", value: shared(details.dateAddedUtc, (utc) => time(utc, "Unknown"), "Unknown") },
    { label: "Created", value: shared(details.dateCreatedUtc, (utc) => time(utc, "Unknown"), "Unknown") },
    { label: "Favorite", value: flag(summary.favoriteCount) },
    { label: "Blacklisted", value: flag(summary.blacklistedCount) }
  ];
  if (details.videoCount > 0) {
    rows.push(
      { label: "Duration", value: formatPlaybackTime(details.durationSeconds) },
      { label: "Has audio", value: shared(details.hasAudio, yesNo, "Unknown") }
    );
  }
  return rows;
}

/** The comment several files show together: the one they share, "Mixed", or null when none has one. */
export function summaryComment(summary: ItemSummary): string | null {
  const { comment } = summary.details;
  return comment.mixed ? MIXED : (comment.value ?? null);
}

/** The library's cards, in the order they show. */
export function libraryCards(stats: LibraryStats): StatsCard[] {
  const global = stats.global;
  const count = (value: number | null | undefined) => Number(value ?? 0).toLocaleString();
  return [
    { label: "Videos", value: count(global.totalVideos) },
    { label: "Photos", value: count(global.totalPhotos) },
    { label: "Total media", value: count(global.totalMedia) },
    { label: "Favorites", value: count(global.favorites) },
    { label: "Blacklisted", value: count(global.blacklisted) },
    { label: "Rated", value: count(global.rated) },
    { label: "Total plays", value: count(global.totalPlays) },
    { label: "Unique played", value: count(global.uniquePlayedMedia) },
    { label: "Never played", value: count(global.neverPlayedMedia) },
    { label: "Videos with audio", value: count(global.videosWithAudio) },
    { label: "Videos without audio", value: count(global.videosWithoutAudio) },
    { label: "Baseline loudness", value: `${Number(global.baselineLoudnessLufs).toFixed(1)} LUFS` }
  ];
}

/**
 * A file's tags the active profile shows, leaving out those it hides, `hidden`, in the order the Tags tab shows them: by
 * category, in the categories' saved order, then by name, with tags that have no category, or aren't in the catalog,
 * last. Without a catalog, by name.
 */
export function orderTags(tags: readonly string[], catalog: TagCatalogSnapshot | null, hidden: ProfileHidden | null): string[] {
  const categoryRank = new Map<string, number>();
  [...(catalog?.categories ?? [])]
    .filter((category) => !isUncategorizedCategoryId(category.id))
    .sort(bySortOrderThenName)
    .forEach((category, index) => categoryRank.set(category.id, index));
  const tagRank = new Map<string, number>();
  for (const tag of catalog?.tags ?? []) {
    tagRank.set(tagFold(tag.name), categoryRank.get(tag.categoryId) ?? Number.MAX_SAFE_INTEGER);
  }
  const rank = (name: string) => tagRank.get(tagFold(name)) ?? Number.MAX_SAFE_INTEGER;
  return tags.filter((tag) => showsTag(hidden, tag)).sort((a, b) => rank(a) - rank(b) || compareTagNames(a, b));
}

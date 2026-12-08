import { shownName } from "../library/itemMetadata";
import { splitDuration, twoDigits } from "../time/timeText";

/** The playing item as the header's now-playing line needs it. */
export interface NowPlayingItem {
  id?: string | null;
  fileName?: string | null;
  /** The item's title, left out while it has none. */
  title?: string | null;
  durationSeconds?: number | null;
}

export interface NowPlayingView {
  /**
   * The item's title, or else its file name without the extension, whole, which the header's ellipsis cuts where it
   * doesn't fit, and its tooltip shows.
   */
  name: string;
  /** The duration as m:ss, or h:mm:ss from an hour, or empty when it is not known. */
  duration: string;
}

/** Whole seconds, or 0 for an unknown time, as a video's `Infinity` length is. */
function wholeSeconds(seconds: number | null | undefined): number {
  return !seconds || !Number.isFinite(seconds) ? 0 : Math.floor(seconds);
}

/** Whole `seconds` as h:mm:ss with hours, or m:ss, its first part padded to `digits`. */
function timeInShape(totalSeconds: number, withHours: boolean, digits: number): string {
  const { hours, minutes, seconds } = splitDuration(totalSeconds);
  if (withHours) {
    return `${String(hours).padStart(digits, "0")}:${twoDigits(minutes)}:${twoDigits(seconds)}`;
  }
  // Without hours, the minutes go past 59, as for an hour into a video whose length isn't known.
  return `${String(hours * 60 + minutes).padStart(digits, "0")}:${twoDigits(seconds)}`;
}

/** Formats seconds as m:ss, or h:mm:ss from an hour; an unknown or zero time is 0:00. */
export function formatPlaybackTime(seconds: number | null | undefined): string {
  const whole = wholeSeconds(seconds);
  return timeInShape(whole, whole >= 3600, 1);
}

/**
 * The seek row's time, as "elapsed / total". The total is as `formatPlaybackTime` gives it, and the elapsed time takes
 * its shape, with hours only when the total has them and as many hour or minute digits, so its width never changes
 * within an item: "09:47 / 23:12", "0:12:26 / 1:48:37". An unknown time is 0:00.
 */
export function formatPlaybackPosition(elapsedSeconds: number | null | undefined, totalSeconds: number | null | undefined): string {
  const total = wholeSeconds(totalSeconds);
  const withHours = total >= 3600;
  const leadingDigits = String(Math.floor(withHours ? total / 3600 : total / 60)).length;
  return `${timeInShape(wholeSeconds(elapsedSeconds), withHours, leadingDigits)} / ${formatPlaybackTime(total)}`;
}

/** The last segment of a Windows or POSIX path. */
export function basenameFromPath(path: string | null | undefined): string {
  const normalized = String(path || "").replace(/\//g, "\\");
  const idx = normalized.lastIndexOf("\\");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

/** The playing item's file name: the last segment of its file name, or of its path while it has none. */
export function playingFileName(item: Pick<NowPlayingItem, "id" | "fileName">): string {
  return basenameFromPath(item.fileName || item.id);
}

/** The name the app shows for the playing item: its title, or else its file name without the extension. */
export function playingName(item: Pick<NowPlayingItem, "id" | "fileName" | "title">): string {
  return shownName(item.title, playingFileName(item));
}

/**
 * The name the app shows for an item a favorite, blacklist, or rating event names: its title, or else its file name
 * without the extension.
 */
export function changedItemName(item: { title?: string | null; path: string }): string {
  return shownName(item.title, basenameFromPath(item.path));
}

/** What the now-playing line shows for an item, or null before anything has played. */
export function nowPlayingView(item: NowPlayingItem | null | undefined): NowPlayingView | null {
  if (!item) {
    return null;
  }
  return {
    name: playingName(item),
    duration: item.durationSeconds != null ? formatPlaybackTime(item.durationSeconds) : ""
  };
}

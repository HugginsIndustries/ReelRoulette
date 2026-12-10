import type { components } from "../types/openapi.generated";
import { metadataOf, type ItemMetadata } from "./itemMetadata";

export type LibraryMediaType = "video" | "photo";

export interface LibraryProjectionItem {
  id: string;
  sourceId: string;
  fileName: string;
  fullPath: string | null;
  relativePath: string;
  playCount: number;
  lastPlayedUtcMs: number | null;
  /** When the file came into the library, or null when the server doesn't know. */
  dateAddedUtcMs: number | null;
  /** The file's modified time, which the app calls its date created, or null when the server doesn't know. */
  dateCreatedUtcMs: number | null;
  durationSeconds: number | null;
  mediaType: LibraryMediaType;
  isFavorite: boolean;
  isBlacklisted: boolean;
  hasAudio: boolean | null;
  integratedLoudness: number | null;
  /** The true peak in dBTP the loudness scan measured, or null when it hasn't measured one. */
  peakDb: number | null;
  /** The rating in stars, from 0.5 to 5 in half-star steps, or null for an unrated item. */
  rating: number | null;
  tagIds: string[];
  /** Its title and release date, each null while it isn't set. */
  metadata: ItemMetadata;
  hasThumbnail: boolean;
  /** Changes whenever the thumbnail is written again; part of the thumbnail URL so it can be cached. */
  thumbnailVersion: string | null;
  thumbnailWidth: number | null;
  thumbnailHeight: number | null;
  /** A movie's TMDB poster, while the server keeps one, or null. */
  poster: MoviePoster | null;
  /** Where the video was left, while it has a saved place and resume is on, or null. */
  resumePosition: ResumePosition | null;
}

/** Where a video was left, and the player's duration the place was saved against, both in seconds. */
export type ResumePosition = components["schemas"]["ResumePosition"];

/** A movie's poster: its version, which changes whenever it's written again, and its size in pixels. */
export interface MoviePoster {
  version: string;
  width: number;
  height: number;
}

type ItemResponse = components["schemas"]["LibraryProjectionItem"];

/** A time the server sent as ISO text, in milliseconds, or null without one. */
export function parseUtcMs(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** A media type the server sent as its number or its name: 1 or "photo" in any case is a photo, and anything else a video. */
export function parseMediaType(value: number | string): LibraryMediaType {
  if (typeof value === "number") {
    return value === 1 ? "photo" : "video";
  }
  const lower = value.trim().toLowerCase();
  return lower === "photo" || lower === "1" ? "photo" : "video";
}

/** An item as the WebUI keeps it, from the item the server sent: its times in milliseconds, and null for an optional value it lacks. */
export function projectionItemOf(row: ItemResponse): LibraryProjectionItem {
  return {
    id: row.id,
    sourceId: row.sourceId,
    fileName: row.fileName,
    fullPath: row.fullPath.trim() || null,
    relativePath: row.relativePath,
    playCount: row.playCount,
    lastPlayedUtcMs: parseUtcMs(row.lastPlayedUtc),
    dateAddedUtcMs: parseUtcMs(row.dateAddedUtc),
    dateCreatedUtcMs: parseUtcMs(row.dateCreatedUtc),
    durationSeconds: row.durationSeconds ?? null,
    mediaType: parseMediaType(row.mediaType),
    isFavorite: row.isFavorite,
    isBlacklisted: row.isBlacklisted,
    hasAudio: row.hasAudio ?? null,
    integratedLoudness: row.integratedLoudness ?? null,
    peakDb: row.peakDb ?? null,
    rating: row.rating ?? null,
    tagIds: row.tagIds,
    metadata: metadataOf(row),
    hasThumbnail: row.hasThumbnail ?? false,
    thumbnailVersion: row.thumbnailVersion || null,
    thumbnailWidth: row.thumbnailWidth ?? null,
    thumbnailHeight: row.thumbnailHeight ?? null,
    poster: row.posterVersion ? { version: row.posterVersion, width: row.posterWidth ?? 0, height: row.posterHeight ?? 0 } : null,
    resumePosition: row.resumePosition ?? null
  };
}

/** One page of a library query: its items, and how many items match the filter, with and without the search. */
export interface LibraryQueryPage {
  items: LibraryProjectionItem[];
  totalCount: number;
  searchBaselineCount: number;
}

/** A page from `POST /api/library/query`'s answer. */
export function libraryQueryPageOf(answer: components["schemas"]["LibraryQueryResponse"]): LibraryQueryPage {
  return { items: answer.items.map(projectionItemOf), totalCount: answer.totalCount, searchBaselineCount: answer.searchBaselineCount };
}

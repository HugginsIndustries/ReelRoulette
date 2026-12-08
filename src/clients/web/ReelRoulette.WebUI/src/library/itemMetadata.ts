import type { components } from "../types/openapi.generated";

/**
 * An item's metadata, kept in the catalog and never in its file: each field null while it isn't set. An item read
 * carries each field only once it's set, and `itemMetadataChanged` carries all six after a change.
 */
export type ItemMetadata = components["schemas"]["ItemMetadataSnapshot"];

export type MetadataField = keyof ItemMetadata;

/** The first and last year an item can have, which a typed year, an item's or a year filter's, must fall in. */
export const EARLIEST_YEAR = 1;
export const LATEST_YEAR = 9999;

/** What a field whose year isn't a whole number from `EARLIEST_YEAR` to `LATEST_YEAR` says. */
export const YEAR_PROBLEM = `A year is a whole number from ${EARLIEST_YEAR} to ${LATEST_YEAR}.`;

/** A typed year, null when empty, or "invalid": digits making a whole number from `EARLIEST_YEAR` to `LATEST_YEAR`. */
export function readTypedYear(text: string): number | null | "invalid" {
  const raw = text.trim();
  if (!raw) {
    return null;
  }
  const year = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return year >= EARLIEST_YEAR && year <= LATEST_YEAR ? year : "invalid";
}

/** The metadata of an item that has none. */
export const NO_METADATA: ItemMetadata = { title: null, year: null, genre: null, creator: null, album: null, comment: null };

/** Each field, in the order the Info tab shows them, with its label there. */
export const METADATA_FIELDS: readonly { field: MetadataField; label: string }[] = [
  { field: "title", label: "Title" },
  { field: "year", label: "Year" },
  { field: "genre", label: "Genre" },
  { field: "creator", label: "Creator or artist" },
  { field: "album", label: "Album or series" },
  { field: "comment", label: "Comment" }
];

/** The metadata an item read carries, each field it leaves out as null. */
export function metadataOf(read: Pick<components["schemas"]["LibraryProjectionItem"], MetadataField>): ItemMetadata {
  return {
    title: read.title ?? null,
    year: read.year ?? null,
    genre: read.genre ?? null,
    creator: read.creator ?? null,
    album: read.album ?? null,
    comment: read.comment ?? null
  };
}

/** The name the app shows for an item: its title, or else its file's name. */
export function shownName(title: string | null | undefined, fileName: string): string {
  return title || fileName;
}

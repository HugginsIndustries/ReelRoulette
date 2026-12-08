import { isDayText } from "../filter/filterDateRange";
import type { components } from "../types/openapi.generated";

/**
 * An item's metadata, kept in the catalog and never in its file: each field null while it isn't set. An item read
 * carries each field only once it's set, and `itemMetadataChanged` carries both after a change.
 */
export type ItemMetadata = components["schemas"]["ItemMetadataSnapshot"];

export type MetadataField = keyof ItemMetadata;

/** What a field whose text isn't a release date says. */
export const RELEASE_DATE_PROBLEM = "A release date is a day written YYYY-MM-DD, such as 1977-05-25.";

/** What typed text that isn't a day reads as: not text, so no field's text can be taken for it. */
export const NOT_A_DAY: unique symbol = Symbol("not a day");

/**
 * A typed release date, trimmed: a day written YYYY-MM-DD that the calendar has, from 0001-01-01 to 9999-12-31, null
 * when blank, or `NOT_A_DAY`.
 */
export function readTypedReleaseDate(text: string): string | null | typeof NOT_A_DAY {
  const raw = text.trim();
  if (!raw) {
    return null;
  }
  return isDayText(raw) ? raw : NOT_A_DAY;
}

/** The metadata of an item that has none. */
export const NO_METADATA: ItemMetadata = { title: null, releaseDate: null };

/** Each field, in the order the Info tab shows them, with its label there. */
export const METADATA_FIELDS: readonly { field: MetadataField; label: string }[] = [
  { field: "title", label: "Title" },
  { field: "releaseDate", label: "Release date" }
];

/** The metadata an item read carries, each field it leaves out as null. */
export function metadataOf(read: Pick<components["schemas"]["LibraryProjectionItem"], MetadataField>): ItemMetadata {
  return { title: read.title ?? null, releaseDate: read.releaseDate ?? null };
}

/**
 * The name the app shows for an item: its title, or else its file's name without the extension, which the metadata
 * editor starts an untitled item's Title at too. Places about the file itself show the whole file name instead.
 */
export function shownName(title: string | null | undefined, fileName: string): string {
  return title || fileNameStem(fileName);
}

/** A file's name without its extension: an untitled item's shown name, and its Title's start in the metadata editor. */
export function fileNameStem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

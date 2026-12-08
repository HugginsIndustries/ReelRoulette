import {
  METADATA_FIELDS,
  NOT_A_DAY,
  fileNameStem,
  readTypedReleaseDate,
  RELEASE_DATE_PROBLEM,
  type ItemMetadata,
  type MetadataField
} from "../library/itemMetadata";
import type { components } from "../types/openapi.generated";
import type { FieldProblem } from "../validation/fieldValidation";

/** A metadata write's fields: a named field is set, or cleared with null, and a field left out keeps its value. */
export type ItemMetadataEdit = components["schemas"]["ItemMetadataEdit"];

/** One item as the editor opened on it: its values, and its file's name, which starts its Title while it has no title. */
export interface ItemStart {
  metadata: ItemMetadata;
  fileName: string;
}

/**
 * What the editor holds: the text typed in each field and, for several items, the fields whose X clears them on every
 * item. For one item each field starts at the item's value, and Title, while the item has no title, at its file's name
 * without the extension; for several, every field starts at Keep current, empty and not cleared.
 */
export interface MetadataDraft {
  text: Readonly<Record<MetadataField, string>>;
  cleared: readonly MetadataField[];
}

/** The text a field starts with for one item: its value, or while it has none, its file's name for Title, else empty. */
function startText(start: ItemStart, field: MetadataField): string {
  return start.metadata[field] ?? (field === "title" ? fileNameStem(start.fileName) : "");
}

/** The editor's start: each field's start text for one item, `start`, or Keep current in every field for several, null. */
export function startDraft(start: ItemStart | null): MetadataDraft {
  const text = Object.fromEntries(METADATA_FIELDS.map(({ field }) => [field, start ? startText(start, field) : ""]));
  return { text: text as Record<MetadataField, string>, cleared: [] };
}

/** `draft` with `text` typed in `field`, which, for several items, a field cleared on every item takes back. */
export function typeInDraft(draft: MetadataDraft, field: MetadataField, text: string): MetadataDraft {
  return {
    text: { ...draft.text, [field]: text },
    cleared: text.trim() === "" ? draft.cleared : draft.cleared.filter((each) => each !== field)
  };
}

/** For several items: `field` cleared on every item, its X, or back at Keep current, its undo. */
export function clearInDraft(draft: MetadataDraft, field: MetadataField, cleared: boolean): MetadataDraft {
  const others = draft.cleared.filter((each) => each !== field);
  return { text: { ...draft.text, [field]: "" }, cleared: cleared ? [...others, field] : others };
}

/** What a field's text asks for: text, trimmed, or null for none. A release date that isn't a day reads as `NOT_A_DAY`. */
function fieldValue(field: MetadataField, text: string): string | null | typeof NOT_A_DAY {
  if (field === "releaseDate") {
    return readTypedReleaseDate(text);
  }
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** The Release date field's problem, which holds Save, while it holds text that isn't a day. */
export function releaseDateProblem(draft: MetadataDraft): FieldProblem | null {
  return readTypedReleaseDate(draft.text.releaseDate) === NOT_A_DAY ? { message: RELEASE_DATE_PROBLEM } : null;
}

/**
 * Whether Save changes `field`: for one item, `start`, its text asks for another value than both the item's and the
 * text it started with, so an item without a title keeps none while its Title holds its file's name or is emptied; for
 * several, null, it was typed in or cleared.
 */
export function changesField(draft: MetadataDraft, start: ItemStart | null, field: MetadataField): boolean {
  if (start === null) {
    return draft.cleared.includes(field) || draft.text[field].trim() !== "";
  }
  const value = fieldValue(field, draft.text[field]);
  return value !== start.metadata[field] && value !== fieldValue(field, startText(start, field));
}

/** Whether Save changes any field. */
export function changesAny(draft: MetadataDraft, start: ItemStart | null): boolean {
  return METADATA_FIELDS.some(({ field }) => changesField(draft, start, field));
}

/**
 * The write Save sends: only the fields it changes, each set to its trimmed text, or null to clear it, so a field
 * another device changed meanwhile keeps that change. Null while the release date isn't a day.
 */
export function metadataEdit(draft: MetadataDraft, start: ItemStart | null): ItemMetadataEdit | null {
  const edit: ItemMetadataEdit = {};
  for (const { field } of METADATA_FIELDS) {
    if (!changesField(draft, start, field)) {
      continue;
    }
    const value = draft.cleared.includes(field) ? null : fieldValue(field, draft.text[field]);
    if (value === NOT_A_DAY) {
      return null;
    }
    edit[field] = value;
  }
  return edit;
}

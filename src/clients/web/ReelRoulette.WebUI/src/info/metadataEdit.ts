import { METADATA_FIELDS, readTypedYear, YEAR_PROBLEM, type ItemMetadata, type MetadataField } from "../library/itemMetadata";
import type { components } from "../types/openapi.generated";
import type { FieldProblem } from "../validation/fieldValidation";

/** A metadata write's fields: a named field is set, or cleared with null, and a field left out keeps its value. */
export type ItemMetadataEdit = components["schemas"]["ItemMetadataEdit"];

/**
 * What the editor holds: the text typed in each field and, for several items, the fields whose X clears them on every
 * item. For one item each field starts at the item's value; for several, every field starts at Keep current, empty
 * and not cleared.
 */
export interface MetadataDraft {
  text: Readonly<Record<MetadataField, string>>;
  cleared: readonly MetadataField[];
}

/** A field's value as the editor's text: empty while it isn't set. */
export function metadataText(metadata: ItemMetadata, field: MetadataField): string {
  const value = metadata[field];
  return value === null ? "" : String(value);
}

/** The editor's start: the item's values for one item, `metadata`, or Keep current in every field for several, null. */
export function startDraft(metadata: ItemMetadata | null): MetadataDraft {
  const text = Object.fromEntries(METADATA_FIELDS.map(({ field }) => [field, metadata ? metadataText(metadata, field) : ""]));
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

/** What a field's text asks for: text, trimmed, a year, or null for none. A year that isn't one reads as "invalid". */
function fieldValue(field: MetadataField, text: string): string | number | null | "invalid" {
  if (field === "year") {
    return readTypedYear(text);
  }
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** The Year field's problem, which holds Save, while it holds text that isn't a year. */
export function yearProblem(draft: MetadataDraft): FieldProblem | null {
  return readTypedYear(draft.text.year) === "invalid" ? { message: YEAR_PROBLEM } : null;
}

/**
 * Whether Save changes `field`: for one item, `start`, its text asks for another value than the item's; for several,
 * null, it was typed in or cleared.
 */
export function changesField(draft: MetadataDraft, start: ItemMetadata | null, field: MetadataField): boolean {
  if (start === null) {
    return draft.cleared.includes(field) || draft.text[field].trim() !== "";
  }
  return fieldValue(field, draft.text[field]) !== start[field];
}

/** Whether Save changes any field. */
export function changesAny(draft: MetadataDraft, start: ItemMetadata | null): boolean {
  return METADATA_FIELDS.some(({ field }) => changesField(draft, start, field));
}

/**
 * The write Save sends: only the fields it changes, each set to its trimmed text or year, or null to clear it, so a
 * field another device changed meanwhile keeps that change. Null while the year isn't one.
 */
export function metadataEdit(draft: MetadataDraft, start: ItemMetadata | null): ItemMetadataEdit | null {
  const edit: Partial<Record<MetadataField, string | number | null>> = {};
  for (const { field } of METADATA_FIELDS) {
    if (!changesField(draft, start, field)) {
      continue;
    }
    const value = draft.cleared.includes(field) ? null : fieldValue(field, draft.text[field]);
    if (value === "invalid") {
      return null;
    }
    edit[field] = value;
  }
  return edit as ItemMetadataEdit;
}

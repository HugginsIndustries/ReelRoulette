import { namesEqualIgnoringCase } from "../text/names";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";

/** Something saved by name, such as a preset or a playlist, by its id. */
export interface SavedEntry {
  id: string;
  name: string;
}

/** Whether the active profile shows an entry, by id. */
export type EntryShown = (id: string) => boolean;

const everyEntryShown: EntryShown = () => true;

/** What a kind of saved entry says of a name that's taken, and a name it keeps for itself, if any. */
export interface SavedNameWords {
  /** A name another entry of the kind has, ignoring case, or the reserved name. */
  taken: string;
  /** A name only an entry the active profile hides has, which the tab doesn't list. */
  takenByHidden: string;
  /** A name no entry may have, such as the presets' Default, or null. */
  reserved: string | null;
}

/** The entry with this id. */
export function findById<T extends { id: string }>(entries: readonly T[], id: string): T | undefined {
  return entries.find((entry) => entry.id === id);
}

/**
 * The problem of a name the reserved name or an entry other than the one with `ownId` has, ignoring case, or null. Every
 * entry of the kind counts, those the active profile hides included, and a name only a hidden one has says so, since
 * the tab doesn't list it.
 */
function takenNameProblem(name: string, entries: readonly SavedEntry[], ownId: string | null, words: SavedNameWords, shown: EntryShown): FieldProblem | null {
  const taken = entries.filter((entry) => entry.id !== ownId && namesEqualIgnoringCase(entry.name, name));
  if ((words.reserved !== null && namesEqualIgnoringCase(name, words.reserved)) || taken.some((entry) => shown(entry.id))) {
    return { message: words.taken };
  }
  return taken.length > 0 ? { message: words.takenByHidden } : null;
}

/** The problem of the name typed for a new entry, checked against every one, or null while it is valid. */
export function newNameProblem(text: string, entries: readonly SavedEntry[], words: SavedNameWords, shown: EntryShown = everyEntryShown): FieldProblem | null {
  const name = text.trim();
  return name ? takenNameProblem(name, entries, null, words, shown) : EMPTY_FIELD;
}

/**
 * The problem of the name typed for the entry with `id`, or null while it is valid: empty, the reserved name, or another
 * entry's name, ignoring case, one the active profile hides included, as `shown` says. The entry's own name is valid, in
 * any case.
 */
export function editNameProblem(text: string, entries: readonly SavedEntry[], id: string, words: SavedNameWords, shown: EntryShown = everyEntryShown): FieldProblem | null {
  const name = text.trim();
  return name ? takenNameProblem(name, entries, id, words, shown) : EMPTY_FIELD;
}

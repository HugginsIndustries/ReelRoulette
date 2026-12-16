import { editNameProblem, newNameProblem, type EntryShown, type SavedEntry, type SavedNameWords } from "../saved/savedNames";
import type { FieldProblem } from "../validation/fieldValidation";

/** A preset of any kind, by its id: the server's, or in a tab, a temporary one until Apply creates it. */
export type PresetBase = SavedEntry;

/**
 * What each kind's presets call its default, first in each list, so no preset can have the name: for the filter
 * presets, the active profile's default filter, and for the others, every value at its default.
 */
export const DEFAULT_PRESET_NAME = "Default";

/** A preset name another preset of its kind has, ignoring case. */
export const PRESET_NAME_PROBLEM = "Use a name no other preset has.";

/** A preset name only a preset the active profile hides has, which the tab doesn't list. */
export const HIDDEN_PRESET_NAME_PROBLEM = "Use a name no other preset has. A preset this profile hides has it.";

const PRESET_NAME_WORDS: SavedNameWords = { taken: PRESET_NAME_PROBLEM, takenByHidden: HIDDEN_PRESET_NAME_PROBLEM, reserved: DEFAULT_PRESET_NAME };

/** The problem of the name typed for a new preset, checked against every one, Default included, or null while it is valid. */
export function newPresetNameProblem(text: string, presets: readonly PresetBase[], shown?: EntryShown): FieldProblem | null {
  return newNameProblem(text, presets, PRESET_NAME_WORDS, shown);
}

/**
 * The problem of the name typed in Edit Preset for the preset with `id`, or null while it is valid: empty, Default, or
 * another preset's name, ignoring case, a preset the active profile hides included, as `shown` says. The preset's own
 * name is valid, in any case.
 */
export function editPresetNameProblem(text: string, presets: readonly PresetBase[], id: string, shown?: EntryShown): FieldProblem | null {
  return editNameProblem(text, presets, id, PRESET_NAME_WORDS, shown);
}

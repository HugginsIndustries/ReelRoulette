import { namesEqualIgnoringCase } from "../text/names";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";

/** A preset of any kind, by its id: the server's, or in a tab, a temporary one until Apply creates it. */
export interface PresetBase {
  id: string;
  name: string;
}

/**
 * What each kind's presets call its default, first in each list, so no preset can have the name: for the filter
 * presets, the active profile's default filter, and for the others, every value at its default.
 */
export const DEFAULT_PRESET_NAME = "Default";

/** A preset name another preset of its kind has, ignoring case. */
export const PRESET_NAME_PROBLEM = "Use a name no other preset has.";

/** A preset name only a preset the active profile hides has, which the tab doesn't list. */
export const HIDDEN_PRESET_NAME_PROBLEM = "Use a name no other preset has. A preset this profile hides has it.";

/** Whether the active profile shows a preset, by id. */
export type PresetShown = (id: string) => boolean;

const everyPresetShown: PresetShown = () => true;

/** The saved preset with this id. */
export function findPresetById<T extends { id: string }>(presets: readonly T[], id: string): T | undefined {
  return presets.find((preset) => preset.id === id);
}

/**
 * The problem of a name Default or another preset than the one with `ownId` has, ignoring case, or null. Every preset
 * of the kind counts, those the active profile hides included, and a name only a hidden one has says so, since the tab
 * doesn't list it.
 */
function takenPresetNameProblem(name: string, presets: readonly PresetBase[], ownId: string | null, shown: PresetShown): FieldProblem | null {
  const taken = presets.filter((row) => row.id !== ownId && namesEqualIgnoringCase(row.name, name));
  if (namesEqualIgnoringCase(name, DEFAULT_PRESET_NAME) || taken.some((row) => shown(row.id))) {
    return { message: PRESET_NAME_PROBLEM };
  }
  return taken.length > 0 ? { message: HIDDEN_PRESET_NAME_PROBLEM } : null;
}

/** The problem of the name typed for a new preset, checked against every one, or null while it is valid. */
export function newPresetNameProblem(text: string, presets: readonly PresetBase[], shown: PresetShown = everyPresetShown): FieldProblem | null {
  const name = text.trim();
  return name ? takenPresetNameProblem(name, presets, null, shown) : EMPTY_FIELD;
}

/**
 * The problem of the name typed in Edit Preset for the preset with `id`, or null while it is valid: empty, Default, or
 * another preset's name, ignoring case, a preset the active profile hides included, as `shown` says. The preset's own
 * name is valid, in any case.
 */
export function editPresetNameProblem(text: string, presets: readonly PresetBase[], id: string, shown: PresetShown = everyPresetShown): FieldProblem | null {
  const name = text.trim();
  return name ? takenPresetNameProblem(name, presets, id, shown) : EMPTY_FIELD;
}

import { describeAnchor, savedHeading, type SavedAnchor } from "../saved/savedHeading";
import { DEFAULT_PRESET_NAME } from "./presetNames";

/** The anchor on the preset with `baseId`, named from `presets`, or Default while the list doesn't have it. */
export function describePresetAnchor(baseId: string | null, presets: readonly { id: string; name: string }[], starred: boolean): SavedAnchor {
  return describeAnchor(baseId, presets, starred, DEFAULT_PRESET_NAME);
}

/** How what a tab holds, or what is applied, compares with the presets of its kind. */
export interface PresetMatch<R> {
  /** It is Default's. */
  isDefault: boolean;
  /** It is what this preset holds. */
  isPresets(preset: R): boolean;
}

/**
 * Default for what Default holds, which no preset may hold; otherwise the first preset that holds the same, or else the
 * previous preset, starred. The previous preset stays while the list lacks it, as after an empty reply, showing as
 * Default*, so a later list that has it names it again.
 */
export function resolveAnchor<R extends { id: string; name: string }>(
  match: PresetMatch<R>,
  presets: readonly R[],
  previousBase: string | null | undefined
): SavedAnchor {
  if (match.isDefault) {
    return describePresetAnchor(null, presets, false);
  }
  const own = presets.find((preset) => match.isPresets(preset));
  return own ? describePresetAnchor(own.id, presets, false) : describePresetAnchor(previousBase || null, presets, true);
}

/**
 * The preset with `baseId`, or Default for null, starred unless `match` says it is that preset's, or Default's. No
 * match, as for something that isn't valid, differs from every preset.
 */
export function anchorOn<R extends { id: string; name: string }>(
  match: PresetMatch<R> | null,
  presets: readonly R[],
  baseId: string | null
): SavedAnchor {
  const matches = !!match && (baseId === null ? match.isDefault : presets.some((preset) => preset.id === baseId && match.isPresets(preset)));
  return describePresetAnchor(baseId, presets, !matches);
}

/** A tab's heading, naming its preset. */
export function presetHeading(anchor: SavedAnchor): string {
  return savedHeading("Preset", anchor);
}

/** A tab's heading before the page holds what it shows. */
export const UNLOADED_HEADING = presetHeading(describePresetAnchor(null, [], false));

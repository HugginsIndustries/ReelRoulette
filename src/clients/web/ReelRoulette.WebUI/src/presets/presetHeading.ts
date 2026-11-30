import { DEFAULT_PRESET_NAME, findPresetById } from "./presetNames";

/** The preset something is named for, by id, or null for Default, and how the dropdown and the heading name it. */
export interface PresetAnchor {
  baseId: string | null;
  starred: boolean;
  label: string;
}

/** A preset's name as the dropdown and the heading show it: its name, or its id while it has none. */
export function presetDisplayName(preset: { id: string; name?: string }): string {
  return String(preset.name || preset.id || "").trim();
}

/** The anchor on the preset with `baseId`, named from `presets`, or Default while the list doesn't have it. */
export function describePresetAnchor(
  baseId: string | null,
  presets: readonly { id: string; name: string }[],
  starred: boolean
): PresetAnchor {
  const preset = baseId === null ? undefined : findPresetById(presets, baseId);
  const shown = preset ? presetDisplayName(preset) : DEFAULT_PRESET_NAME;
  return {
    baseId,
    starred,
    label: starred ? `${shown}*` : shown
  };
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
): PresetAnchor {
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
): PresetAnchor {
  const matches = !!match && (baseId === null ? match.isDefault : presets.some((preset) => preset.id === baseId && match.isPresets(preset)));
  return describePresetAnchor(baseId, presets, !matches);
}

/** A tab's heading, naming its preset. */
export function presetHeading(anchor: PresetAnchor): string {
  return `Preset: ${anchor.label}`;
}

/** A tab's heading before the page holds what it shows. */
export const UNLOADED_HEADING = presetHeading(describePresetAnchor(null, [], false));

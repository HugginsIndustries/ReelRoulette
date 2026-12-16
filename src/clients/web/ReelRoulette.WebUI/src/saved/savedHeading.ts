import { findById } from "./savedNames";

/**
 * The saved entry something is named for, by id, or null for none, such as the presets' Default, and how a dropdown or
 * a heading names it.
 */
export interface SavedAnchor {
  baseId: string | null;
  starred: boolean;
  label: string;
}

/** An entry's name as a dropdown and a heading show it: its name, or its id while it has none. */
export function savedDisplayName(entry: { id: string; name?: string }): string {
  return String(entry.name || entry.id || "").trim();
}

/** The anchor on the entry with `baseId`, named from `entries`, or `fallback` while the list doesn't have it. */
export function describeAnchor(
  baseId: string | null,
  entries: readonly { id: string; name: string }[],
  starred: boolean,
  fallback: string
): SavedAnchor {
  const entry = baseId === null ? undefined : findById(entries, baseId);
  const shown = entry ? savedDisplayName(entry) : fallback;
  return {
    baseId,
    starred,
    label: starred ? `${shown}*` : shown
  };
}

/** A tab's heading, naming its entry after `prefix`, such as "Preset". */
export function savedHeading(prefix: string, anchor: SavedAnchor): string {
  return `${prefix}: ${anchor.label}`;
}

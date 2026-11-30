import type { NotifyRequest } from "../notifications/notifications";
import { findPresetById } from "../presets/presetNames";
import { showsPreset, type ProfileHidden } from "../profiles/profileVisibility";
import type { ApiPreset } from "../state/appStore";
import { sameValues } from "../state/profileValues";
import { filterStateForHeaderPresetSelection, sameFilterSeen, type FilterView } from "./filterStateModel";

/**
 * What a burst of `presetCatalogChanged` events recorded for one preset: the preset as the page held it when its first
 * event arrived, or null when the page didn't have it, whether any of its events came from another device, and whether
 * the active profile hid it when any of them arrived.
 */
export interface PresetEventRecord {
  before: ApiPreset | null;
  anotherDevice: boolean;
  hidden: boolean;
}

/**
 * A preset another device changed, told apart by comparing the reloaded list with the one before, since the event
 * carries only the preset's id and the device's client id. `presetKind` is the kind of preset it is. `name` is its name
 * before the change, except for an update, which goes by its new name; a rename's new name is `to`.
 */
export type PresetChange = { presetKind: ApiPreset["kind"]; id: string; name: string } & (
  | { kind: "added" | "updated" | "deleted" }
  | { kind: "renamed"; to: string }
);

/** What the popups call each kind of preset. The filter presets were the only kind, and keep their name. */
const PRESET_KIND_NAMES: Readonly<Record<ApiPreset["kind"], string>> = {
  filter: "Preset",
  settings: "Settings preset",
  randomization: "Randomization preset"
};

/** The ordinary preset popups' key, so a later burst's replaces one still showing. */
export const PRESET_POPUP_KEY = "presets";
/** The active preset's own popup's key, so it shows beside the ordinary one. */
export const YOUR_PRESET_POPUP_KEY = "your-preset";

/** Whether a preset holds the same before and after: its filter, as `view` sees it, or another kind's values. */
function holdsSame(before: ApiPreset, after: ApiPreset, view?: FilterView): boolean {
  return after.kind === "filter"
    ? sameFilterSeen(filterStateForHeaderPresetSelection(before), filterStateForHeaderPresetSelection(after), view)
    : sameValues(before.values, after.values);
}

/**
 * The changes another device made to the presets `recorded` names, by comparing each with the reloaded list, in the
 * order the events arrived. A change to what a preset holds wins over a rename, by the new name. A preset added and
 * deleted within one burst, one this device alone changed, and one whose name and content are as they were, as after a
 * reorder, give none, and so does one the active profile hid when an event about it arrived or hides now, `hidden`, so
 * either order of the preset's event and the profile list that hides it leaves it out. Filters compare as the profile
 * sees them, `view`, so a change only to the conditions on what it hides is none.
 */
export function presetChanges(
  recorded: ReadonlyMap<string, PresetEventRecord>,
  reloaded: readonly ApiPreset[],
  hidden: ProfileHidden | null,
  view?: FilterView
): PresetChange[] {
  const changes: PresetChange[] = [];
  for (const [id, record] of recorded) {
    if (!record.anotherDevice || record.hidden || !showsPreset(hidden, id)) {
      continue;
    }
    const before = record.before;
    const after = findPresetById(reloaded, id);
    if (!before && after) {
      changes.push({ kind: "added", presetKind: after.kind, id, name: after.name });
    } else if (before && !after) {
      changes.push({ kind: "deleted", presetKind: before.kind, id, name: before.name });
    } else if (before && after) {
      if (!holdsSame(before, after, view)) {
        changes.push({ kind: "updated", presetKind: after.kind, id, name: after.name });
      } else if (before.name !== after.name) {
        changes.push({ kind: "renamed", presetKind: after.kind, id, name: before.name, to: after.name });
      }
    }
  }
  return changes;
}

/** The popup of one ordinary change, which names the preset's kind, and whose log leaves its names out. */
function changePopup(change: PresetChange): NotifyRequest {
  const preset = PRESET_KIND_NAMES[change.presetKind];
  const to = change.kind === "renamed" ? ` to "${change.to}"` : "";
  return {
    kind: "devices",
    text: `${preset} "${change.name}" ${change.kind}${to} on another device`,
    key: PRESET_POPUP_KEY,
    logText: `${preset} ${change.kind} on another device`
  };
}

/**
 * The popups for `changes`. A change to the active preset, by `activeId`, that changes what this device plays keeps a
 * popup of its own: an update the applied filter `followed`, or a delete, whose filter stays applied. Every other change,
 * the active preset's rename or its update while its filter shows as modified included, counts into one ordinary popup,
 * which names the one change, or counts two or more. With `ownOnly`, as for a resync, which can't tell which device
 * changed which preset, only the active preset's own popup shows.
 */
export function presetPopups(
  changes: readonly PresetChange[],
  activeId: string | null,
  followed: boolean,
  ownOnly = false
): NotifyRequest[] {
  const active = activeId === null ? undefined : changes.find((change) => change.id === activeId);
  const own = active && ((active.kind === "updated" && followed) || active.kind === "deleted") ? active : undefined;
  const rest = ownOnly ? [] : changes.filter((change) => change !== own);
  const popups: NotifyRequest[] = [];
  if (rest.length === 1) {
    popups.push(changePopup(rest[0]!));
  } else if (rest.length > 1) {
    const text = `${rest.length} presets changed on another device`;
    popups.push({ kind: "devices", text, key: PRESET_POPUP_KEY, logText: text });
  }
  if (own?.kind === "deleted") {
    popups.push({
      kind: "devices",
      text: `Your preset "${own.name}" was deleted on another device. Its filter is still applied.`,
      key: YOUR_PRESET_POPUP_KEY,
      logText: "Your preset was deleted on another device. Its filter is still applied."
    });
  } else if (own) {
    popups.push({
      kind: "devices",
      text: `Your preset "${own.name}" was updated on another device. The library has been updated.`,
      key: YOUR_PRESET_POPUP_KEY,
      logText: "Your preset was updated on another device. The library has been updated."
    });
  }
  return popups;
}

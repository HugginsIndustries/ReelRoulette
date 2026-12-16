import type { NotifyRequest } from "../notifications/notifications";
import { savedChanges, savedChangesPopup, type SavedChangeKind, type SavedEventRecord } from "../saved/savedEvents";
import { showsPreset, type ProfileHidden } from "../profiles/profileVisibility";
import type { ApiPreset } from "../state/appStore";
import { sameValues } from "../state/profileValues";
import { presetFilter, sameFilterSeen, type FilterView } from "./filterStateModel";

/** What a burst of `presetCatalogChanged` events recorded for one preset. */
export type PresetEventRecord = SavedEventRecord<ApiPreset>;

/** A preset another device changed, with the kind of preset it is, `presetKind`. */
export type PresetChange = { presetKind: ApiPreset["kind"]; id: string; name: string } & SavedChangeKind;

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
    ? sameFilterSeen(presetFilter(before), presetFilter(after), view)
    : sameValues(before.values, after.values);
}

/**
 * The changes another device made to the presets `recorded` names, as `savedChanges` tells them. Filters compare as the
 * profile sees them, `view`, so a change only to the conditions on what it hides is none.
 */
export function presetChanges(
  recorded: ReadonlyMap<string, PresetEventRecord>,
  reloaded: readonly ApiPreset[],
  hidden: ProfileHidden | null,
  view?: FilterView
): PresetChange[] {
  return savedChanges(recorded, reloaded, (id) => showsPreset(hidden, id), (before, after) => holdsSame(before, after, view)).map(
    (change): PresetChange =>
      change.kind === "renamed"
        ? { kind: "renamed", presetKind: change.entry.kind, id: change.id, name: change.name, to: change.to }
        : { kind: change.kind, presetKind: change.entry.kind, id: change.id, name: change.name }
  );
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
  const ordinary = savedChangesPopup(rest, (change) => PRESET_KIND_NAMES[change.presetKind], "presets", PRESET_POPUP_KEY);
  const popups: NotifyRequest[] = ordinary ? [ordinary] : [];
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

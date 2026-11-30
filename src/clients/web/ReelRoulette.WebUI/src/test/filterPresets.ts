import { filterHolding, type FilterView, type PresetRow } from "../filter/filterStateModel";
import { mergeLists, planWrites, sameLists, type PresetWritePlan } from "../presets/presetWrites";

/** The shared preset code on filter presets, their filters compared as `view` sees them. */

export function planPresetWrites(saved: readonly PresetRow[], tab: readonly PresetRow[], view?: FilterView): PresetWritePlan<PresetRow> {
  return planWrites(saved, tab, filterHolding(view));
}

export function mergePresetLists(tab: readonly PresetRow[], saved: readonly PresetRow[], server: readonly PresetRow[], view?: FilterView): PresetRow[] {
  return mergeLists(tab, saved, server, filterHolding(view));
}

export function presetListsEqual(a: readonly PresetRow[], b: readonly PresetRow[]): boolean {
  return sameLists(a, b, filterHolding().same);
}

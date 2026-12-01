import { batch } from "@preact/signals";
import type { Library } from "../library/library";
import { retargetTagFilter, type TagSaveStep } from "../library/tagSave";
import type { AppStore } from "../state/appStore";
import type { FilterDialog } from "./filterDialog";
import { cloneFilterState, withRevisedTags } from "./filterStateModel";

/**
 * Renames or removes a renamed or deleted tag in the presets, the applied filter, which is replaced, so the Filters
 * line follows, each profile's default filter, the library's filter, and the Filter tab's unsaved changes, as the
 * server renames or removes it in the presets and in what each profile keeps. The preset dropdown is rebuilt. Other
 * steps change nothing.
 */
export type RetargetFilters = (step: TagSaveStep) => void;

export interface RetargetFiltersOptions {
  store: AppStore;
  /** The library's query, which keeps the filter it shows. */
  library: { session: Pick<Library["session"], "reviseStoredFilter"> };
  /** The Filter tab, whose unsaved changes and presets take the tag. */
  filterDialog: Pick<FilterDialog, "reviseTags">;
}

export function createRetargetFilters({ store, library, filterDialog }: RetargetFiltersOptions): RetargetFilters {
  return (step) => {
    const revise = (selected: string[], excluded: string[]) => retargetTagFilter(selected, excluded, step);
    let presetsChanged = false;
    // Only a filter preset holds a filter, so the other kinds stay as they are.
    const presets = store.presets.peek().map((preset) => {
      const filterState = withRevisedTags(preset.filterState, revise);
      presetsChanged ||= filterState !== null;
      return filterState ? { ...preset, filterState } : preset;
    });
    const applied = cloneFilterState(store.appliedFilter.peek());
    const filterChanged = revise(applied.selectedTags, applied.excludedTags);
    // The presets and each profile's default filter take the tag with the applied filter, so a preset's filter stays
    // its own, and Default stays Default.
    batch(() => {
      if (presetsChanged) {
        store.presets.value = presets;
      }
      store.reviseDefaultFilters(revise);
      if (filterChanged) {
        store.appliedFilter.value = applied;
      }
    });
    library.session.reviseStoredFilter(revise);
    filterDialog.reviseTags(revise);
    if (filterChanged || presetsChanged) {
      store.syncHeaderPresets();
    }
  };
}

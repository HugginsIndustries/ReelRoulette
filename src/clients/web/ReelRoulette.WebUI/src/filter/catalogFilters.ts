import { batch } from "@preact/signals";
import type { Library } from "../library/library";
import type { AppStore, ApiPreset } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import { libraryQueryTagSaveEffect } from "../library/libraryQuerySession";
import type { TagCatalog } from "../tags/tagCatalog";
import { reviseCategoryIds, reviseFilter, tagCatalogChange, type TagCatalogChange } from "../tags/tagCatalogChange";
import { filterStateFromApiObject } from "./filterStateModel";
import type { FilterDialog } from "./filterDialog";

export interface CatalogFiltersOptions {
  store: AppStore;
  connection: Pick<ServerConnection, "on">;
  /** The tag catalog, which gives the catalog the server has after a resync, which may have missed a change. */
  tagCatalog: Pick<TagCatalog, "onResynced">;
  /** The library's query, which keeps the filter it shows, and its loaded tiles, which hold tag ids. */
  library: { session: Pick<Library["session"], "matchQuery" | "reviseStoredFilter" | "applyTagMerges" | "reloadLoaded"> };
  /** The Filter tab, whose unsaved changes, presets, and default filter take the change. */
  filterDialog: Pick<FilterDialog, "reviseFilters">;
}

/**
 * A preset as a catalog change leaves it: a filter preset's filter revised, and a randomization preset's tag spread
 * without the categories the catalog lacks. The same preset when nothing changes, and for a settings preset.
 */
function revisedPreset(preset: ApiPreset, change: TagCatalogChange): ApiPreset {
  if (preset.kind === "filter" && preset.filterState) {
    const filterState = reviseFilter(preset.filterState, change);
    return filterState === preset.filterState ? preset : { ...preset, filterState };
  }
  const ids = preset.kind === "randomization" ? preset.values?.spreadCategoryIds : undefined;
  if (preset.values && Array.isArray(ids) && ids.every((id) => typeof id === "string")) {
    const spreadCategoryIds = reviseCategoryIds(ids, change);
    return spreadCategoryIds === ids ? preset : { ...preset, values: { ...preset.values, spreadCategoryIds: [...spreadCategoryIds] } };
  }
  return preset;
}

/**
 * Keeps what this device holds in step with the server's revision of what it stores on each `tagCatalogChanged`: each
 * merged tag's id moves to the tag it merged into, and the ids of deleted tags and categories go, in the presets, the
 * applied filter, which is replaced, so the Filters line follows, each profile's default filter, the random pick
 * options' tag spread, saved and held, the Filter tab's unsaved changes, presets, and default filter, the library's
 * filter, and its loaded tiles. The server publishes no `presetCatalogChanged` for a tag's merge or delete, so without
 * this the preset dropdown would read as modified, a page on Default would leave it, and the Filter tab's Apply would
 * write the presets back. The preset dropdown is rebuilt when the presets or the applied filter changed. The catalog
 * after a resync, which may have missed a change, drops the ids it lacks the same way.
 *
 * The library loads again when a catalog change leaves its query naming a tag, as this device's own tag save does,
 * since a merge or a move can change what the query's tags match without changing the query, and when a resync's
 * catalog changed its query, the resync having loaded it again already.
 */
export function createCatalogFilters({ store, connection, tagCatalog, library, filterDialog }: CatalogFiltersOptions): void {
  function take(change: TagCatalogChange, resync: boolean): void {
    const before = store.presets.peek();
    const presets = before.map((preset) => revisedPreset(preset, change));
    const presetsChanged = presets.some((preset, index) => preset !== before[index]);
    const applied = store.appliedFilter.peek();
    const appliedAfter = reviseFilter(applied, change);
    // One batch, so what follows any of them sees all of them: a preset's filter stays its own, and Default stays
    // Default.
    batch(() => {
      if (presetsChanged) {
        store.presets.value = presets;
      }
      if (appliedAfter !== applied) {
        store.appliedFilter.value = appliedAfter;
      }
      store.reviseDefaultFilters(change);
      store.reviseRandomOptions(change);
      filterDialog.reviseFilters(change);
    });
    library.session.applyTagMerges(change.merges);
    if (appliedAfter !== applied || presetsChanged) {
      store.syncHeaderPresets();
    }
    const queryChanged = library.session.reviseStoredFilter(change);
    const queryNamesTags = libraryQueryTagSaveEffect(filterStateFromApiObject(library.session.matchQuery().filterState)) === "reload";
    if (queryChanged || (!resync && queryNamesTags)) {
      void library.session.reloadLoaded();
    }
  }

  connection.on("tagCatalogChanged", (payload) => take(tagCatalogChange(payload), false));
  tagCatalog.onResynced((catalog) => take(tagCatalogChange({ ...catalog, merges: [] }), true));
}

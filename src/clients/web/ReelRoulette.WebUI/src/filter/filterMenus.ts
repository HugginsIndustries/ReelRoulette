import { applyChangesFirstReason, presetMenuGroups } from "../presets/presetMenus";
import type { AppStore } from "../state/appStore";
import type { MenuGroups } from "../ui/menuModel";
import type { FilterDialog } from "./filterDialog";
import { SOURCE_OFF_REASON } from "./filterDialogModel";

/**
 * The menus on the Filter tab's preset rows and sources. Each item works as the control it repeats does, with the same
 * confirmations and the same wait for Apply.
 */
export interface FilterMenus {
  /**
   * A preset row's menu: Apply, while the preset isn't the applied filter, then Load into filter and Update from filter,
   * while the tab's filter isn't the preset's, then Edit… and Delete…. Null, for no menu, once the list no longer has it.
   */
  presetGroups(id: string): MenuGroups | null;
  /**
   * A source's menu: Only this source, or null, for no menu, while it is the only enabled source checked. On a source
   * turned off on the server it is disabled, saying so.
   */
  sourceGroups(index: number): MenuGroups | null;
}

export interface FilterMenusOptions {
  filterDialog: Pick<FilterDialog, "view" | "applying" | "loadIntoFilter" | "updateFromFilter" | "editPreset" | "deletePreset" | "onlySource">;
  /** The Library tab's preset dropdown's preset, and its pick, which a row's Apply makes. */
  store: Pick<AppStore, "selectedPresetValue" | "pickHeaderPreset">;
}

export function createFilterMenus({ filterDialog, store }: FilterMenusOptions): FilterMenus {
  return {
    presetGroups(id) {
      const view = filterDialog.view.peek();
      if (!view?.presets.some((preset) => preset.id === id)) {
        return null;
      }
      return presetMenuGroups({
        applying: filterDialog.applying.peek(),
        // The dropdown names the applied filter's preset, starred while the filter differs from it.
        apply:
          store.selectedPresetValue() === id
            ? null
            : {
                icon: "filter_alt",
                pick: () => store.pickHeaderPreset(id),
                disabledReason: view.unsaved ? applyChangesFirstReason("Filter") : null
              },
        holds: "filter",
        own: view.filterPreset === id,
        load: () => filterDialog.loadIntoFilter(id),
        update: () => filterDialog.updateFromFilter(id),
        updateReason: view.updateFromFilterReasons[id] ?? null,
        edit: () => filterDialog.editPreset(id),
        remove: () => void filterDialog.deletePreset(id)
      });
    },

    sourceGroups(index) {
      const view = filterDialog.view.peek();
      const source = view?.sources[index];
      if (!view || !source) {
        return null;
      }
      const enabled = source.isEnabled !== false;
      const checked = view.general.sourceChecked;
      const othersChecked = view.sources.some((other, at) => at !== index && other.isEnabled !== false && checked[at]);
      if (enabled && checked[index] && !othersChecked) {
        return null;
      }
      return [
        [
          {
            label: "Only this source",
            icon: "filter_alt",
            onPick: () => filterDialog.onlySource(index),
            disabledReason: enabled ? null : SOURCE_OFF_REASON
          }
        ]
      ];
    }
  };
}

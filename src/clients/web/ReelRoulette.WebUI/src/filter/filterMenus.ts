import { applyChangesFirstReason, presetMenuGroups } from "../presets/presetMenus";
import type { AppStore } from "../state/appStore";
import { copyNameItem, copyPathItem, type CopyText } from "../ui/copyText";
import type { MenuGroups } from "../ui/menuModel";
import type { FilterDialog } from "./filterDialog";
import { SOURCE_OFF_REASON, sourceName } from "./filterDialogModel";

/**
 * The menus on the Filter tab's preset rows and sources. Each item but the copies works as the control it repeats does,
 * with the same confirmations and the same wait for Apply.
 */
export interface FilterMenus {
  /**
   * A preset row's menu: Apply, while the preset isn't the applied filter, then Load into filter and Update from filter,
   * while the tab's filter isn't the preset's, then Edit…, Copy name, and Delete…. Null, for no menu, once the list no
   * longer has it.
   */
  presetGroups(id: string): MenuGroups | null;
  /**
   * A source's menu: Only this source, while it isn't the only enabled source checked, then Copy name and Copy path. On
   * a source turned off on the server Only this source is disabled, saying so. Null, for no menu, once the list no longer
   * has it.
   */
  sourceGroups(index: number): MenuGroups | null;
}

export interface FilterMenusOptions {
  filterDialog: Pick<FilterDialog, "view" | "applying" | "loadIntoFilter" | "updateFromFilter" | "editPreset" | "deletePreset" | "onlySource">;
  /** The Library tab's preset dropdown's preset, and its pick, which a row's Apply makes. */
  store: Pick<AppStore, "selectedPresetValue" | "pickHeaderPreset">;
  copyText: CopyText;
}

export function createFilterMenus({ filterDialog, store, copyText }: FilterMenusOptions): FilterMenus {
  return {
    presetGroups(id) {
      const view = filterDialog.view.peek();
      const preset = view?.presets.find((candidate) => candidate.id === id);
      if (!view || !preset) {
        return null;
      }
      return presetMenuGroups({
        name: preset.name,
        copyText,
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
      const name = sourceName(source);
      return [
        enabled && checked[index] && !othersChecked
          ? []
          : [
              {
                label: "Only this source",
                icon: "filter_alt",
                onPick: () => filterDialog.onlySource(index),
                disabledReason: enabled ? null : SOURCE_OFF_REASON
              }
            ],
        [copyNameItem(copyText, name), copyPathItem(copyText, source.rootPath ?? "", name)]
      ];
    }
  };
}

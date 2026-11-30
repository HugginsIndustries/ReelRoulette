import type { FilterDialog } from "../filter/filterDialog";
import type { FileLocation } from "../library/fileLocation";
import { basenameFromPath } from "../playback/nowPlaying";
import { copyNameItem, type CopyText } from "../ui/copyText";
import type { MenuGroups, MenuItem } from "../ui/menuModel";
import type { AutoTagFile } from "./autoTagModel";
import type { TagEditor } from "./tagEditor";
import type { TagCategoryRow, TagChipRow } from "./tagEditorModel";

/** Filter by this tag's tooltip while Save hasn't created the tag, or given it its name, yet. */
export const SAVE_TAG_FIRST_REASON = "Save this tag first";

/**
 * The menus on tags: the Tags tab's tags' and categories', the Stats tab's tags', and Auto Tag's file rows'. Each item
 * works as the control it repeats does, with the same confirmations and the same wait for Save or Apply.
 */
export interface TagMenus {
  /** A Tags tab tag's menu: Filter by this tag, while the Filter tab's filter doesn't include the tag, Edit…, Copy name, and Delete…. */
  tagGroups(chip: TagChipRow): MenuGroups;
  /** A Tags tab category's menu: New tag in this category, Edit…, Copy name, and Delete…. Uncategorized's has no Edit… or Delete…. */
  categoryGroups(category: TagCategoryRow): MenuGroups;
  /** A Stats tab tag's menu: Filter by this tag, while the Filter tab's filter doesn't include the tag, then Copy name. */
  statsTagGroups(name: string): MenuGroups;
  /** An Auto Tag file row's menu: Copy path, and Show in File Manager while the server offers it. */
  autoTagFileGroups(file: AutoTagFile): MenuGroups;
}

export interface TagMenusOptions {
  tagEditor: Pick<TagEditor, "editTag" | "deleteTag" | "editCategory" | "deleteCategory" | "newTagIn">;
  filterDialog: Pick<FilterDialog, "includesTag" | "filterByTag">;
  fileLocation: Pick<FileLocation, "menuItems">;
  copyText: CopyText;
}

export function createTagMenus({ tagEditor, filterDialog, fileLocation, copyText }: TagMenusOptions): TagMenus {
  /**
   * Filter by this tag, or nothing while the Filter tab's filter includes the tag. A tag Save hasn't created or renamed
   * yet isn't in the catalog the filter matches against, so it is disabled, saying why, until Save.
   */
  function filterGroup(name: string, saved: boolean): MenuItem[] {
    if (filterDialog.includesTag(name)) {
      return [];
    }
    return [
      {
        label: "Filter by this tag",
        icon: "filter_alt",
        onPick: () => void filterDialog.filterByTag(name),
        disabledReason: saved ? null : SAVE_TAG_FIRST_REASON
      }
    ];
  }

  function editItem(onPick: () => void): MenuItem {
    return { label: "Edit…", icon: "edit_note", onPick };
  }

  function deleteItem(onPick: () => void): MenuItem {
    return { label: "Delete…", icon: "delete", danger: true, onPick };
  }

  return {
    tagGroups(chip) {
      return [
        filterGroup(chip.name, chip.saved),
        [editItem(() => tagEditor.editTag(chip.name))],
        [copyNameItem(copyText, chip.name)],
        [deleteItem(() => void tagEditor.deleteTag(chip.name))]
      ];
    },

    categoryGroups(category) {
      const fixed = category.uncategorized;
      return [
        [{ label: "New tag in this category", icon: "new_label", onPick: () => tagEditor.newTagIn(category.id) }],
        fixed ? [] : [editItem(() => tagEditor.editCategory(category.id))],
        [copyNameItem(copyText, category.name)],
        fixed ? [] : [deleteItem(() => void tagEditor.deleteCategory(category.id))]
      ];
    },

    statsTagGroups(name) {
      // The Stats tab's tags come from the catalog, so they are saved.
      return [filterGroup(name, true), [copyNameItem(copyText, name)]];
    },

    autoTagFileGroups(file) {
      return [fileLocation.menuItems({ itemId: file.itemId, path: file.fullPath, name: basenameFromPath(file.fullPath) }, { withName: false })];
    }
  };
}

import type { FilterDialog } from "../filter/filterDialog";
import type { FileLocation } from "../library/fileLocation";
import { basenameFromPath } from "../playback/nowPlaying";
import { copyNameItem, type CopyText } from "../ui/copyText";
import type { MenuGroups, MenuItem } from "../ui/menuModel";
import type { AutoTagFile } from "./autoTagModel";
import type { TagEditor } from "./tagEditor";
import type { TagCategoryRow, TagChipRow } from "./tagEditorModel";
import type { TagSelection } from "./tagSelection";
import type { TagsEdit } from "./tagsEdit";

/**
 * The menus on tags: the Tags tab's tags' and categories', the Info tab's tags', and Auto Tag's file rows'. Each item
 * works as the control it repeats does, with the same confirmations and the same wait for Save or Apply.
 */
export interface TagMenus {
  /**
   * A Tags tab tag's menu: Select, or Clear selection on a selected tag; Filter by this tag, while the Filter tab's
   * filter doesn't include the tag; Edit…, Copy name, and Delete…. A selected tag's acts on every selected tag, with no
   * Copy name for several, and its filter, its edit's Save, and its confirmed delete end the selection.
   */
  tagGroups(chip: TagChipRow): MenuGroups;
  /**
   * A Tags tab category's menu: Select all tags, while one of its tags isn't selected, New tag in this category, Edit…,
   * Copy name, and Delete…. Uncategorized's has no Edit… or Delete….
   */
  categoryGroups(category: TagCategoryRow): MenuGroups;
  /** An Info tab tag's menu: Filter by this tag, while the Filter tab's filter doesn't include the tag, then Copy name. */
  infoTagGroups(name: string): MenuGroups;
  /** An Auto Tag file row's menu: Copy path, and Show in File Manager while the server offers it. */
  autoTagFileGroups(file: AutoTagFile): MenuGroups;
}

export interface TagMenusOptions {
  tagEditor: Pick<TagEditor, "editTag" | "deleteTags" | "editCategory" | "deleteCategory" | "newTagIn">;
  tagSelection: Pick<TagSelection, "has" | "tags" | "toggle" | "clear" | "selectCategory">;
  tagsEdit: Pick<TagsEdit, "open">;
  filterDialog: Pick<FilterDialog, "includesTags" | "filterByTags">;
  fileLocation: Pick<FileLocation, "menuItems">;
  copyText: CopyText;
}

export function createTagMenus({ tagEditor, tagSelection, tagsEdit, filterDialog, fileLocation, copyText }: TagMenusOptions): TagMenus {
  /**
   * Filter by this tag, or these, or nothing while the Filter tab's filter includes every one. A tag Save hasn't
   * created or renamed yet isn't in the catalog the filter matches against, so it is disabled, saying why, until Save.
   * `onPick` runs as it is picked.
   */
  function filterGroup(tags: readonly Pick<TagChipRow, "name" | "saved">[], onPick?: () => void): MenuItem[] {
    const names = tags.map((tag) => tag.name);
    const which = tags.length === 1 ? "this tag" : "these tags";
    if (filterDialog.includesTags(names)) {
      return [];
    }
    return [
      {
        label: `Filter by ${which}`,
        icon: "filter_alt",
        onPick() {
          onPick?.();
          void filterDialog.filterByTags(names);
        },
        disabledReason: tags.every((tag) => tag.saved) ? null : `Save ${which} first`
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
      const selected = tagSelection.has(chip.name);
      const tags = selected ? tagSelection.tags() : [chip];
      const several = tags.length > 1;
      const endSelection = selected ? tagSelection.clear : undefined;
      return [
        [
          selected
            ? { label: "Clear selection", icon: "deselect", onPick: tagSelection.clear }
            : { label: "Select", icon: "check_circle", onPick: () => tagSelection.toggle(chip.name) }
        ],
        filterGroup(tags, endSelection),
        [editItem(several ? tagsEdit.open : () => tagEditor.editTag(chip.name, endSelection))],
        several ? [] : [copyNameItem(copyText, chip.name)],
        // The deleted tags leave the selection, which ends it.
        [deleteItem(() => void tagEditor.deleteTags(tags.map((tag) => tag.name)))]
      ];
    },

    categoryGroups(category) {
      const fixed = category.uncategorized;
      const allSelected = category.chips.every((tag) => tagSelection.has(tag.name));
      return [
        allSelected ? [] : [{ label: "Select all tags", icon: "select_all", onPick: () => tagSelection.selectCategory(category) }],
        [{ label: "New tag in this category", icon: "new_label", onPick: () => tagEditor.newTagIn(category.id) }],
        fixed ? [] : [editItem(() => tagEditor.editCategory(category.id))],
        [copyNameItem(copyText, category.name)],
        fixed ? [] : [deleteItem(() => void tagEditor.deleteCategory(category.id))]
      ];
    },

    infoTagGroups(name) {
      // The Info tab's tags come from the catalog, so they are saved.
      return [filterGroup([{ name, saved: true }]), [copyNameItem(copyText, name)]];
    },

    autoTagFileGroups(file) {
      return [fileLocation.menuItems({ itemId: file.itemId, path: file.fullPath, name: basenameFromPath(file.fullPath) }, { withName: false })];
    }
  };
}

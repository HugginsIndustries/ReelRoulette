import { createSelection, type Selection } from "../selection/selection";
import type { AppStore } from "../state/appStore";
import type { TagEditor } from "./tagEditor";
import type { TagCategoryRow, TagChipRow } from "./tagEditorModel";

/**
 * The Tags tab's selection: the tags picked, by name, as the tab shows them. It stays while the tab is hidden, and ends
 * as another profile is entered. A tag the tab no longer has under its name, as once it is deleted, renamed, or hidden,
 * leaves it, while one in a collapsed category stays.
 */
export interface TagSelection extends Selection {
  /** The tags picked, in the tab's order. */
  tags(): TagChipRow[];
  /**
   * A click on a tag: Shift adds the range to it, leaving out tags in collapsed categories, and Ctrl, Cmd, or any click
   * while it shows its check toggles it. Otherwise it does nothing.
   */
  click(name: string, keys: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">, showsCheck: boolean): void;
  /** Select all tags, in a category's menu: picks its tags and expands it, so they show. */
  selectCategory(category: TagCategoryRow): void;
}

export interface TagSelectionOptions {
  store: Pick<AppStore, "on">;
  tagEditor: Pick<TagEditor, "view" | "toggleCategory">;
}

export function createTagSelection({ store, tagEditor }: TagSelectionOptions): TagSelection {
  const selection = createSelection();

  function categories(): TagCategoryRow[] {
    return tagEditor.view.peek()?.categories ?? [];
  }

  function allTags(): TagChipRow[] {
    return categories().flatMap((category) => category.chips);
  }

  tagEditor.view.subscribe(() => {
    if (selection.active.peek()) {
      const names = new Set(allTags().map((tag) => tag.name));
      selection.remove(selection.ids().filter((name) => !names.has(name)));
    }
  });
  store.on("profileSwitched", selection.clear);

  return {
    ...selection,
    // Two tags show one name while a rename that merges them is held, which is one row.
    tags: () => allTags().filter((tag, index, all) => selection.has(tag.name) && all.findIndex((each) => each.name === tag.name) === index),

    click(name, keys, showsCheck) {
      if (keys.shiftKey) {
        const shown = categories().filter((category) => !category.collapsed);
        selection.addRange(name, shown.flatMap((category) => category.chips.map((tag) => tag.name)));
      } else if (keys.ctrlKey || keys.metaKey || showsCheck) {
        selection.toggle(name);
      }
    },

    selectCategory(category) {
      if (category.collapsed) {
        tagEditor.toggleCategory(category.id);
      }
      selection.addAll(category.chips.map((tag) => tag.name));
    }
  };
}

import { createSelection, type Selection } from "../selection/selection";
import type { AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import type { TagEditor } from "./tagEditor";
import type { TagCategoryRow, TagChipRow } from "./tagEditorModel";

/**
 * The Tags tab's selection: the tags picked, by id, as the tab shows them. It stays while the tab is hidden, and ends
 * as another profile is entered. A tag merged into another, on any device, gives its place to that tag, and a tag the
 * tab no longer shows, as once it is deleted or hidden, leaves it, while one in a collapsed category stays.
 */
export interface TagSelection extends Selection {
  /** The tags picked, in the tab's order. */
  tags(): TagChipRow[];
  /**
   * A click on a tag: Shift adds the range to it, leaving out tags in collapsed categories, and Ctrl, Cmd, or any click
   * while it shows its check toggles it. Otherwise it does nothing.
   */
  click(id: string, keys: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">, showsCheck: boolean): void;
  /** Select all tags, in a category's menu: picks its tags and expands it, so they show. */
  selectCategory(category: TagCategoryRow): void;
}

export interface TagSelectionOptions {
  store: Pick<AppStore, "on">;
  tagEditor: Pick<TagEditor, "view" | "toggleCategory">;
  connection: Pick<ServerConnection, "on">;
}

export function createTagSelection({ store, tagEditor, connection }: TagSelectionOptions): TagSelection {
  const selection = createSelection();

  function categories(): TagCategoryRow[] {
    return tagEditor.view.peek()?.categories ?? [];
  }

  function allTags(): TagChipRow[] {
    return categories().flatMap((category) => category.chips);
  }

  tagEditor.view.subscribe(() => {
    if (selection.active.peek()) {
      const ids = new Set(allTags().map((tag) => tag.id));
      selection.remove(selection.ids().filter((id) => !ids.has(id)));
    }
  });
  connection.on("tagCatalogChanged", ({ merges }) => {
    const merged = merges.filter((merge) => selection.has(merge.fromId));
    if (merged.length > 0) {
      selection.remove(merged.map((merge) => merge.fromId));
      selection.addAll(merged.map((merge) => merge.intoId));
    }
  });
  store.on("profileSwitched", selection.clear);

  return {
    ...selection,
    tags: () => allTags().filter((tag) => selection.has(tag.id)),

    click(id, keys, showsCheck) {
      if (keys.shiftKey) {
        const shown = categories().filter((category) => !category.collapsed);
        selection.addRange(id, shown.flatMap((category) => category.chips.map((tag) => tag.id)));
      } else if (keys.ctrlKey || keys.metaKey || showsCheck) {
        selection.toggle(id);
      }
    },

    selectCategory(category) {
      if (category.collapsed) {
        tagEditor.toggleCategory(category.id);
      }
      selection.addAll(category.chips.map((tag) => tag.id));
    }
  };
}

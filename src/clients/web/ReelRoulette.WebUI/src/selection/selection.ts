import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { MenuItem } from "../ui/menuModel";

/** The selection check's class, on what a list can select, and the class it and its host take while selected. */
export const SELECT_CHECK_CLASS = "select-check";
export const SELECTED_CLASS = "is-selected";

/** Clear selection, in the selection bars and their menus, and on the Info tab's Selected file. */
export const CLEAR_SELECTION = { label: "Clear selection", icon: "deselect" };
/** Why Selected file's Clear selection is disabled. */
export const NOTHING_SELECTED_REASON = "Nothing selected";

/** How many are selected, out of how many there are when that is known, with the numbers grouped. */
export function formatSelectionCount(selectedCount: number, totalCount: number | null): string {
  const selected = selectedCount.toLocaleString();
  return totalCount === null ? `${selected} selected` : `${selected} / ${totalCount.toLocaleString()} selected`;
}

/** Select, first in a menu that acts on one thing alone, such as a tile's: it picks it, starting selection if it is off. */
export function selectMenuItem(selection: Selection, id: string): MenuItem {
  return {
    label: "Select",
    icon: "check_circle",
    onPick() {
      if (!selection.has(id)) {
        selection.toggle(id);
      }
    }
  };
}

/** A click on something a grid can select, such as a Library tile or a queue tile, and whether it landed on its check. */
export interface SelectClick {
  onCheck: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/**
 * What a click on `id` does to `selection`: Shift picks the range to it in `order`'s order, and a click on its check,
 * Ctrl or Cmd, or any click while selecting picks it or takes it out. Returns false for a click that selects nothing,
 * which plays what it landed on.
 */
export function selectOnClick(selection: Selection, id: string, click: SelectClick, order: () => readonly string[]): boolean {
  if (click.shiftKey) {
    selection.addRange(id, order());
  } else if (click.onCheck || click.ctrlKey || click.metaKey || selection.active.peek()) {
    selection.toggle(id);
  } else {
    return false;
  }
  return true;
}

/**
 * A selection of what a list shows, by id, such as the Library tab's items or the Tags tab's tags, with the one
 * Shift+click adds a range from. Selection is on while anything is picked, so taking out the last one ends it.
 */
export interface Selection {
  /** Selection is on. */
  readonly active: ReadonlySignal<boolean>;
  /** How many are picked. */
  readonly count: ReadonlySignal<number>;
  /** Changes with every change to what is picked, for what shows it. */
  readonly version: ReadonlySignal<number>;
  has(id: string): boolean;
  /** The ids picked. */
  ids(): string[];
  /** Picks `id`, or takes it out when it is picked, and starts a range from it. */
  toggle(id: string): void;
  /**
   * Picks only `id`, taking out every other one in the same change, so what follows the selection never sees it end,
   * and starts a range from it.
   */
  only(id: string): void;
  /**
   * Picks every one of `order` from where the last range started to `id`, or only `id` when that one isn't in `order`
   * or there is none, and starts the next range from `id`.
   */
  addRange(id: string, order: readonly string[]): void;
  /** Picks every one of `ids`, leaving where a range starts. */
  addAll(ids: readonly string[]): void;
  /** Takes out every one of `ids`, as when they are deleted. */
  remove(ids: readonly string[]): void;
  /** Ends selection, taking out every one. */
  clear(): void;
}

export function createSelection(): Selection {
  const picked = new Set<string>();
  const version = signal(0);
  const active = signal(false);
  const count = computed(() => {
    version.value;
    return picked.size;
  });
  let anchor: string | null = null;

  function changed(): void {
    if (picked.size === 0) {
      anchor = null;
    }
    active.value = picked.size > 0;
    version.value++;
  }

  return {
    active,
    count,
    version,
    has: (id) => picked.has(id),
    ids: () => [...picked],

    toggle(id) {
      if (!picked.delete(id)) {
        picked.add(id);
      }
      anchor = id;
      changed();
    },

    only(id) {
      picked.clear();
      picked.add(id);
      anchor = id;
      changed();
    },

    addRange(id, order) {
      const from = anchor === null ? -1 : order.indexOf(anchor);
      const to = order.indexOf(id);
      if (from >= 0 && to >= 0) {
        for (let index = Math.min(from, to); index <= Math.max(from, to); index++) {
          picked.add(order[index]!);
        }
      } else {
        picked.add(id);
      }
      anchor = id;
      changed();
    },

    addAll(ids) {
      for (const id of ids) {
        picked.add(id);
      }
      changed();
    },

    remove(ids) {
      const before = picked.size;
      for (const id of ids) {
        picked.delete(id);
      }
      if (picked.size !== before) {
        changed();
      }
    },

    clear() {
      if (picked.size > 0) {
        picked.clear();
        changed();
      }
    }
  };
}

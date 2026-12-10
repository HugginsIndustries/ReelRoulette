import { signal, type ReadonlySignal } from "@preact/signals";
import { createSelection, type Selection } from "../selection/selection";

/** Clear selection, in the Library's selection bar and on the Info tab's Selected file. */
export const CLEAR_SELECTION = { label: "Clear selection", icon: "deselect" };
/** Why Selected file's Clear selection is disabled. */
export const NOTHING_SELECTED_REASON = "Nothing selected";

/** The Library tab's selection: the items picked, by id, and whether the Selection actions menu is open. */
export interface LibrarySelection extends Selection {
  /** The Selection actions menu is open, which it isn't once selection ends. */
  readonly menuOpen: ReadonlySignal<boolean>;
  /** Opens the Selection actions menu, while selection is on. */
  openMenu(): void;
  closeMenu(): void;
}

export function createLibrarySelection(): LibrarySelection {
  const selection = createSelection();
  const menuOpen = signal(false);
  selection.active.subscribe((active) => {
    if (!active) {
      menuOpen.value = false;
    }
  });
  return {
    ...selection,
    menuOpen,

    openMenu() {
      menuOpen.value = selection.active.peek();
    },

    closeMenu() {
      menuOpen.value = false;
    }
  };
}

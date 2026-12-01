import { describe, expect, it } from "vitest";
import { createLibrarySelection } from "../library/librarySelection";

describe("library selection", () => {
  it("clearing closes the menu", () => {
    const selection = createLibrarySelection();
    selection.toggle("b");
    selection.openMenu();
    expect(selection.menuOpen.value).toBe(true);

    selection.clear();
    expect([selection.active.value, selection.menuOpen.value]).toEqual([false, false]);
  });

  it("opens the menu only while selecting, and taking out the last tile closes it", () => {
    const selection = createLibrarySelection();
    selection.openMenu();
    expect(selection.menuOpen.value).toBe(false);

    selection.toggle("a");
    selection.openMenu();
    expect(selection.menuOpen.value).toBe(true);
    selection.closeMenu();
    expect(selection.menuOpen.value).toBe(false);
    selection.openMenu();
    selection.toggle("a");
    expect(selection.menuOpen.value).toBe(false);
  });
});

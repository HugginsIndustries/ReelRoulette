// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { TileGridRowLayout } from "../grid/tileGridLayout";
import { createTileGridRows, type TileGridModel } from "../grid/tileGridRows";
import { MENU_RING_CLASS } from "../ui/menuModel";

/** A queue entry as the grid sees one: its key, and the item it holds. */
interface Entry {
  key: number;
  itemId: string;
}

const model: TileGridModel<Entry> = {
  keyOf: (entry) => String(entry.key),
  aspectOf: () => 1,
  viewOf: (entry, tileWidth, tileHeight) => ({
    tileWidth,
    tileHeight,
    name: entry.itemId,
    imageUrl: null,
    isFavorite: false,
    isBlacklisted: false,
    resumeShare: null
  }),
  keyAttribute: "key"
};

/** One row holding `entries`, each 100 px square. */
function oneRow(entries: readonly Entry[]): TileGridRowLayout[] {
  return [
    {
      tiles: entries.map((_, itemIndex) => ({ tileWidth: 100, tileHeight: 100, itemIndex })),
      startItemIndex: 0,
      endItemIndexExclusive: entries.length,
      rowHeight: 100,
      gap: 2
    }
  ];
}

describe("the grid's rows", () => {
  it("keep each entry of an item queued twice its own tile element, playing mark, ring, and selection", () => {
    const container = document.createElement("div");
    const rows = createTileGridRows(container, model);
    const first = { key: 1, itemId: "item-a" };
    const second = { key: 2, itemId: "item-a" };
    const other = { key: 3, itemId: "item-b" };
    rows.show(oneRow([first, second, other]), 0, 1, [first, second, other]);
    const elements = () => new Map(rows.shownTiles().map((shown) => [shown.key, shown.element]));
    const before = elements();

    // The copies swap places, so each tile moves with its own entry.
    rows.show(oneRow([second, first, other]), 0, 1, [second, first, other]);
    expect([elements().get("1"), elements().get("2")]).toEqual([before.get("1"), before.get("2")]);

    rows.setPlayingKey("2");
    rows.setMenuKey("1");
    rows.setSelection((key) => key === "2");
    const marks = (key: string) => {
      const element = elements().get(key)!;
      return [element.classList.contains("is-playing"), element.classList.contains(MENU_RING_CLASS), element.querySelector(".select-check")!.classList.contains("is-selected")];
    };
    expect([marks("1"), marks("2")]).toEqual([
      [false, true, false],
      [true, false, true]
    ]);
  });
});

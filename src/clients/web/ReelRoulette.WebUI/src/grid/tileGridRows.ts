import type { TileGridRowLayout } from "./tileGridLayout";
import { createGridTile, type GridKeyAttribute, type GridTile, type GridTileView } from "./tileGridTile";

/** What a grid's tiles are, each made from one of its items: how they're told apart, their shapes, and what they show. */
export interface TileGridModel<T> {
  /**
   * The item's tile's key, which the tile keeps and the grid marks it by: a Library item's id, or a queue entry's key,
   * since an item can be queued twice.
   */
  keyOf(item: T): string;
  /** The item's tile's shape: its width over its height. */
  aspectOf(item: T): number;
  /** What the item's tile shows at its size. */
  viewOf(item: T, tileWidth: number, tileHeight: number): GridTileView;
  /** The data attribute the tiles keep their keys in. */
  keyAttribute: GridKeyAttribute;
  /**
   * Whether the item only holds a gap in its row, as where a dragged tile would land, so the grid never keeps the view on
   * it as the tiles change.
   */
  isPlaceholder?(item: T): boolean;
}

/** The grid's rows in view, kept while they stay in view, with each tile moved into whichever row holds it. */
export interface TileGridRows<T> {
  /**
   * Shows rows `first` to `end` (exclusive) of `rows`, laid out from `items`. A row shown before keeps its element and a
   * tile shown before keeps its element and image, found by its key, moved to its new place and changed only where it
   * differs, so tiles already showing neither flicker nor load again. Only rows and tiles coming into view are created.
   */
  show(rows: readonly TileGridRowLayout[], first: number, end: number, items: readonly T[]): void;
  /** Marks the playing tile, by its key, or none, on the tiles shown and on those created later. */
  setPlayingKey(key: string | null): void;
  /** Marks the tile a menu acts on alone, by its key, or none, on the tiles shown and on those created later. */
  setMenuKey(key: string | null): void;
  /** Marks the selected tiles, by their keys, as `isSelected` says, on the tiles shown and on those shown later. */
  setSelection(isSelected: (key: string) => boolean): void;
  /** The tiles shown, in layout order. */
  shownTiles(): readonly ShownTile[];
  clear(): void;
}

/** A tile shown, with its key, its row's index in the layout, and its place in that row. */
export interface ShownTile {
  key: string;
  element: HTMLElement;
  row: number;
  slot: number;
}

/**
 * Puts `children` in `parent` in order, removing any other children first, so the children that stay in order aren't
 * moved and only those out of place are.
 */
function placeChildren(parent: HTMLElement, children: readonly HTMLElement[]): void {
  const wanted = new Set<Element>(children);
  for (const child of Array.from(parent.children)) {
    if (!wanted.has(child)) {
      child.remove();
    }
  }
  children.forEach((child, index) => {
    const current = parent.children[index] ?? null;
    if (current !== child) {
      parent.insertBefore(child, current);
    }
  });
}

interface ShownRow {
  element: HTMLElement;
  height: number;
}

export function createTileGridRows<T>(container: HTMLElement, model: TileGridModel<T>): TileGridRows<T> {
  /** By the row's index in the layout. */
  let shownRows = new Map<number, ShownRow>();
  /**
   * By key. A Library item loaded twice, as when the library changes between two pages, has a tile for each place it
   * shows in, taken in order.
   */
  let shownTiles = new Map<string, GridTile[]>();
  let shownList: ShownTile[] = [];
  let playingKey: string | null = null;
  let menuKey: string | null = null;
  let isSelected: (key: string) => boolean = () => false;

  function show(rows: readonly TileGridRowLayout[], first: number, end: number, items: readonly T[]): void {
    const nextRows = new Map<number, ShownRow>();
    const nextTiles = new Map<string, GridTile[]>();
    const nextList: ShownTile[] = [];
    const rowElements: HTMLElement[] = [];

    for (let index = first; index < end; index++) {
      const layout = rows[index];
      if (!layout) {
        continue;
      }
      let row = shownRows.get(index);
      if (!row) {
        const element = document.createElement("div");
        element.className = "tile-grid-row";
        row = { element, height: Number.NaN };
      }
      if (row.height !== layout.rowHeight) {
        row.element.style.height = `${layout.rowHeight}px`;
        row.height = layout.rowHeight;
      }

      const tileElements: HTMLElement[] = [];
      layout.tiles.forEach((tileLayout, slot) => {
        const item = items[tileLayout.itemIndex];
        if (item === undefined) {
          return;
        }
        const key = model.keyOf(item);
        const view = model.viewOf(item, tileLayout.tileWidth, tileLayout.tileHeight);
        let tile = shownTiles.get(key)?.shift();
        if (tile) {
          tile.update(view);
          tile.setSelected(isSelected(key));
        } else {
          tile = createGridTile(key, view, key === playingKey, isSelected(key), model.keyAttribute);
          if (key === menuKey) {
            tile.setMenuTarget(true);
          }
        }
        const sameKey = nextTiles.get(key);
        if (sameKey) {
          sameKey.push(tile);
        } else {
          nextTiles.set(key, [tile]);
        }
        tileElements.push(tile.element);
        nextList.push({ key, element: tile.element, row: index, slot });
      });
      placeChildren(row.element, tileElements);
      nextRows.set(index, row);
      rowElements.push(row.element);
    }

    placeChildren(container, rowElements);
    shownRows = nextRows;
    shownTiles = nextTiles;
    shownList = nextList;
  }

  /** Changes the tiles shown with `key`, if any. */
  function eachTile(key: string | null, change: (tile: GridTile) => void): void {
    if (key === null) {
      return;
    }
    for (const tile of shownTiles.get(key) ?? []) {
      change(tile);
    }
  }

  // Changes only the tiles that start or stop playing.
  function setPlayingKey(key: string | null): void {
    if (key === playingKey) {
      return;
    }
    eachTile(playingKey, (tile) => tile.setPlaying(false));
    playingKey = key;
    eachTile(key, (tile) => tile.setPlaying(true));
  }

  // Changes only the tiles that gain or lose the mark.
  function setMenuKey(key: string | null): void {
    if (key === menuKey) {
      return;
    }
    eachTile(menuKey, (tile) => tile.setMenuTarget(false));
    menuKey = key;
    eachTile(key, (tile) => tile.setMenuTarget(true));
  }

  // Changes only the tiles whose mark differs.
  function setSelection(next: (key: string) => boolean): void {
    isSelected = next;
    for (const [key, tiles] of shownTiles) {
      const selected = next(key);
      for (const tile of tiles) {
        tile.setSelected(selected);
      }
    }
  }

  function clear(): void {
    container.replaceChildren();
    shownRows = new Map();
    shownTiles = new Map();
    shownList = [];
  }

  return {
    show,
    setPlayingKey,
    setMenuKey,
    setSelection,
    shownTiles: () => shownList,
    clear
  };
}

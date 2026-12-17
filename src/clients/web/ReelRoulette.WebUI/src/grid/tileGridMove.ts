import { getTileLeftOffsets } from "./tileGridLayout";
import { findRowIndexForItem, type TileGridVirtualizerState } from "./tileGridVirtualizer";
import { TILE_MOVE_EASING, TILE_MOVE_MS } from "./tileGridZoom";

/** A tile's box on the screen. */
export interface TileBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Whether `box` shows in `view`. */
export function overlaps(box: TileBox, view: TileBox): boolean {
  return (
    box.top + box.height > view.top &&
    box.top < view.top + view.height &&
    box.left + box.width > view.left &&
    box.left < view.left + view.width
  );
}

/**
 * Where tiles of the layout `state` are on the screen, worked out from the layout rather than measured, with the
 * layout's top-left corner at `left` and `top` on the screen and the layout shown at `scale`, each tile found by its row
 * and its place in it. Each row's tiles' distances from its left edge are worked out once.
 */
export function layoutBoxes(
  state: TileGridVirtualizerState,
  left: number,
  top: number,
  scale: number
): (row: number, slot: number) => TileBox {
  const leftsByRow = new Map<number, number[]>();
  return (rowIndex, slot) => {
    const row = state.rows[rowIndex]!;
    let lefts = leftsByRow.get(rowIndex);
    if (!lefts) {
      lefts = getTileLeftOffsets(row);
      leftsByRow.set(rowIndex, lefts);
    }
    const tile = row.tiles[slot]!;
    return {
      left: left + scale * lefts[slot]!,
      top: top + scale * state.offsetIndex.rowTopOffsets[rowIndex]!,
      width: scale * tile.tileWidth,
      height: scale * tile.tileHeight
    };
  };
}

/** Where the tile of the item at `itemIndex` is in the layout `state`, as `boxAt` places its tiles, or null for none. */
export function itemBox(
  state: TileGridVirtualizerState,
  boxAt: (row: number, slot: number) => TileBox,
  itemIndex: number
): TileBox | null {
  const row = findRowIndexForItem(state.rows, itemIndex);
  return row < 0 ? null : boxAt(row, itemIndex - state.rows[row]!.startItemIndex);
}

/** The tiles' moves under way, as a zoom's settle or a queue change starts them, so the next one can finish them first. */
export interface TileMoves {
  /** Moves `element`, laid out at `to`, from `from` to its place, its content scaled with it, in 220 ms. */
  move(element: HTMLElement, from: TileBox, to: TileBox): void;
  /** Fades `element` in where it's laid out, as for a tile with no place to move from. */
  fadeIn(element: HTMLElement): void;
  /** Ends every move at its end, each tile showing where it's laid out at once. */
  finish(): void;
}

export function createTileMoves(): TileMoves {
  let moves: Animation[] = [];
  return {
    move(element, from, to) {
      const moved = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
      moves.push(
        element.animate(
          [
            { transformOrigin: "0 0", transform: moved },
            { transformOrigin: "0 0", transform: "none" }
          ],
          { duration: TILE_MOVE_MS, easing: TILE_MOVE_EASING }
        )
      );
    },
    fadeIn(element) {
      moves.push(element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TILE_MOVE_MS, easing: "ease-out" }));
    },
    finish() {
      for (const move of moves) {
        move.finish();
      }
      moves = [];
    }
  };
}

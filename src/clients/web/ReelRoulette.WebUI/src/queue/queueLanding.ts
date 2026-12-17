import type { TileGridPlanRow, TileGridPoint } from "../grid/tileGridController";

/**
 * How far past a tile's midpoint the pointer goes, as a share of the tile's width, before a dragged tile's landing moves
 * across it, so the gap that opens under the pointer, which slides the tiles, can't chase it back and forth.
 */
export const LANDING_DEAD_ZONE = 0.1;

/** The row of `rows` whose band holds `y`: from its top to the next row's top, the first for above it, the last for below. */
function rowAt(rows: readonly TileGridPlanRow[], y: number): TileGridPlanRow {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (rows[middle]!.top <= y) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return rows[low]!;
}

/**
 * Where a dragged tile would land among the tiles laid out as `rows`, the grid's layout without the gap or the dragged
 * tiles, for the pointer at `point` in the grid's content: the index of the item it would land before, or the count of
 * items for the end. The row under the pointer holds it, and along that row it lands past each tile whose midpoint the
 * pointer has crossed. While the landing it last answered, `previous`, is in that row, the pointer crosses a midpoint
 * by `LANDING_DEAD_ZONE` of the tile's width before it moves.
 */
export function landingSlot(rows: readonly TileGridPlanRow[], point: TileGridPoint, previous: number | null): number {
  if (rows.length === 0) {
    return 0;
  }
  const row = rowAt(rows, point.y);
  const midpoints = row.tiles.map((tile) => tile.left + tile.width / 2);
  let crossed = 0;
  while (crossed < midpoints.length && point.x >= midpoints[crossed]!) {
    crossed++;
  }
  const slot = row.first + crossed;
  const kept = previous === null ? -1 : previous - row.first;
  if (kept < 0 || kept > row.tiles.length || kept === crossed) {
    return slot;
  }
  // The landing kept spans from the midpoint before it to the one after it, each widened by the dead zone.
  const from = kept > 0 ? midpoints[kept - 1]! - LANDING_DEAD_ZONE * row.tiles[kept - 1]!.width : -Infinity;
  const to = kept < row.tiles.length ? midpoints[kept]! + LANDING_DEAD_ZONE * row.tiles[kept]!.width : Infinity;
  return point.x >= from && point.x < to ? previous! : slot;
}

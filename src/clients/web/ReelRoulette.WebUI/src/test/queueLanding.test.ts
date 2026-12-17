import { describe, expect, it } from "vitest";
import type { TileGridPlanRow } from "../grid/tileGridController";
import { landingSlot } from "../queue/queueLanding";

/** Two rows of 100 px tiles, 4 px apart: three in the first, from item 0, and two in the second, from item 3. */
const ROWS: TileGridPlanRow[] = [
  { top: 0, height: 100, first: 0, tiles: [0, 104, 208].map((left) => ({ left, width: 100 })) },
  { top: 104, height: 100, first: 3, tiles: [0, 104].map((left) => ({ left, width: 100 })) }
];

describe("a dragged tile's landing", () => {
  it("is in the row under the pointer, past each tile whose midpoint it crossed, the band below a row counting as that row's", () => {
    expect([
      landingSlot(ROWS, { x: 10, y: 50 }, null),
      landingSlot(ROWS, { x: 60, y: 50 }, null),
      landingSlot(ROWS, { x: 300, y: 102 }, null),
      landingSlot(ROWS, { x: 100, y: 150 }, null),
      landingSlot(ROWS, { x: 500, y: 150 }, null)
    ]).toEqual([0, 1, 3, 4, 5]);
  });

  it("takes the first row for a pointer above the rows and the last for one below them, and the start for no rows", () => {
    expect([landingSlot(ROWS, { x: 60, y: -40 }, null), landingSlot(ROWS, { x: 60, y: 900 }, null), landingSlot([], { x: 0, y: 0 }, null)]).toEqual([1, 4, 0]);
  });

  it("keeps its landing until the pointer crosses a midpoint by a tenth of that tile's width", () => {
    // The second tile's midpoint is at 154, so the landing before it holds to 164, and the one after it from 144.
    expect([landingSlot(ROWS, { x: 163, y: 50 }, 1), landingSlot(ROWS, { x: 165, y: 50 }, 1)]).toEqual([1, 2]);
    expect([landingSlot(ROWS, { x: 145, y: 50 }, 2), landingSlot(ROWS, { x: 143, y: 50 }, 2)]).toEqual([2, 1]);
  });

  it("moves at once to another row, keeping nothing there", () => {
    expect(landingSlot(ROWS, { x: 45, y: 150 }, 1)).toBe(3);
  });
});

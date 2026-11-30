import { describe, expect, it } from "vitest";
import { COLUMN_GAP, COLUMN_MIN_WIDTH, defaultColumns, dropInto, dropTarget, mergeSavedColumns, placeColumns, slotsFor } from "../admin/adminColumns";

describe("admin columns", () => {
  it("fits as many columns of at least the least width as the width allows, stretched to fill it", () => {
    for (const [width, count] of [
      [1950, 5],
      [1230, 3],
      [770, 2],
      [740, 2],
      [731, 1],
      [340, 1]
    ] as const) {
      const slots = slotsFor(width);
      expect([width, slots.lefts.length]).toEqual([width, count]);
      expect(slots.width).toBeGreaterThanOrEqual(Math.min(COLUMN_MIN_WIDTH, width));
      // The first column at the left margin, the last at the right, a gap between each.
      expect(slots.lefts[0]).toBe(0);
      expect(slots.lefts.at(-1)! + slots.width).toBeCloseTo(width);
      slots.lefts.slice(1).forEach((left, i) => expect(left - (slots.lefts[i]! + slots.width)).toBeCloseTo(COLUMN_GAP));
    }
  });

  it("puts each card, in order, into the shortest column so far, the leftmost of equals", () => {
    const heights: Record<string, number> = { server: 300, web: 500, control: 280, refresh: 340, extra: 100 };
    // After the first three, the third column is the shortest, so Library refresh goes there, and then the first.
    expect(defaultColumns(["server", "web", "control", "refresh", "extra"], 3, (key) => heights[key]!)).toEqual([
      ["server", "extra"],
      ["web"],
      ["control", "refresh"]
    ]);
    expect(defaultColumns(["server", "web", "control", "refresh"], 2, (key) => heights[key]!)).toEqual([
      ["server", "control"],
      ["web", "refresh"]
    ]);
    // Equal columns take the leftmost.
    expect(defaultColumns(["a", "b", "c"], 2, () => 100)).toEqual([["a", "c"], ["b"]]);
  });

  it("makes no more columns than there are cards, and one on a phone", () => {
    expect(defaultColumns(["server", "web"], 5, () => 100)).toEqual([["server"], ["web"]]);
    expect(defaultColumns(["server", "web", "control"], 1, () => 100)).toEqual([["server", "web", "control"]]);
  });

  it("places each card under the one before it in its column, at its column's left edge and width", () => {
    const slots = slotsFor(770);
    const heights: Record<string, number> = { a: 200, b: 100, c: 300 };
    const placed = placeColumns([["a", "b"], ["c"]], slots, (key) => heights[key]!);
    expect(placed.spots.get("a")).toEqual({ left: 0, top: 0, width: slots.width });
    expect(placed.spots.get("b")).toEqual({ left: 0, top: 200 + COLUMN_GAP, width: slots.width });
    expect(placed.spots.get("c")).toEqual({ left: slots.lefts[1], top: 0, width: slots.width });
    expect(placed.height).toBe(200 + COLUMN_GAP + 100);
  });

  it("wraps columns that don't fit, whole, to a new row under the tallest column above", () => {
    const slots = slotsFor(770);
    const heights: Record<string, number> = { a: 200, b: 500, c: 100 };
    const placed = placeColumns([["a"], ["b"], ["c"]], slots, (key) => heights[key]!);
    expect(placed.spots.get("c")).toEqual({ left: 0, top: 500 + COLUMN_GAP, width: slots.width });
    expect(placed.height).toBe(500 + COLUMN_GAP + 100);
  });

  it("leaves room in one column for a dragged card, moving only that column's cards below it", () => {
    const slots = slotsFor(770);
    const heights: Record<string, number> = { a: 200, b: 100, c: 300 };
    const placed = placeColumns([["a", "b"], ["c"]], slots, (key) => heights[key]!, { column: 0, index: 1, height: 50 });
    expect(placed.spots.get("a")!.top).toBe(0);
    expect(placed.spots.get("b")!.top).toBe(200 + COLUMN_GAP + 50 + COLUMN_GAP);
    expect(placed.spots.get("c")!.top).toBe(0);
    expect(placed.rows[0]!.columns[0]!.space).toEqual({ left: 0, top: 200 + COLUMN_GAP, height: 50 });
  });
});

describe("admin saved columns", () => {
  const ORDER = ["server", "web", "control", "refresh"];

  it("keeps the user's columns, dropping cards it doesn't have, repeats, and columns left empty", () => {
    expect(mergeSavedColumns([["web", "server"], ["gone"], ["control", "web"], ["refresh"]], ORDER)).toEqual([["web", "server"], ["control"], ["refresh"]]);
  });

  it("puts a card the saved columns don't name right after the card before it in the default order, or at the top of the first column", () => {
    expect(mergeSavedColumns([["control"], ["server"]], ORDER)).toEqual([["control", "refresh"], ["server", "web"]]);
    expect(mergeSavedColumns([["web"], ["refresh"]], ORDER)).toEqual([["server", "web", "control"], ["refresh"]]);
  });

  it("reads nothing usable as no saved layout", () => {
    for (const saved of [null, undefined, "columns", [["gone"]], [], [["server"], "web"]]) expect(mergeSavedColumns(saved, ORDER)).toBeNull();
  });
});

describe("admin drop targets", () => {
  const slots = slotsFor(1130); // Three columns, at 0, 380.67, and 761.33, each 368.67 wide.
  const heights: Record<string, number> = { a: 200, b: 200, c: 200, d: 200, e: 200 };
  const placed = placeColumns([["a", "b"], ["c"], ["d", "e"]], slots, (key) => heights[key]!);
  const target = (x: number, y: number) => dropTarget(placed, slots, x, y);

  it("lands in the column under the pointer, above the first card whose middle is below it", () => {
    expect(target(180, 50)).toEqual({ kind: "into", column: 0, index: 0 });
    expect(target(180, 150)).toEqual({ kind: "into", column: 0, index: 1 });
    expect(target(180, 400)).toEqual({ kind: "into", column: 0, index: 2 });
    expect(target(560, 100)).toEqual({ kind: "into", column: 1, index: 0 });
    expect(target(950, 330)).toEqual({ kind: "into", column: 2, index: 2 });
  });

  it("makes a new column near a column's side, or past the last column", () => {
    expect(target(10, 100)).toEqual({ kind: "new", at: 0, row: 0, slot: 0 });
    expect(target(370, 100)).toEqual({ kind: "new", at: 1, row: 0, slot: 1 });
    expect(target(740, 100)).toEqual({ kind: "new", at: 2, row: 0, slot: 2 });
    expect(target(1120, 100)).toEqual({ kind: "new", at: 3, row: 0, slot: 3 });
    // An empty slot past the last column.
    const two = placeColumns([["a"], ["c"]], slots, (key) => heights[key]!);
    expect(dropTarget(two, slots, 900, 50)).toEqual({ kind: "new", at: 2, row: 0, slot: 2 });
  });

  it("takes a card into whichever of a phone's stacked columns the pointer is over", () => {
    const phone = slotsFor(340);
    const stacked = placeColumns([["a", "b"], ["c"]], phone, (key) => heights[key]!);
    expect(dropTarget(stacked, phone, 170, 150)).toEqual({ kind: "into", column: 0, index: 1 });
    expect(dropTarget(stacked, phone, 170, 450)).toEqual({ kind: "into", column: 1, index: 0 });
  });

  it("drops a card into a column or a new one, leaving out a column the drag emptied", () => {
    expect(dropInto([[], ["web"], ["control"]], "server", { kind: "into", column: 1, index: 1 })).toEqual([["web", "server"], ["control"]]);
    expect(dropInto([["server"], [], ["control"]], "web", { kind: "new", at: 1, row: 0, slot: 1 })).toEqual([["server"], ["web"], ["control"]]);
  });
});

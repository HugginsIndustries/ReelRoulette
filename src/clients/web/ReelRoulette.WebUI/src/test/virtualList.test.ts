import { describe, expect, it } from "vitest";
import { rowOffsets, rowRange } from "../ui/virtualList";

const even = rowOffsets(Array.from({ length: 100 }, () => 50));

describe("a virtual list's rows", () => {
  it("sit after the heights of the rows before them", () => {
    expect(rowOffsets([56, 112, 88])).toEqual([0, 56, 168, 256]);
    expect(rowOffsets([])).toEqual([0]);
  });

  it("render the rows in its viewport and the overscan on each side, within the list", () => {
    expect(rowRange(even, 0, 200, 3)).toEqual({ start: 0, end: 7 });
    expect(rowRange(even, 1000, 200, 3)).toEqual({ start: 17, end: 27 });
    expect(rowRange(even, 25, 200, 3)).toEqual({ start: 0, end: 8 });
    expect(rowRange(even, 4800, 200, 3)).toEqual({ start: 93, end: 100 });
  });

  it("render the rows in its viewport past rows of other heights, from the row its top is in to the last its bottom reaches", () => {
    // Rows at 0, 56, 168, 256, 312, 424, 480, 536, 592, and 648, the list ending at 704.
    const mixed = rowOffsets([56, 112, 88, 56, 112, 56, 56, 56, 56, 56]);
    expect(rowRange(mixed, 200, 150, 1)).toEqual({ start: 1, end: 6 });
    expect(rowRange(mixed, 256, 168, 0)).toEqual({ start: 3, end: 5 });
    expect(rowRange(mixed, 600, 150, 1)).toEqual({ start: 7, end: 10 });
  });

  it("render only the overscan before its viewport is measured, nothing for an empty list, and the last rows past its end", () => {
    expect(rowRange(even, 0, 0, 3)).toEqual({ start: 0, end: 3 });
    expect(rowRange(rowOffsets([]), 0, 600, 3)).toEqual({ start: 0, end: 0 });
    expect(rowRange(rowOffsets(Array.from({ length: 10 }, () => 50)), 9000, 600, 3)).toEqual({ start: 7, end: 10 });
  });
});

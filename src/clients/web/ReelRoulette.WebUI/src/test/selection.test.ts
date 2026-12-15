import { describe, expect, it } from "vitest";
import { createSelection, formatSelectionCount } from "../selection/selection";

const ORDER = ["a", "b", "c", "d", "e", "f"];

describe("selection", () => {
  it("starts with one picked, takes it out again, and ends when the last one goes", () => {
    const selection = createSelection();
    expect([selection.active.value, selection.count.value]).toEqual([false, 0]);

    selection.toggle("b");
    selection.toggle("d");
    expect([selection.active.value, selection.count.value, selection.ids()]).toEqual([true, 2, ["b", "d"]]);
    expect([selection.has("b"), selection.has("c")]).toEqual([true, false]);

    selection.toggle("b");
    expect([selection.active.value, selection.ids()]).toEqual([true, ["d"]]);
    selection.toggle("d");
    expect([selection.active.value, selection.count.value]).toEqual([false, 0]);
  });

  it("adds a range from the last one clicked to the one clicked, in either direction, picked or not", () => {
    const selection = createSelection();
    selection.toggle("b");
    selection.addRange("e", ORDER);
    expect(selection.ids().sort()).toEqual(["b", "c", "d", "e"]);

    // Taking one out starts the next range from it, which picks it again.
    selection.toggle("d");
    selection.addRange("a", ORDER);
    expect(selection.ids().sort()).toEqual(["a", "b", "c", "d", "e"]);

    // The range just added starts the next one.
    selection.addRange("f", ORDER);
    expect(selection.ids().sort()).toEqual(ORDER);
  });

  it("adds only the one clicked when there is no last one, or it isn't in the order", () => {
    const selection = createSelection();
    selection.addRange("c", ORDER);
    expect([selection.active.value, selection.ids()]).toEqual([true, ["c"]]);

    selection.toggle("z");
    selection.addRange("e", ORDER);
    expect(selection.ids().sort()).toEqual(["c", "e", "z"]);
  });

  it("adds all, leaving where the next range starts, and starts selecting", () => {
    const selection = createSelection();
    selection.addAll(["a", "b"]);
    expect([selection.active.value, selection.ids()]).toEqual([true, ["a", "b"]]);
    selection.clear();

    selection.toggle("b");
    selection.addAll(["e", "f", "b"]);
    expect(selection.ids().sort()).toEqual(["b", "e", "f"]);
    selection.addRange("d", ORDER);
    expect(selection.ids().sort()).toEqual(["b", "c", "d", "e", "f"]);
  });

  it("drops the ones removed, and ends when none are left", () => {
    const selection = createSelection();
    selection.toggle("a");
    selection.toggle("b");
    const version = selection.version.value;

    selection.remove(["x"]);
    expect(selection.version.value).toBe(version);
    selection.remove(["a"]);
    expect([selection.active.value, selection.ids()]).toEqual([true, ["b"]]);
    selection.remove(["b", "c"]);
    expect([selection.active.value, selection.count.value]).toEqual([false, 0]);
  });

  it("picks only one in a single change that never ends selection, and starts the next range from it", () => {
    const selection = createSelection();
    selection.toggle("a");
    selection.toggle("f");
    const seen: boolean[] = [];
    selection.active.subscribe((active) => seen.push(active));
    const version = selection.version.value;

    selection.only("c");
    expect([selection.ids(), selection.version.value - version, seen]).toEqual([["c"], 1, [true]]);
    selection.addRange("e", ORDER);
    expect(selection.ids().sort()).toEqual(["c", "d", "e"]);

    selection.clear();
    selection.only("b");
    expect([selection.active.value, selection.ids()]).toEqual([true, ["b"]]);
  });

  it("clearing ends selection, and forgets where a range starts", () => {
    const selection = createSelection();
    selection.toggle("b");
    selection.clear();
    expect([selection.active.value, selection.count.value]).toEqual([false, 0]);
    selection.addRange("e", ORDER);
    expect(selection.ids()).toEqual(["e"]);
  });
});

describe("formatSelectionCount", () => {
  it("reads the count as selected / total with grouped numbers, or only the selected while no total is known", () => {
    expect(formatSelectionCount(15, 615)).toBe("15 / 615 selected");
    expect(formatSelectionCount(1234, 49466)).toBe(`${(1234).toLocaleString()} / ${(49466).toLocaleString()} selected`);
    expect(formatSelectionCount(3, null)).toBe("3 selected");
  });
});

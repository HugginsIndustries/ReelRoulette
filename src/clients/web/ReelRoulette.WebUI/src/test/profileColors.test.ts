import { describe, expect, it, vi } from "vitest";
import { DISTINCT_COLOR, letterColor, oklab, randomProfileColor, readColor } from "../profiles/profileColors";

/** A random source that gives each color in turn, as `Math.random` would to land on it. */
function giving(...colors: string[]): () => number {
  let next = 0;
  return () => parseInt(colors[next++].slice(1), 16) / 0x1000000;
}

function distance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

describe("reading a color", () => {
  it("takes #rgb or #rrggbb, with or without the #, in any case, as lower-case #rrggbb", () => {
    expect(readColor("#ef7f22")).toBe("#ef7f22");
    expect(readColor("EF7F22")).toBe("#ef7f22");
    expect(readColor("#AbC")).toBe("#aabbcc");
    expect(readColor("f0f")).toBe("#ff00ff");
    expect(readColor("  #3e7bfa ")).toBe("#3e7bfa");
  });

  it("reads nothing from an empty field or one that isn't a hex color", () => {
    for (const text of ["", "#", "#ef7f2", "#ef7f222", "ggg", "##abc", "rgb(1, 2, 3)"]) {
      expect(readColor(text)).toBeNull();
    }
  });
});

describe("a profile circle's letter", () => {
  it("is dark on the brand orange and yellow, and white on blue and violet", () => {
    expect(letterColor("#ef7f22")).toBe("#1a1a1a");
    expect(letterColor("#f5c518")).toBe("#1a1a1a");
    expect(letterColor("#3e7bfa")).toBe("#ffffff");
    expect(letterColor("#8e4ec6")).toBe("#ffffff");
  });

  it("is white while white reaches 3:1 contrast on the color, and dark from just past it", () => {
    expect(letterColor("#949494")).toBe("#ffffff");
    expect(letterColor("#959595")).toBe("#1a1a1a");
  });
});

describe("a random profile color", () => {
  it("takes the first color it tries that is far enough from every color it avoids", () => {
    const avoid = ["#ef7f22", "#3e7bfa"];
    const random = vi.fn(giving("#ef7f23", "#3e7bfb", "#000000", "#ffffff"));
    const color = randomProfileColor(avoid, random);
    expect(color).toBe("#000000");
    expect(random).toHaveBeenCalledTimes(3);
    for (const avoided of avoid) {
      expect(distance(color, avoided)).toBeGreaterThanOrEqual(DISTINCT_COLOR);
    }
  });

  it("takes the most distinct of its 20 tries when none is far enough", () => {
    const offsets = [1, 5, 3, 9, 2, 4, 6, 30, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    const random = vi.fn(giving(...offsets.map((offset) => `#8080${(0x80 + offset).toString(16)}`)));
    expect(randomProfileColor(["#808080"], random)).toBe("#80809e");
    expect(random).toHaveBeenCalledTimes(20);
  });

  it("can be any hex value", () => {
    expect(randomProfileColor([], () => 0)).toBe("#000000");
    expect(randomProfileColor([], () => 15 / 0x1000000)).toBe("#00000f");
    expect(randomProfileColor([], () => 0.99999999)).toBe("#ffffff");
  });
});

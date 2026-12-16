import { describe, expect, it } from "vitest";
import { keepInside, placeAtPoint, placeUnder, type Room } from "../ui/placement";

const WINDOW: Room = { left: 0, top: 0, right: 1024, bottom: 768 };
const MENU = { width: 240, height: 300 };

describe("placement inside the window", () => {
  it("keeps a box 8 px inside, moving it as little as it takes", () => {
    expect(keepInside(100, 200, 0, 1024)).toBe(100);
    expect(keepInside(900, 200, 0, 1024)).toBe(816);
    expect(keepInside(2, 200, 0, 1024)).toBe(8);
    // Longer than the room, it starts at the margin.
    expect(keepInside(100, 1100, 0, 1024)).toBe(8);
  });

  it("opens a menu below and to the right of the point", () => {
    expect(placeAtPoint({ x: 100, y: 120 }, MENU, WINDOW)).toEqual({ left: 100, top: 120 });
  });

  it("opens it on the point's other side along a side where it would cross the window's edge", () => {
    expect(placeAtPoint({ x: 1000, y: 120 }, MENU, WINDOW)).toEqual({ left: 760, top: 120 });
    expect(placeAtPoint({ x: 100, y: 700 }, MENU, WINDOW)).toEqual({ left: 100, top: 400 });
    expect(placeAtPoint({ x: 1000, y: 700 }, MENU, WINDOW)).toEqual({ left: 760, top: 400 });
    // Exactly 8 px from the edge still fits.
    expect(placeAtPoint({ x: 776, y: 460 }, MENU, WINDOW)).toEqual({ left: 776, top: 460 });
  });

  it("keeps it inside where neither side of the point has room", () => {
    expect(placeAtPoint({ x: 200, y: 200 }, MENU, { left: 0, top: 0, right: 300, bottom: 400 })).toEqual({ left: 8, top: 8 });
  });

  it("keeps a menu and a list out of the safe-area insets, as of a camera cutout, a home indicator, and a status bar", () => {
    // A phone on its side in fullscreen: a cutout 47 px wide at the left, the home indicator 21 px tall at the bottom.
    const phone: Room = { left: 47, top: 0, right: 844, bottom: 390 - 21 };
    expect([placeAtPoint({ x: 20, y: 10 }, MENU, phone), placeAtPoint({ x: 400, y: 310 }, { width: 240, height: 60 }, phone)]).toEqual([
      { left: 55, top: 10 },
      { left: 400, top: 250 }
    ]);
    expect(placeUnder({ left: 30, right: 60, bottom: 50 }, 300, phone, "left")).toEqual({ left: 55, top: 56, maxHeight: 301 });
    // An iPad's installed app: the status bar 24 px tall at the top, the home indicator 20 px tall at the bottom.
    const iPad: Room = { left: 0, top: 24, right: 1024, bottom: 1366 - 20 };
    expect([placeAtPoint({ x: 100, y: 5 }, MENU, iPad), placeUnder({ left: 10, right: 40, bottom: 1000 }, 300, iPad, "left")]).toEqual([
      { left: 100, top: 32 },
      { left: 10, top: 1006, maxHeight: 328 }
    ]);
  });
});

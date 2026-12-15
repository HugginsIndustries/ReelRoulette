import { describe, expect, it } from "vitest";
import type { PlaybackItem } from "../state/appStore";
import { centeredScrollTop, openingScrollTop, queueRows } from "../queue/queueTab";
import type { QueueEntry, ThumbnailSize } from "../state/playQueue";
import { rowOffsets } from "../ui/virtualList";

function entries(count: number): QueueEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    key: index + 10,
    item: { itemId: `item-${index}`, fileName: `clip ${index}.mp4` } as PlaybackItem,
    thumbnailVersion: null
  }));
}

const states = (index: number, playing: boolean) => queueRows(entries(4), index, playing).map((row) => row.state);

describe("the Queue tab's rows", () => {
  it("mark the entries before the playing one played, and those after it still to play", () => {
    expect(states(1, true)).toEqual(["played", "playing", "upcoming", "upcoming"]);
  });

  it("with nothing playing, mark the entry last played played too, or every entry still to play before any has played", () => {
    expect(states(1, false)).toEqual(["played", "played", "upcoming", "upcoming"]);
    expect(states(-1, false)).toEqual(["upcoming", "upcoming", "upcoming", "upcoming"]);
  });

  it("open with the row before the playing one at the list's top, or the first row at the top", () => {
    const offsets = rowOffsets([56, 112, 88, 56, 56, 56]);
    expect([openingScrollTop(offsets, 5), openingScrollTop(offsets, 1), openingScrollTop(offsets, 0)]).toEqual([312, 0, 0]);
  });

  it("center the playing row in the list's visible height, as near as the list's ends let it", () => {
    // Rows at 0, 56, 168, 256, 312, and 368, 424 px in all.
    const offsets = rowOffsets([56, 112, 88, 56, 56, 56]);
    expect([centeredScrollTop(offsets, 2, 100), centeredScrollTop(offsets, 0, 100), centeredScrollTop(offsets, 5, 100), centeredScrollTop(offsets, 3, 600)]).toEqual([
      162, 0, 324, 0
    ]);
  });

  it("are as tall as their thumbnails, each 72 px wide and as tall as its picture's shape makes it, from 40 px to 96 px", () => {
    const sized = (size: ThumbnailSize | undefined) => {
      const [row] = queueRows([{ ...entries(1)[0]!, ...(size ? { thumbnailSize: size } : {}) }], -1, false);
      return [row!.thumbnailHeight, row!.height];
    };
    expect({
      portrait: sized({ width: 1080, height: 1920 }),
      square: sized({ width: 640, height: 640 }),
      widescreen: sized({ width: 1920, height: 1080 }),
      tallerThanWidescreen: sized({ width: 1440, height: 1080 }),
      widerThanWidescreen: sized({ width: 2560, height: 1080 }),
      unknown: sized(undefined)
    }).toEqual({
      portrait: [96, 112],
      square: [72, 88],
      widescreen: [40, 56],
      tallerThanWidescreen: [54, 70],
      widerThanWidescreen: [40, 56],
      unknown: [40, 56]
    });
  });
});

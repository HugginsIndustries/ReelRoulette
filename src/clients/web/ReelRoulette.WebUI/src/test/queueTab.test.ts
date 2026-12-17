import { describe, expect, it } from "vitest";
import type { TileGridRowPlace } from "../grid/tileGridController";
import type { PlaybackItem } from "../state/appStore";
import { centeredScrollTop, entryImageUrl, openingScrollTop, queueTileModel } from "../queue/queueGrid";
import { queueTiles } from "../queue/queueTab";
import type { QueueEntry } from "../state/playQueue";

const API = "http://server";

function entries(count: number): QueueEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    key: index + 10,
    item: { itemId: `item-${index}`, fileName: `clip ${index}.mp4`, mediaType: "video" } as PlaybackItem,
    thumbnailVersion: null
  }));
}

const played = (index: number, playing: boolean) => queueTiles(entries(4), index, playing, 0).map((tile) => tile.played);

describe("the Queue tab's tiles", () => {
  it("mark the entries before the playing one played, and with nothing playing, the entry last played too", () => {
    expect([played(1, true), played(1, false), played(-1, false)]).toEqual([
      [true, false, false, false],
      [true, true, false, false],
      [false, false, false, false]
    ]);
  });

  it("are keyed by their entry, so an item queued twice gets two tiles", () => {
    const [first] = entries(1);
    const model = queueTileModel(API, () => false);
    const keys = queueTiles([first!, { ...first!, key: 99 }], -1, false, 0).map((tile) => model.keyOf(tile));
    expect(keys).toEqual(["10", "99"]);
  });

  it("show a movie's poster in place of its thumbnail while Show movie posters is on, shaped by the poster, and else its thumbnail, shaped by it", () => {
    const widescreen = { ...entries(1)[0]!, thumbnailVersion: "t1", thumbnailSize: { width: 1920, height: 1080 } };
    const shown = (entry: QueueEntry, showPosters: boolean) => {
      const [tile] = queueTiles([entry], -1, false, 0);
      const model = queueTileModel(API, () => showPosters);
      return [entryImageUrl(API, entry, showPosters), Math.round(model.aspectOf(tile!) * 100) / 100];
    };
    const movie = { ...widescreen, poster: { version: "p1", width: 500, height: 750 } };
    expect({
      on: shown(movie, true),
      off: shown(movie, false),
      noPoster: shown({ ...widescreen, poster: null }, true)
    }).toEqual({
      on: [`${API}/api/poster/item-0?v=p1`, 0.67],
      off: [`${API}/api/thumbnail/item-0?v=t1`, 1.78],
      noPoster: [`${API}/api/thumbnail/item-0?v=t1`, 1.78]
    });
  });

  it("ask for no thumbnail an entry's library read said it has none of, and for one not yet known to exist", () => {
    const [entry] = entries(1);
    expect([entryImageUrl(API, { ...entry!, hasThumbnail: false }, false), entryImageUrl(API, entry!, false)]).toEqual([
      null,
      `${API}/api/thumbnail/item-0`
    ]);
  });
});

describe("the Queue tab's grid", () => {
  const place = (top: number, height: number, previousTop: number): TileGridRowPlace => ({ top, height, previousTop, extent: 1000, viewHeight: 300 });

  it("centers a row's middle in the view, as near as the grid's ends let it", () => {
    expect([centeredScrollTop(place(400, 160, 238)), centeredScrollTop(place(0, 160, 0)), centeredScrollTop(place(900, 100, 738))]).toEqual([330, 0, 700]);
    expect(centeredScrollTop({ ...place(100, 160, 0), extent: 200 })).toBe(0);
  });

  it("opens with the row before the playing one at the top", () => {
    expect([openingScrollTop(place(400, 160, 238)), openingScrollTop(place(0, 160, 0))]).toEqual([238, 0]);
  });
});

import { describe, expect, it } from "vitest";
import { projectionItemOf } from "../library/libraryProjectionModel";
import {
  duplicateKeys,
  EMPTY_QUEUE,
  keepingIndexEntry,
  moveEntries,
  placeIndex,
  queuedFromLibrary,
  queueRoom,
  picturesOf,
  stepTarget,
  withRoom,
  wrapTarget,
  type QueueEntry,
  type QueueState
} from "../state/playQueue";
import { testItemResponse } from "./contractFixtures";

describe("queuedFromLibrary", () => {
  it("queues an item the Library read with the details a play and its row need, and its thumbnail's version, whether it has one, and its size", () => {
    const read = projectionItemOf(
      testItemResponse({
        id: "item-7",
        fullPath: "/media/clip.mp4",
        fileName: "clip.mp4",
        mediaType: 1,
        durationSeconds: 12,
        integratedLoudness: -18,
        peakDb: -1,
        isFavorite: true,
        rating: 4.5,
        title: "A clip",
        hasThumbnail: true,
        thumbnailVersion: "v9",
        thumbnailWidth: 1080,
        thumbnailHeight: 1920,
        posterVersion: "p9",
        posterWidth: 500,
        posterHeight: 750
      })
    );

    expect(queuedFromLibrary(read)).toEqual({
      item: {
        id: "/media/clip.mp4",
        itemId: "item-7",
        fileName: "clip.mp4",
        title: "A clip",
        mediaType: "photo",
        durationSeconds: 12,
        integratedLoudness: -18,
        peakDb: -1,
        isFavorite: true,
        isBlacklisted: false,
        rating: 4.5,
        resumePosition: null
      },
      thumbnailVersion: "v9",
      hasThumbnail: true,
      thumbnailSize: { width: 1080, height: 1920 },
      poster: { version: "p9", width: 500, height: 750 }
    });
    expect(queuedFromLibrary(projectionItemOf(testItemResponse({ id: "item-8" }))).item).not.toHaveProperty("title");
  });
});

describe("picturesOf", () => {
  it("keeps a thumbnail's size only for an item that has one and whose size the catalog holds, and a movie's poster or none", () => {
    const read = (fields: Parameters<typeof testItemResponse>[0]) => picturesOf(projectionItemOf(testItemResponse(fields)));
    expect([
      read({ hasThumbnail: true, thumbnailVersion: "v1", thumbnailWidth: 640, thumbnailHeight: 360 }),
      read({ hasThumbnail: true, thumbnailVersion: "v2" }),
      read({ hasThumbnail: false, thumbnailWidth: 640, thumbnailHeight: 360 }),
      read({ hasThumbnail: true, thumbnailVersion: "v3", posterVersion: "p3", posterWidth: 500, posterHeight: 750 })
    ]).toEqual([
      { thumbnailVersion: "v1", hasThumbnail: true, poster: null, thumbnailSize: { width: 640, height: 360 } },
      { thumbnailVersion: "v2", hasThumbnail: true, poster: null },
      { thumbnailVersion: null, hasThumbnail: false, poster: null },
      { thumbnailVersion: "v3", hasThumbnail: true, poster: { version: "p3", width: 500, height: 750 } }
    ]);
  });
});

describe("moveEntries", () => {
  const queue = (ids: string[], index: number): QueueState => ({
    entries: ids.map((id, key) => ({ key, item: { itemId: id } }) as unknown as QueueEntry),
    index
  });
  const ids = (state: QueueState) => [state.entries.map((entry) => entry.item.itemId), state.index];

  const move = (state: QueueState, keys: number[], to: number) => ids(moveEntries(state, new Set(keys), to));

  it("moves an entry to a place within the queue, the index staying with the entry it marks", () => {
    expect(move(queue(["a", "b", "c"], 0), [0], 9)).toEqual([["b", "c", "a"], 2]);
    expect(move(queue(["a", "b", "c"], 2), [1], -3)).toEqual([["b", "a", "c"], 2]);
    expect(move(queue(["a", "b", "c"], -1), [2], 0)).toEqual([["c", "a", "b"], -1]);
    expect(move(queue(["a", "b"], 1), [7], 0)).toEqual([["a", "b"], 1]);
  });

  it("moves several entries as one block in their queue order, placed after as many of the others as `to` says", () => {
    expect(move(queue(["a", "b", "c", "d", "e"], 2), [3, 0], 2)).toEqual([["b", "c", "a", "d", "e"], 1]);
    expect(move(queue(["a", "b", "c", "d", "e"], 2), [4, 1], 0)).toEqual([["b", "e", "a", "c", "d"], 3]);
    expect(move(queue(["a", "b", "c", "d", "e"], 1), [1, 2], 9)).toEqual([["a", "d", "e", "b", "c"], 3]);
  });
});

describe("placeIndex", () => {
  const queue = (keys: number[], index: number): QueueState => ({
    entries: keys.map((key) => ({ key, item: { itemId: `item-${key}` } }) as unknown as QueueEntry),
    index
  });

  it("puts next right after the index, so at the front of a queue that hasn't started, and the end after the last entry", () => {
    expect([placeIndex(queue([4, 5, 6], 1), "next"), placeIndex(queue([4, 5, 6], -1), "next"), placeIndex(queue([4, 5, 6], 1), "end")]).toEqual([2, 0, 3]);
    expect([placeIndex(EMPTY_QUEUE, "next"), placeIndex(EMPTY_QUEUE, "end")]).toEqual([0, 0]);
  });

  it("puts a place before an entry at that entry's index, and before an entry no longer queued at the front, where entries leave", () => {
    expect([placeIndex(queue([4, 5, 6], 1), { before: 4 }), placeIndex(queue([4, 5, 6], 1), { before: 6 })]).toEqual([0, 2]);
    expect(placeIndex(queue([4, 5, 6], 1), { before: 3 })).toBe(0);
  });
});

describe("stepping past the queue's ends", () => {
  const queue = (length: number, index: number): QueueState => ({
    entries: Array.from({ length }, (_, key) => ({ key, item: { itemId: `item-${key}` } }) as unknown as QueueEntry),
    index
  });

  it("wraps forward to the first entry, and back to the last once the queue has started, with nowhere to go in an empty queue", () => {
    expect([wrapTarget(queue(3, 2), 1), wrapTarget(queue(3, 0), -1), wrapTarget(queue(3, -1), 1), wrapTarget(queue(3, -1), -1)]).toEqual([0, 2, 0, null]);
    expect([wrapTarget(EMPTY_QUEUE, 1), wrapTarget(EMPTY_QUEUE, -1)]).toEqual([null, null]);
  });

  it("steps within the queue whether it wraps or not, and past its ends only when it wraps", () => {
    expect([stepTarget(queue(3, 1), 1, true, true), stepTarget(queue(3, 1), -1, true, true)]).toEqual([2, 0]);
    expect([stepTarget(queue(3, 2), 1, true, false), stepTarget(queue(3, 0), -1, true, false)]).toEqual([null, null]);
    expect([stepTarget(queue(3, 2), 1, true, true), stepTarget(queue(3, 0), -1, true, true)]).toEqual([0, 2]);
    // A queue not started, as Stop leaves it, plays its first entry forward and has nothing before it.
    expect([stepTarget(queue(3, -1), 1, false, true), stepTarget(queue(3, -1), -1, false, true)]).toEqual([0, null]);
  });
});

describe("keepingIndexEntry", () => {
  /** Entries of the items `ids`, keyed from `firstKey` on. */
  const entries = (ids: string[], firstKey: number) => ids.map((id, at) => ({ key: firstKey + at, item: { itemId: id } }) as unknown as QueueEntry);
  const queue = (ids: string[], index: number): QueueState => ({ entries: entries(ids, 0), index });
  /** The new entries' items, the kept entry's marked by its key, and the index. */
  const kept = (state: QueueState | null) => state && [state.entries.map((entry) => (entry.key < 100 ? `${entry.item.itemId}#${entry.key}` : entry.item.itemId)), state.index];

  it("keeps the entry at the index in place of its item's copy among the new entries", () => {
    expect(kept(keepingIndexEntry(queue(["a", "b", "c"], 1), entries(["c", "b", "d"], 100)))).toEqual([["c", "b#1", "d"], 1]);
  });

  it("puts it at its item's copy of the same count, or the last copy when the new entries hold fewer", () => {
    expect(kept(keepingIndexEntry(queue(["a", "x", "a"], 2), entries(["a", "b", "a", "a"], 100)))).toEqual([["a", "b", "a#2", "a"], 2]);
    expect(kept(keepingIndexEntry(queue(["a", "a", "a"], 2), entries(["b", "a", "a"], 100)))).toEqual([["b", "a", "a#2"], 2]);
    expect(kept(keepingIndexEntry(queue(["a", "a"], 0), entries(["a", "a"], 100)))).toEqual([["a#0", "a"], 0]);
  });

  it("is null when the new entries don't hold its item, or the index marks no entry", () => {
    expect(keepingIndexEntry(queue(["a", "b"], 1), entries(["a", "c"], 100))).toBeNull();
    expect(keepingIndexEntry(queue(["a", "b"], -1), entries(["a", "b"], 100))).toBeNull();
  });
});

describe("duplicateKeys", () => {
  const entries = (ids: string[]) => ids.map((id, key) => ({ key, item: { itemId: id } }) as unknown as QueueEntry);

  it("names each copy of a file after its first, in queue order, and none while every file is queued once", () => {
    expect(duplicateKeys(entries(["a", "b", "a", "c", "b", "a"]), null)).toEqual([2, 4, 5]);
    expect(duplicateKeys(entries(["a", "b", "c"]), null)).toEqual([]);
  });

  it("keeps the playing entry as its file's copy wherever it sits, so its earlier copies are duplicates too", () => {
    expect(duplicateKeys(entries(["a", "b", "a", "c", "a"]), 2)).toEqual([0, 4]);
    expect(duplicateKeys(entries(["a", "b", "b"]), 0)).toEqual([2]);
  });
});

describe("the queue's limit", () => {
  const LIMIT = 20;
  /** A queue of `count` entries, as many as `LIMIT` unless given, whose index is `index`. */
  const queue = (index: number, count = LIMIT): QueueState => ({
    entries: Array.from({ length: count }, (_, key) => ({ key, item: { itemId: `i${key}` } }) as unknown as QueueEntry),
    index
  });
  const shape = (state: QueueState) => [state.entries.length, state.entries[0]?.item.itemId, state.index];

  it("has room for what the limit leaves, and with Drop oldest, for the played entries before the index too", () => {
    expect([queueRoom(EMPTY_QUEUE, false, LIMIT), queueRoom(EMPTY_QUEUE, true, LIMIT)]).toEqual([LIMIT, LIMIT]);
    expect([queueRoom(queue(5), false, LIMIT), queueRoom(queue(5), true, LIMIT)]).toEqual([0, 5]);
    expect(queueRoom(queue(-1), true, LIMIT)).toBe(0);
    expect(queueRoom(queue(3, 10), true, LIMIT)).toBe(LIMIT - 10 + 3);
  });

  it("makes room by dropping as few of the oldest played entries as joining needs, the index moving with its entry, and none from the index on", () => {
    expect(shape(withRoom(queue(5), 2, LIMIT))).toEqual([LIMIT - 2, "i2", 3]);
    expect(shape(withRoom(queue(5), 9, LIMIT))).toEqual([LIMIT - 5, "i5", 0]);
    const roomy = queue(3, 10);
    expect(withRoom(roomy, 4, LIMIT)).toBe(roomy);
    const unplayed = queue(-1);
    expect(withRoom(unplayed, 1, LIMIT)).toBe(unplayed);
  });

  it("has no room in a queue past a limit lowered under it, but the played entries that can drop, which drop down to the limit with what joins", () => {
    expect([queueRoom(queue(5, 30), false, LIMIT), queueRoom(queue(5, 30), true, LIMIT), queueRoom(queue(25, 30), true, LIMIT)]).toEqual([-10, -5, 15]);
    expect(shape(withRoom(queue(25, 30), 1, LIMIT))).toEqual([LIMIT - 1, "i11", 14]);
  });
});


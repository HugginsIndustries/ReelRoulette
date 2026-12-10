import { describe, expect, it } from "vitest";
import { NO_METADATA } from "../library/itemMetadata";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import {
  applyItemMetadataChanged,
  applyItemRatingChanged,
  applyItemStateChanged,
  applyPlaybackRecorded,
  applyResumePositionChanged,
  findProjectionItem,
  indexProjectionItems
} from "../library/libraryProjectionSync";

function item(overrides: Partial<LibraryProjectionItem> = {}): LibraryProjectionItem {
  return {
    id: "i1",
    sourceId: "s1",
    fileName: "clip.mp4",
    fullPath: "/media/videos/clip.mp4",
    relativePath: "videos/clip.mp4",
    playCount: 0,
    lastPlayedUtcMs: null,
    dateAddedUtcMs: null,
    dateCreatedUtcMs: null,
    durationSeconds: 120,
    mediaType: "video",
    isFavorite: false,
    isBlacklisted: false,
    hasAudio: null,
    integratedLoudness: null,
    peakDb: null,
    rating: null,
    tagIds: [],
    metadata: NO_METADATA,
    hasThumbnail: false,
    thumbnailVersion: null,
    thumbnailWidth: null,
    thumbnailHeight: null,
    poster: null,
    resumePosition: null,
    ...overrides
  };
}

/** A `playbackRecorded` event's fields that name no client or session, for an item's first play. */
const FIRST_PLAY = { clientId: null, sessionId: null, previousLastPlayedUtc: null };

describe("libraryProjectionSync", () => {
  it("findProjectionItem matches by item id", () => {
    const items = [item({ id: "abc" }), item({ id: "def", fileName: "other.mp4" })];
    expect(findProjectionItem(indexProjectionItems(items), "def")?.fileName).toBe("other.mp4");
    expect(findProjectionItem(indexProjectionItems(items), " def ")?.fileName).toBe("other.mp4");
  });

  it("findProjectionItem does not match a path", () => {
    const index = indexProjectionItems([item({ fullPath: "/media/videos/clip.mp4" })]);
    expect(findProjectionItem(index, "/media/videos/clip.mp4")).toBeNull();
    expect(findProjectionItem(index, null)).toBeNull();
  });

  it("applies favorite, rating, and playback to the item with that id when two paths differ only in case", () => {
    const items = [
      item({ id: "id-upper", fileName: "Clip.mp4", fullPath: "/media/Clip.mp4" }),
      item({ id: "id-lower", fileName: "clip.mp4", fullPath: "/media/clip.mp4" })
    ];
    const index = indexProjectionItems(items);

    applyItemStateChanged(index, { itemId: "id-lower", isFavorite: true, isBlacklisted: false, previousIsFavorite: false, previousIsBlacklisted: false });
    applyItemRatingChanged(index, { itemId: "id-lower", rating: 4, previousRating: null });
    applyPlaybackRecorded(index, { ...FIRST_PLAY, itemId: "id-lower", playCount: 3, lastPlayedUtc: "2024-06-01T00:00:00.000Z" });

    expect(items.map((entry) => entry.isFavorite)).toEqual([false, true]);
    expect(items.map((entry) => entry.rating)).toEqual([null, 4]);
    expect(items.map((entry) => entry.playCount)).toEqual([0, 3]);
  });

  it("applyItemMetadataChanged puts both fields on the tile, saying whether any changed", () => {
    const items = [item(), item({ id: "i2" })];
    const index = indexProjectionItems(items);
    const metadata = { ...NO_METADATA, title: "Rooftop at sunset", releaseDate: "2019-06-01" };
    expect(applyItemMetadataChanged(index, { itemId: "i1", metadata })).toBe(true);
    expect(items.map((entry) => entry.metadata)).toEqual([metadata, NO_METADATA]);
    expect(applyItemMetadataChanged(index, { itemId: "i1", metadata: { ...metadata } })).toBe(false);
    expect(applyItemMetadataChanged(index, { itemId: "missing", metadata })).toBe(false);
  });

  it("applyItemStateChanged patches favorite and blacklist", () => {
    const items = [item()];
    const changed = applyItemStateChanged(indexProjectionItems(items), {
      itemId: "i1",
      isFavorite: true,
      isBlacklisted: false,
      previousIsFavorite: false,
      previousIsBlacklisted: false
    });
    expect(changed).toBe(true);
    expect(items[0]?.isFavorite).toBe(true);
  });

  it("applyItemStateChanged is idempotent when state unchanged", () => {
    const items = [item({ isFavorite: true })];
    const changed = applyItemStateChanged(indexProjectionItems(items), {
      itemId: "i1",
      isFavorite: true,
      isBlacklisted: false,
      previousIsFavorite: false,
      previousIsBlacklisted: false
    });
    expect(changed).toBe(false);
  });

  it("applyItemRatingChanged says whether the loaded tile's rating changed", () => {
    const items = [item({ rating: 3 })];
    const index = indexProjectionItems(items);
    expect(applyItemRatingChanged(index, { itemId: "i1", rating: 3, previousRating: null })).toBe(false);
    expect(applyItemRatingChanged(index, { itemId: "missing", rating: 2, previousRating: null })).toBe(false);
    expect(applyItemRatingChanged(index, { itemId: "i1", rating: null, previousRating: null })).toBe(true);
    expect(items[0]?.rating).toBeNull();
  });

  it("applyPlaybackRecorded uses server playCount and lastPlayedUtc when present", () => {
    const items = [item({ playCount: 1, lastPlayedUtcMs: 1000 })];
    const lastPlayedUtc = "2024-06-01T00:00:00.000Z";
    const changed = applyPlaybackRecorded(indexProjectionItems(items), {
      ...FIRST_PLAY,
      itemId: "i1",
      playCount: 5,
      lastPlayedUtc
    });
    expect(changed).toBe(true);
    expect(items[0]?.playCount).toBe(5);
    expect(items[0]?.lastPlayedUtcMs).toBe(Date.parse(lastPlayedUtc));
  });

  it("applyPlaybackRecorded says nothing changed when the tile already has the event's play count and time", () => {
    const lastPlayedUtc = "2024-06-01T00:00:00.000Z";
    const items = [item({ playCount: 2, lastPlayedUtcMs: Date.parse(lastPlayedUtc) })];
    const changed = applyPlaybackRecorded(indexProjectionItems(items), { ...FIRST_PLAY, itemId: "i1", playCount: 2, lastPlayedUtc });
    expect(changed).toBe(false);
  });

  it("applyResumePositionChanged sets, changes, and clears the loaded tile's place, saying whether it changed", () => {
    const items = [item(), item({ id: "i2" })];
    const index = indexProjectionItems(items);
    const place = { positionSeconds: 30, durationSeconds: 120 };

    expect(applyResumePositionChanged(index, { itemId: "i1", position: place })).toBe(true);
    expect(items.map((entry) => entry.resumePosition)).toEqual([place, null]);
    expect(applyResumePositionChanged(index, { itemId: "i1", position: { ...place } })).toBe(false);

    expect(applyResumePositionChanged(index, { itemId: "i1", position: { positionSeconds: 90, durationSeconds: 120 } })).toBe(true);
    expect(items[0]?.resumePosition).toEqual({ positionSeconds: 90, durationSeconds: 120 });

    expect(applyResumePositionChanged(index, { itemId: "i1", position: null })).toBe(true);
    expect(items[0]?.resumePosition).toBeNull();
    expect(applyResumePositionChanged(index, { itemId: "i1", position: null })).toBe(false);
    expect(applyResumePositionChanged(index, { itemId: "missing", position: place })).toBe(false);
  });
});

// @vitest-environment happy-dom
import { within } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { buildThumbnailUrl, createGridTile, resumeShareOf, type GridTileView } from "../library/libraryGridTile";

const THUMBNAIL = "http://localhost:51301/api/thumbnail/item-1?v=1a-2b";

const view: GridTileView = {
  tileWidth: 320,
  tileHeight: 200,
  name: "clip.mp4",
  imageUrl: THUMBNAIL,
  isFavorite: false,
  isBlacklisted: false,
  resumeShare: null
};

function badgeIcons(element: HTMLElement): string[] {
  return Array.from(element.querySelectorAll(".library-grid-tile-badge .library-grid-tile-badge-icon")).map(
    (icon) => icon.textContent ?? ""
  );
}

/** The width the tile gives its resume bar, or null without one. */
function resumeBarWidth(element: HTMLElement): string | null {
  return element.querySelector<HTMLElement>(".library-grid-tile-resume")?.style.width ?? null;
}

/** What changing a tile wrote to its elements. */
function changesBy(element: HTMLElement, change: () => void): MutationRecord[] {
  const observer = new MutationObserver(() => {});
  observer.observe(element, { subtree: true, childList: true, attributes: true, characterData: true });
  change();
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

describe("buildThumbnailUrl", () => {
  it("uses the api base and the encoded item id", () => {
    expect(buildThumbnailUrl("http://localhost:51301", "abc/def")).toBe("http://localhost:51301/api/thumbnail/abc%2Fdef");
  });

  it("adds the thumbnail version when there is one", () => {
    expect(buildThumbnailUrl("http://localhost:51301/", "abc/def", "1a-2b")).toBe(
      "http://localhost:51301/api/thumbnail/abc%2Fdef?v=1a-2b"
    );
    expect(buildThumbnailUrl("http://localhost:51301", "abc", null)).toBe("http://localhost:51301/api/thumbnail/abc");
  });
});

describe("resumeShareOf", () => {
  it("is how far through the video the place is, kept within 0 to 1", () => {
    expect(resumeShareOf({ positionSeconds: 30, durationSeconds: 120 })).toBe(0.25);
    expect(resumeShareOf({ positionSeconds: 130, durationSeconds: 120 })).toBe(1);
    expect(resumeShareOf({ positionSeconds: -5, durationSeconds: 120 })).toBe(0);
  });

  it("is null without a place or a duration to measure it by", () => {
    expect(resumeShareOf(null)).toBeNull();
    expect(resumeShareOf({ positionSeconds: 30, durationSeconds: 0 })).toBeNull();
  });
});

describe("grid tile", () => {
  it("shows the thumbnail loading lazily, its item id, and its size", () => {
    const { element } = createGridTile("item-1", view, false);
    const image = element.querySelector<HTMLImageElement>(".library-grid-tile-scrim > img.library-grid-tile-image")!;

    expect(image.getAttribute("src")).toBe(THUMBNAIL);
    expect(image.getAttribute("alt")).toBe("");
    expect(image.getAttribute("loading")).toBe("lazy");
    expect(image.getAttribute("decoding")).toBe("async");
    expect(element.dataset.itemId).toBe("item-1");
    expect(element.style.width).toBe("320px");
    expect(element.style.height).toBe("200px");
  });

  it("keeps the thumbnail from being dragged in any browser", () => {
    const { element } = createGridTile("item-1", view, false);
    expect(element.querySelector("img")?.getAttribute("draggable")).toBe("false");
  });

  it("has no image without a thumbnail, keeping the scrim", () => {
    const { element } = createGridTile("item-1", { ...view, imageUrl: null }, false);

    expect(element.querySelector("img")).toBeNull();
    expect(element.querySelector(".library-grid-tile-scrim")).not.toBeNull();
  });

  it("shows favorite and blacklist as badge icons, and no badge without either", () => {
    expect(badgeIcons(createGridTile("item-1", { ...view, isFavorite: true }, false).element)).toEqual(["favorite"]);
    expect(badgeIcons(createGridTile("item-1", { ...view, isBlacklisted: true }, false).element)).toEqual(["thumb_down"]);
    const both = createGridTile("item-1", { ...view, isFavorite: true, isBlacklisted: true }, false).element;
    expect(badgeIcons(both)).toEqual(["favorite", "thumb_down"]);
    expect(createGridTile("item-1", view, false).element.querySelector(".library-grid-tile-badge")).toBeNull();
  });

  it("shows a saved place as a bar as long as its share of the video, on the playing tile too, and none without one", () => {
    expect(resumeBarWidth(createGridTile("item-1", { ...view, resumeShare: 0.25 }, false).element)).toBe("25%");
    expect(resumeBarWidth(createGridTile("item-1", { ...view, resumeShare: 0.6 }, true).element)).toBe("60%");
    expect(resumeBarWidth(createGridTile("item-1", view, false).element)).toBeNull();
  });

  it("marks only the playing tile", () => {
    const playing = createGridTile("item-1", view, true);
    const other = createGridTile("item-2", view, false);

    expect(playing.element.classList.contains("is-playing")).toBe(true);
    expect(other.element.classList.contains("is-playing")).toBe(false);
    playing.setPlaying(false);
    other.setPlaying(true);
    expect(playing.element.classList.contains("is-playing")).toBe(false);
    expect(other.element.classList.contains("is-playing")).toBe(true);
  });

  it("gives every tile a check icon whose tooltip says what a click does, which marks it selected", () => {
    const tile = createGridTile("item-1", view, false);
    const check = within(tile.element).getByTitle("Select");
    const marks = (element: HTMLElement) => ["menu-surface", "is-playing", "is-selected"].map((name) => element.classList.contains(name));

    expect(marks(tile.element)).toEqual([true, false, false]);

    tile.setSelected(true);
    expect(within(tile.element).getByTitle("Deselect")).toBe(check);
    expect(marks(tile.element)).toEqual([true, false, true]);
    tile.setSelected(false);
    expect(within(tile.element).getByTitle("Select")).toBe(check);
    expect(marks(tile.element)).toEqual([true, false, false]);

    const selected = createGridTile("item-2", view, true, true);
    expect(marks(selected.element)).toEqual([true, true, true]);
  });

  it("makes the file name the whole tile's tooltip and the name bar's text, as text", () => {
    const { element } = createGridTile("item-1", { ...view, name: 'a<b>"c"' }, false);
    const bar = element.querySelector(".library-grid-tile-name")!;

    expect(element.title).toBe('a<b>"c"');
    expect(bar.textContent).toBe('a<b>"c"');
    expect(bar.children).toHaveLength(0);
  });
});

describe("grid tile update", () => {
  it("writes nothing when nothing changed", () => {
    const tile = createGridTile("item-1", { ...view, isFavorite: true, resumeShare: 0.5 }, false);

    expect(changesBy(tile.element, () => tile.update({ ...view, isFavorite: true, resumeShare: 0.5 }))).toHaveLength(0);
    expect(changesBy(tile.element, () => tile.setSelected(false))).toHaveLength(0);
    tile.setSelected(true);
    expect(changesBy(tile.element, () => tile.setSelected(true))).toHaveLength(0);
  });

  it("changes only its mark and the check icon's mark and tooltip when selected", () => {
    const tile = createGridTile("item-1", view, false);
    const check = within(tile.element).getByTitle("Select");

    const records = changesBy(tile.element, () => tile.setSelected(true));
    expect(records.map((record) => [record.target, record.attributeName])).toEqual([
      [tile.element, "class"],
      [check, "class"],
      [check, "title"]
    ]);
  });

  it("changes only the badge for a favorite or blacklist change", () => {
    const tile = createGridTile("item-1", view, false);
    const image = tile.element.querySelector("img");

    const favorited = changesBy(tile.element, () => tile.update({ ...view, isFavorite: true }));
    expect(badgeIcons(tile.element)).toEqual(["favorite"]);
    const badge = tile.element.querySelector(".library-grid-tile-badge")!;
    expect(favorited.map((record) => Array.from(record.addedNodes))).toEqual([[badge]]);

    const blacklisted = changesBy(tile.element, () => tile.update({ ...view, isFavorite: true, isBlacklisted: true }));
    expect(badgeIcons(tile.element)).toEqual(["favorite", "thumb_down"]);
    expect(blacklisted.length).toBeGreaterThan(0);
    expect(blacklisted.every((record) => record.target === badge)).toBe(true);

    const cleared = changesBy(tile.element, () => tile.update(view));
    expect(tile.element.querySelector(".library-grid-tile-badge")).toBeNull();
    expect(cleared.map((record) => Array.from(record.removedNodes))).toEqual([[badge]]);
    expect(tile.element.querySelector("img")).toBe(image);
  });

  it("adds, lengthens, and removes the resume bar in place as the video's place changes", () => {
    const tile = createGridTile("item-1", view, false);
    const image = tile.element.querySelector("img");

    tile.update({ ...view, resumeShare: 0.25 });
    const bar = tile.element.querySelector(".library-grid-tile-resume");
    expect(resumeBarWidth(tile.element)).toBe("25%");

    const moved = changesBy(tile.element, () => tile.update({ ...view, resumeShare: 0.5 }));
    expect(resumeBarWidth(tile.element)).toBe("50%");
    expect(moved.map((record) => [record.target, record.attributeName])).toEqual([[bar, "style"]]);

    tile.update(view);
    expect(resumeBarWidth(tile.element)).toBeNull();
    // Its track goes with it, so a tile without a place shows no empty bar.
    expect(tile.element.querySelector(".library-grid-tile-resume-track")).toBeNull();
    expect(tile.element.querySelector("img")).toBe(image);
  });

  it("points the kept image at a rewritten thumbnail's new version", () => {
    const tile = createGridTile("item-1", view, false);
    const image = tile.element.querySelector("img")!;

    tile.update({ ...view, imageUrl: "http://localhost:51301/api/thumbnail/item-1?v=3c-2b" });

    expect(tile.element.querySelector("img")).toBe(image);
    expect(image.getAttribute("src")).toBe("http://localhost:51301/api/thumbnail/item-1?v=3c-2b");
  });

  it("adds and removes the image as the item gains and loses its thumbnail", () => {
    const tile = createGridTile("item-1", { ...view, imageUrl: null }, false);

    tile.update(view);
    expect(tile.element.querySelector("img")?.getAttribute("src")).toBe(THUMBNAIL);
    tile.update({ ...view, imageUrl: null });
    expect(tile.element.querySelector("img")).toBeNull();
  });

  it("changes the size, tooltip, and name bar in place", () => {
    const tile = createGridTile("item-1", view, false);

    tile.update({ ...view, tileWidth: 210.5, tileHeight: 120, name: "renamed.mp4" });

    expect(tile.element.style.width).toBe("210.5px");
    expect(tile.element.style.height).toBe("120px");
    expect(tile.element.title).toBe("renamed.mp4");
    expect(tile.element.querySelector(".library-grid-tile-name")!.textContent).toBe("renamed.mp4");
  });
});

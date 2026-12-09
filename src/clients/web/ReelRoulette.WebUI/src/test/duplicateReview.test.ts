import { describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { ControlRequests } from "../api/controlRequest";
import {
  bestFile,
  createDuplicateReview,
  deleteLabel,
  fileSizeText,
  fileTagsInText,
  folderOfPath,
  foundLine,
  reviewCounts,
  reviewSummary,
  type DuplicateFile
} from "../admin/duplicateReview";
import { createDeviceStore } from "../state/deviceStore";
import type { TagCatalogSnapshot } from "../tags/tagCatalog";

function file(itemId: string, overrides: Partial<DuplicateFile> = {}): DuplicateFile {
  return { itemId, fullPath: `/media/${itemId}.mp4`, sourceId: "s1", isFavorite: false, isBlacklisted: false, playCount: 0, tagIds: [], ...overrides };
}

describe("Select Best", () => {
  it("keeps the highest-rated file, an unrated one counting below any rating, whatever its plays or date", () => {
    const rated = file("rated", { rating: 0.5 });
    const unrated = file("unrated", { playCount: 50, dateCreatedUtc: "2026-01-01T00:00:00Z" });
    expect(bestFile([unrated, rated]).itemId).toBe("rated");
    expect(bestFile([file("low", { rating: 2 }), file("high", { rating: 4.5 })]).itemId).toBe("high");
  });

  it("then keeps the one with the most plays, then the newest, a file without a date counting oldest", () => {
    expect(bestFile([file("few", { rating: 3, playCount: 1 }), file("many", { rating: 3, playCount: 9 })]).itemId).toBe("many");
    // Plays come before the date: an older file with more plays beats a newer one with fewer.
    const olderMorePlays = file("older", { playCount: 7, dateCreatedUtc: "2019-01-01T00:00:00Z" });
    const newerFewerPlays = file("newer", { playCount: 2, dateCreatedUtc: "2025-01-01T00:00:00Z" });
    expect(bestFile([newerFewerPlays, olderMorePlays]).itemId).toBe("older");
    expect(bestFile([olderMorePlays, newerFewerPlays]).itemId).toBe("older");
    expect(bestFile([file("old", { dateCreatedUtc: "2020-01-01T00:00:00Z" }), file("new", { dateCreatedUtc: "2024-01-01T00:00:00Z" })]).itemId).toBe("new");
    expect(bestFile([file("undated"), file("dated", { dateCreatedUtc: "2001-01-01T00:00:00Z" })]).itemId).toBe("dated");
  });

  it("keeps the first in the group among equals", () => {
    expect(bestFile([file("first"), file("second")]).itemId).toBe("first");
  });
});

describe("duplicate review wording", () => {
  it("counts the files to delete in the groups that keep one, with a count of one singular", () => {
    const groups = [
      { files: [file("a"), file("b"), file("c")], keep: "a" },
      { files: [file("d"), file("e")], keep: null }
    ];
    expect(reviewCounts(groups)).toEqual({ files: 2, groups: 1 });
    expect(reviewSummary({ files: 1, groups: 1 })).toBe("1 file to delete from 1 group; Keep All groups are left as they are.");
    expect(reviewSummary({ files: 0, groups: 0 })).toBe("Keep All everywhere: nothing will be deleted.");
    expect([deleteLabel(0), deleteLabel(1), deleteLabel(1200)]).toEqual(["Delete Files", "Delete 1 File", "Delete 1,200 Files"]);
    expect(foundLine([{ items: [1, 2] }])).toBe("Found 1 group with 2 files.");
  });

  it("names a file's folder from either kind of separator, and its size in binary units", () => {
    expect(folderOfPath("/media/videos/clip.mp4")).toBe("/media/videos");
    expect(folderOfPath("D:\\Videos\\clip.mp4")).toBe("D:\\Videos");
    expect([fileSizeText(300), fileSizeText(640 * 1024), fileSizeText(812 * 1024 * 1024), fileSizeText(1.4 * 1024 ** 3)]).toEqual(["1 KB", "640 KB", "812 MB", "1.4 GB"]);
  });
});

describe("a file's tags", () => {
  it("names them from the catalog by their ids, in name order, leaving out an id the catalog lacks", () => {
    const catalog = {
      categories: [],
      tags: [
        { id: "t-beach", name: "beach", categoryId: "places" },
        { id: "t-alice", name: "Alice", categoryId: "people" },
        { id: "t-calm", name: "Calm", categoryId: "" }
      ]
    };
    expect(fileTagsInText(file("a", { tagIds: ["t-beach", "t-gone", "t-alice"] }), catalog)).toEqual(["Alice", "beach"]);
    expect(fileTagsInText(file("b", { tagIds: ["t-beach"] }), null)).toEqual([]);
  });

  it("names a tag's category exactly when another category has a tag of its name", () => {
    const catalog = {
      categories: [
        { id: "cat-genre", name: "Genre", sortOrder: 0 },
        { id: "cat-mood", name: "Mood", sortOrder: 1 }
      ],
      tags: [
        { id: "t-comedy-genre", name: "Comedy", categoryId: "cat-genre" },
        { id: "t-comedy-mood", name: "comedy", categoryId: "cat-mood" },
        { id: "t-drama", name: "Drama", categoryId: "cat-genre" }
      ]
    };
    expect(fileTagsInText(file("a", { tagIds: ["t-drama", "t-comedy-mood", "t-comedy-genre"] }), catalog)).toEqual(["Comedy (Genre)", "comedy (Mood)", "Drama"]);
    // It's the catalog that shares the name, so a file holding one of the two still names its category.
    expect(fileTagsInText(file("b", { tagIds: ["t-comedy-genre"] }), catalog)).toEqual(["Comedy (Genre)"]);
    // Without another category's tag of its name, a tag is named alone.
    const alone = { ...catalog, tags: catalog.tags.filter((tag) => tag.id !== "t-comedy-mood") };
    expect(fileTagsInText(file("c", { tagIds: ["t-drama", "t-comedy-genre"] }), alone)).toEqual(["Comedy", "Drama"]);
  });
});

describe("duplicate review's tag catalog", () => {
  it("loads the catalog with a scan, and needs it while review shows its groups", async () => {
    const catalog = signal<TagCatalogSnapshot | null>(null);
    const ensureLoaded = vi.fn(async () => {
      catalog.value = { categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "" }] };
    });
    const control = { post: async () => ({ groups: [{ items: [file("a", { tagIds: ["t-beach"] }), file("b")] }] }) } as unknown as ControlRequests;
    const review = createDuplicateReview({
      control,
      dialogs: { confirm: async () => true, notice: async () => {} },
      device: createDeviceStore(null),
      tagCatalog: { catalog, ensureLoaded },
      connection: { on: () => {} },
      done: () => {},
      failed: () => {}
    });
    expect(review.needsTagCatalog.value).toBe(false);

    await review.scan();
    expect(ensureLoaded).toHaveBeenCalledTimes(1);
    expect(review.needsTagCatalog.value).toBe(true);
    expect(fileTagsInText(review.groups.value![0]!.files[0]!, review.tagCatalog.value)).toEqual(["Beach"]);

    review.close();
    expect(review.needsTagCatalog.value).toBe(false);
  });

  it("names a merged tag on the files under review as the tag merged into", async () => {
    const catalog = signal<TagCatalogSnapshot | null>({ categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "" }, { id: "t-shore", name: "Shore", categoryId: "" }] });
    let changed: ((payload: { reason: string; categories: []; tags: []; merges: { fromId: string; intoId: string }[] }) => void) | null = null;
    const control = { post: async () => ({ groups: [{ items: [file("a", { tagIds: ["t-beach"] }), file("b", { tagIds: ["t-beach", "t-shore"] })] }] }) } as unknown as ControlRequests;
    const review = createDuplicateReview({
      control,
      dialogs: { confirm: async () => true, notice: async () => {} },
      device: createDeviceStore(null),
      tagCatalog: { catalog, ensureLoaded: async () => {} },
      connection: {
        on: (event, listener) => {
          if (event === "tagCatalogChanged") {
            changed = listener as typeof changed;
          }
        }
      },
      done: () => {},
      failed: () => {}
    });
    await review.scan();

    // Beach merged into Shore, which the catalog keeps.
    catalog.value = { categories: [], tags: [{ id: "t-shore", name: "Shore", categoryId: "" }] };
    changed!({ reason: "tag", categories: [], tags: [], merges: [{ fromId: "t-beach", intoId: "t-shore" }] });

    expect(review.groups.value![0]!.files.map((each) => fileTagsInText(each, review.tagCatalog.value))).toEqual([["Shore"], ["Shore"]]);
  });

  it("keeps the files under review as they are when a merge names none of their tags", async () => {
    const catalog = signal<TagCatalogSnapshot | null>({ categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "" }, { id: "t-alps", name: "Alps", categoryId: "" }, { id: "t-peaks", name: "Peaks", categoryId: "" }] });
    let changed: ((payload: { reason: string; categories: []; tags: []; merges: { fromId: string; intoId: string }[] }) => void) | null = null;
    const control = { post: async () => ({ groups: [{ items: [file("a", { tagIds: ["t-beach"] }), file("b", { tagIds: [] })] }] }) } as unknown as ControlRequests;
    const review = createDuplicateReview({
      control,
      dialogs: { confirm: async () => true, notice: async () => {} },
      device: createDeviceStore(null),
      tagCatalog: { catalog, ensureLoaded: async () => {} },
      connection: {
        on: (event, listener) => {
          if (event === "tagCatalogChanged") {
            changed = listener as typeof changed;
          }
        }
      },
      done: () => {},
      failed: () => {}
    });
    await review.scan();
    const before = review.groups.value;

    changed!({ reason: "tag", categories: [], tags: [], merges: [{ fromId: "t-alps", intoId: "t-peaks" }] });

    expect(review.groups.value).toBe(before);
  });
});

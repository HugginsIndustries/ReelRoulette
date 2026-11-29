import { describe, expect, it } from "vitest";
import { bestFile, deleteLabel, fileSizeText, folderOfPath, foundLine, reviewCounts, reviewSummary, type DuplicateFile } from "../admin/duplicateReview";

function file(itemId: string, overrides: Partial<DuplicateFile> = {}): DuplicateFile {
  return { itemId, fullPath: `/media/${itemId}.mp4`, sourceId: "s1", isFavorite: false, isBlacklisted: false, playCount: 0, tags: [], ...overrides };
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

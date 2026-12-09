import { describe, expect, it } from "vitest";
import {
  AUTO_TAG_BEFORE_SCAN,
  AUTO_TAG_NO_MATCHES,
  AUTO_TAG_NO_ROWS,
  AUTO_TAG_NOTHING_FOUND,
  autoTagApplyPending,
  autoTagAssignments,
  autoTagFileChecked,
  autoTagResults,
  autoTagRowsAfterApply,
  autoTagRowsAfterRefusal,
  autoTagRowsFromScan,
  autoTagRowsLeftCatalog,
  autoTagStatusAfterChange,
  autoTagSummary,
  collapseEmptyAutoTagRows,
  createAutoTagScanRequest,
  planAutoTagApply,
  selectAllAutoTagFiles,
  selectFile,
  selectRowFiles,
  shownAutoTagFile,
  visibleAutoTagRows,
  type AutoTagRow
} from "../tags/autoTagModel";
import { tagsById } from "../tags/tagCatalog";

const SCAN = {
  rows: [
    {
      tagId: "t-sunset",
      totalMatchedCount: 2,
      wouldChangeCount: 1,
      files: [
        { itemId: "s1", fullPath: "C:\\sunset 1.mp4", displayPath: "sunset 1.mp4", needsChange: true },
        { itemId: "s2", fullPath: "C:\\sunset 2.mp4", displayPath: "sunset 2.mp4", needsChange: false }
      ]
    },
    { tagId: "t-empty", totalMatchedCount: 0, wouldChangeCount: 0, files: [] },
    {
      tagId: "t-beach",
      totalMatchedCount: 2,
      wouldChangeCount: 2,
      files: [
        { itemId: "b1", fullPath: "C:\\beach 1.mp4", displayPath: "beach 1.mp4", needsChange: true },
        { itemId: "b2", fullPath: "C:\\beach 2.mp4", displayPath: "beach 2.mp4", needsChange: true }
      ]
    },
    {
      tagId: "t-alps",
      totalMatchedCount: 1,
      wouldChangeCount: 0,
      files: [{ itemId: "a1", fullPath: "C:\\alps.mp4", displayPath: "alps.mp4", needsChange: false }]
    }
  ]
};

/** The catalog's tags the scan's rows name, each id unlike its name. */
const CATALOG_TAGS = [
  { id: "t-sunset", name: "Sunset", categoryId: "" },
  { id: "t-empty", name: "Empty", categoryId: "" },
  { id: "t-beach", name: "beach", categoryId: "" },
  { id: "t-alps", name: "Alps", categoryId: "" },
  { id: "t-bob", name: "Bob", categoryId: "" }
];
const BY_ID = tagsById({ categories: [], tags: CATALOG_TAGS });

function rows(): AutoTagRow[] {
  return autoTagRowsFromScan(SCAN);
}

function byTag(list: readonly AutoTagRow[], tagId: string): AutoTagRow {
  return list.find((row) => row.tagId === tagId)!;
}

function select(list: AutoTagRow[], tagId: string, itemId: string): AutoTagRow[] {
  return list.map((row) => (row.tagId === tagId ? selectFile(row, itemId, true) : row));
}

/** The rows the results area shows, across their categories, or none for a placeholder or a hint. */
function shownRows(list: readonly AutoTagRow[], viewAll: boolean) {
  const shown = autoTagResults(list, viewAll, true, [], BY_ID);
  if (shown.kind !== "rows") {
    throw new Error("Expected rows.");
  }
  return shown.groups.flatMap((group) => group.items);
}

describe("scan rows", () => {
  it("keeps tags with files, unselected and collapsed, numbered in scan order", () => {
    const list = rows();
    expect(list.map((row) => [row.rowId, row.tagId, row.expanded])).toEqual([
      [0, "t-sunset", false],
      [1, "t-beach", false],
      [2, "t-alps", false]
    ]);
    expect(list.flatMap((row) => row.files).every((file) => !file.selected)).toBe(true);
    expect(autoTagRowsFromScan(null)).toEqual([]);
  });

  it("shows the tags with files to change, or all of them with View all matches", () => {
    expect(visibleAutoTagRows(rows(), false).map((row) => row.tagId)).toEqual(["t-sunset", "t-beach"]);
    expect(visibleAutoTagRows(rows(), true).map((row) => row.tagId)).toEqual(["t-sunset", "t-beach", "t-alps"]);
  });

  it("names each row's tag from the catalog by its id, in name order, and leaves the name empty without a catalog", () => {
    expect(shownRows(rows(), true).map((entry) => [entry.row.tagId, entry.name])).toEqual([
      ["t-alps", "Alps"],
      ["t-beach", "beach"],
      ["t-sunset", "Sunset"]
    ]);
    const renamed = tagsById({ categories: [], tags: CATALOG_TAGS.map((tag) => (tag.id === "t-sunset" ? { ...tag, name: "Dusk" } : tag)) });
    const shown = autoTagResults(rows(), false, true, [], renamed);
    expect(shown.kind === "rows" && shown.groups.flatMap((group) => group.items.map((entry) => entry.name))).toEqual(["beach", "Dusk"]);
    const unnamed = autoTagResults(rows(), false, true, [], tagsById(null));
    expect(unnamed.kind === "rows" && unnamed.groups.flatMap((group) => group.items.map((entry) => entry.name))).toEqual(["", ""]);
  });

  it("shows each row under its tag's category, in the Tags tab's category order, two tags of one name each under its own", () => {
    const catalog = {
      categories: [
        { id: "cat-mood", name: "Mood", sortOrder: 1 },
        { id: "cat-genre", name: "Genre", sortOrder: 0 }
      ],
      tags: [
        { id: "t-comedy-genre", name: "Comedy", categoryId: "cat-genre" },
        { id: "t-comedy-mood", name: "Comedy", categoryId: "cat-mood" },
        { id: "t-action", name: "action", categoryId: "cat-genre" },
        { id: "t-loose", name: "Loose", categoryId: "" }
      ]
    };
    const scanned = autoTagRowsFromScan({
      rows: ["t-loose", "t-comedy-mood", "t-comedy-genre", "t-action"].map((tagId, index) => ({
        tagId,
        totalMatchedCount: 1,
        wouldChangeCount: 1,
        files: [{ itemId: `i${index}`, fullPath: `C:\\comedy ${index}.mp4`, displayPath: `comedy ${index}.mp4`, needsChange: true }]
      }))
    });
    const shown = autoTagResults(scanned, false, true, catalog.categories, tagsById(catalog));
    if (shown.kind !== "rows") {
      throw new Error("Expected rows.");
    }

    // Each category's rows are in name order, and Uncategorized comes last.
    expect(shown.groups.map((group) => [group.category.name, group.items.map((entry) => entry.row.tagId)])).toEqual([
      ["Genre", ["t-action", "t-comedy-genre"]],
      ["Mood", ["t-comedy-mood"]],
      ["Uncategorized", ["t-loose"]]
    ]);
    expect(shownAutoTagFile(shown, "i1")?.displayPath).toBe("comedy 1.mp4");
  });
});

describe("results and status", () => {
  it("shows a placeholder before a scan and another after one that found nothing, a hint for no rows, and otherwise each row with its box", () => {
    expect(autoTagResults(rows(), false, false, [], BY_ID)).toEqual({ kind: "placeholder", text: AUTO_TAG_BEFORE_SCAN });
    expect(AUTO_TAG_BEFORE_SCAN).toBe("Scan to find files whose names contain a tag's name.");
    expect(autoTagResults([], false, true, [], BY_ID)).toEqual({ kind: "placeholder", text: AUTO_TAG_NOTHING_FOUND });
    expect(AUTO_TAG_NOTHING_FOUND).toBe("No file names contain any tag's name.");
    expect(autoTagResults([byTag(rows(), "t-alps")], false, true, [], BY_ID)).toEqual({ kind: "hint", text: AUTO_TAG_NO_ROWS });

    const list = select(rows(), "t-beach", "b1");
    expect(shownRows(list, false).map((entry) => [entry.name, entry.files.length, entry.checked, entry.indeterminate, entry.disabled])).toEqual([
      ["beach", 2, false, true, false],
      ["Sunset", 1, false, false, false]
    ]);
    expect(shownRows(select(list, "t-beach", "b2"), false)[0]!.checked).toBe(true);
  });

  it("with View all matches, counts a file that has the tag as checked, and turns off a row with nothing to change", () => {
    expect(shownRows(rows(), true).map((entry) => [entry.name, entry.checked, entry.indeterminate, entry.disabled])).toEqual([
      ["Alps", true, false, true],
      ["beach", false, false, false],
      ["Sunset", false, true, false]
    ]);
    const sunset = byTag(rows(), "t-sunset");
    expect(sunset.files.map(autoTagFileChecked)).toEqual([false, true]);
  });

  it("counts only selected files that would change, among the files shown", () => {
    let list = select(rows(), "t-sunset", "s1");
    list = select(list, "t-sunset", "s2");
    expect(autoTagSummary(list, false)).toBe("Scan complete: 3 matching tags, 5 matches, 1/3 selected changes.");
    expect(autoTagSummary(list, true)).toBe("Scan complete: 3 matching tags, 5 matches, 1/3 selected changes.");
    expect(autoTagSummary([], false)).toBe(AUTO_TAG_NO_MATCHES);
  });

  it("updates the status except before a scan, keeping a failed scan's error, and while no row shows", () => {
    const summary = "Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.";
    expect(autoTagStatusAfterChange(rows(), false, false, "")).toBe("");
    expect(autoTagStatusAfterChange([], false, false, "Scan failed.")).toBe("Scan failed.");
    expect(autoTagStatusAfterChange([], false, true, summary)).toBe(AUTO_TAG_NO_MATCHES);
    expect(autoTagStatusAfterChange([byTag(rows(), "t-alps")], false, true, summary)).toBe(summary);
    expect(autoTagStatusAfterChange([byTag(rows(), "t-alps")], true, true, "")).toBe(summary);
  });
});

describe("selection and save", () => {
  it("has work to apply only while a file is selected, which only a file without the tag can be", () => {
    expect(autoTagApplyPending(select(rows(), "t-alps", "a1"), true)).toBe(false);
    expect(autoTagApplyPending(select(rows(), "t-beach", "b1"), true)).toBe(true);
    expect(autoTagApplyPending(select(rows(), "t-beach", "b1"), false)).toBe(false);
    expect(autoTagApplyPending(select(rows(), "t-sunset", "s2"), true)).toBe(false);
  });

  it("assigns each row's selected files to its tag by id, in scan order, and never a file that has the tag", () => {
    let list = select(rows(), "t-beach", "b2");
    list = select(list, "t-sunset", "s2");
    list = select(list, "t-sunset", "s1");
    expect(autoTagAssignments(list)).toEqual([
      { tagId: "t-sunset", itemIds: ["s1"] },
      { tagId: "t-beach", itemIds: ["b2"] }
    ]);
  });

  it("selects and clears every file without its tag, in every row, and leaves a file that has it", () => {
    const all = selectAllAutoTagFiles(rows(), true);
    expect(byTag(all, "t-sunset").files.map((file) => file.selected)).toEqual([true, false]);
    expect(byTag(all, "t-beach").files.map((file) => file.selected)).toEqual([true, true]);
    expect(byTag(all, "t-alps").files[0]!.selected).toBe(false);
    expect(byTag(selectAllAutoTagFiles(all, false), "t-beach").files.some((file) => file.selected)).toBe(false);

    const row = selectRowFiles(byTag(rows(), "t-sunset"), true);
    expect(row.files.map((file) => file.selected)).toEqual([true, false]);
    expect(selectFile(row, "s2", true)).toBe(row);
    expect(selectFile(row, "missing", false)).toBe(row);
  });

  it("after Apply, shows the selected files as having their tag, unselected, with fewer to change", () => {
    let list = select(rows(), "t-beach", "b1");
    list = select(list, "t-sunset", "s1").map((row) => ({ ...row, expanded: true }));
    const applied = autoTagRowsAfterApply(list, false);
    expect(byTag(applied, "t-beach").files.map((file) => [file.needsChange, file.selected])).toEqual([
      [false, false],
      [true, false]
    ]);
    expect(byTag(applied, "t-beach").wouldChangeCount).toBe(1);
    expect(byTag(applied, "t-beach").expanded).toBe(true);
    // Sunset has nothing left to change, so it shows nothing without View all and collapses.
    expect(byTag(applied, "t-sunset")).toMatchObject({ wouldChangeCount: 0, expanded: false });
    expect(autoTagApplyPending(applied, true)).toBe(false);
    expect(byTag(autoTagRowsAfterApply(list, true), "t-sunset").expanded).toBe(true);
  });

  it("after a refused Apply, shows the files it sent as needing their tag again, selected, keeping later changes", () => {
    let list = select(rows(), "t-beach", "b1");
    list = select(list, "t-sunset", "s1");
    // Sunset collapsed after Apply, and the user expanded it again before the server refused.
    const changed = autoTagRowsAfterApply(list, false).map((row) => (row.tagId === "t-sunset" ? { ...row, expanded: true } : row));
    const refused = autoTagRowsAfterRefusal(changed, list);
    expect(byTag(refused, "t-beach").files.map((file) => [file.needsChange, file.selected])).toEqual([
      [true, true],
      [true, false]
    ]);
    expect(byTag(refused, "t-beach").wouldChangeCount).toBe(2);
    expect(byTag(refused, "t-sunset")).toMatchObject({ wouldChangeCount: 1, expanded: true });
    expect(autoTagApplyPending(refused, true)).toBe(true);
    expect(autoTagRowsAfterRefusal(list, list)).toEqual(list);
  });

  it("finds a scan's tag no longer among the catalog's tags, by its id", () => {
    expect(autoTagRowsLeftCatalog(rows(), CATALOG_TAGS)).toBe(false);
    expect(autoTagRowsLeftCatalog(rows(), CATALOG_TAGS.filter((tag) => tag.id !== "t-alps"))).toBe(true);
    // A tag whose id the catalog lacks has left it, though another tag has its name.
    expect(autoTagRowsLeftCatalog(rows(), [...CATALOG_TAGS.filter((tag) => tag.id !== "t-alps"), { id: "t-alps-2", name: "Alps", categoryId: "" }])).toBe(true);
    expect(autoTagRowsLeftCatalog([], [])).toBe(false);
  });

  it("collapses rows that show no files", () => {
    const expanded = rows().map((row) => ({ ...row, expanded: true }));
    expect(collapseEmptyAutoTagRows(expanded, false).map((row) => [row.tagId, row.expanded])).toEqual([
      ["t-sunset", true],
      ["t-beach", true],
      ["t-alps", false]
    ]);
  });
});

describe("requests", () => {
  it("sends auto-tag scan with its scope and the active profile", () => {
    expect(createAutoTagScanRequest(false, null)).toEqual({ scanFullLibrary: false });
    expect(createAutoTagScanRequest(true, null)).toEqual({ scanFullLibrary: true });
    expect(createAutoTagScanRequest(true, "kids")).toEqual({ scanFullLibrary: true, profileId: "kids" });
  });

  it("plans Auto Tag's Apply as one step of its trimmed assignments, and none without files", () => {
    expect(planAutoTagApply([{ tagId: " t-sunset ", itemIds: ["item-2 "] }])).toEqual([
      { kind: "apply-auto-tag", assignments: [{ tagId: "t-sunset", itemIds: ["item-2"] }] }
    ]);
    expect(planAutoTagApply([{ tagId: "t-sunset", itemIds: [] }])).toEqual([]);
  });
});

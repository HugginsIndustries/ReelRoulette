import { planTagEditorSave, type AutoTagSaveAssignment, type TagSaveStep } from "../library/tagSave";
import type { components } from "../types/openapi.generated";
import { groupByCategory, type CatalogTagSnapshot, type CategoryGroup, type TagCatalogSnapshot } from "./tagCatalog";

export const AUTO_TAG_SCANNING = "Scanning…";
export const AUTO_TAG_NO_MATCHES = "Scan complete: no matching tags found.";
export const AUTO_TAG_NO_ROWS = "No rows to show.";
/** The results area's placeholder before any scan. */
export const AUTO_TAG_BEFORE_SCAN = "Scan to find files whose names contain a tag's name.";
/** The results area's placeholder after a scan that found nothing. */
export const AUTO_TAG_NOTHING_FOUND = "No file names contain any tag's name.";

export interface AutoTagFile {
  itemId: string;
  fullPath: string;
  displayPath: string;
  /** The file does not have the tag yet. Only such a file can be selected. */
  needsChange: boolean;
  selected: boolean;
}

/** One tag the scan matched, by its id, with the files whose names match it. */
export interface AutoTagRow {
  rowId: number;
  tagId: string;
  totalMatchedCount: number;
  wouldChangeCount: number;
  expanded: boolean;
  files: AutoTagFile[];
}

/**
 * What the results area shows: a placeholder before any scan and after one that found nothing, a hint, or rows, under
 * their tags' categories.
 */
export type AutoTagResults =
  | { kind: "placeholder"; text: string }
  | { kind: "hint"; text: string }
  | { kind: "rows"; groups: CategoryGroup<AutoTagRowView>[] };

export interface AutoTagRowView {
  row: AutoTagRow;
  /** The tag's name in the catalog, empty while no catalog has loaded. */
  name: string;
  files: AutoTagFile[];
  /**
   * The row's box: checked when every file shown is checked, partly when some are. A file that has the tag shows
   * checked, so the box matches the files' boxes.
   */
  checked: boolean;
  indeterminate: boolean;
  /** The row has no file to change, so its box can't change anything. */
  disabled: boolean;
}

/** A file's box shows checked when the file is selected, or already has the tag, which can't be unchecked. */
export function autoTagFileChecked(file: AutoTagFile): boolean {
  return !file.needsChange || file.selected;
}

/** The file with `itemId` among the rows the results area shows, or null where none shows it. */
export function shownAutoTagFile(results: AutoTagResults, itemId: string | undefined): AutoTagFile | null {
  if (results.kind !== "rows" || !itemId) {
    return null;
  }
  for (const { items } of results.groups) {
    for (const { files } of items) {
      const file = files.find((candidate) => candidate.itemId === itemId);
      if (file) {
        return file;
      }
    }
  }
  return null;
}

/** Auto Tag's scan, of the whole library or the enabled sources, within the active profile's sources. */
export function createAutoTagScanRequest(scanFullLibrary: boolean, profileId: string | null): components["schemas"]["AutoTagScanRequest"] {
  return profileId === null ? { scanFullLibrary } : { scanFullLibrary, profileId };
}

/** The scan's rows, unselected and collapsed. A tag with no files is left out. */
export function autoTagRowsFromScan(response: unknown): AutoTagRow[] {
  const rowsIn = (response as { rows?: unknown } | null)?.rows;
  const rows: AutoTagRow[] = [];
  for (const row of Array.isArray(rowsIn) ? rowsIn : []) {
    const files = Array.isArray(row?.files) ? row.files : [];
    if (files.length === 0) {
      continue;
    }
    rows.push({
      rowId: rows.length,
      tagId: row.tagId,
      totalMatchedCount: row.totalMatchedCount,
      wouldChangeCount: row.wouldChangeCount,
      expanded: false,
      files: files.map((file: Partial<AutoTagFile>) => ({
        itemId: file.itemId!,
        fullPath: file.fullPath!,
        displayPath: file.displayPath!,
        needsChange: !!file.needsChange,
        selected: false
      }))
    });
  }
  return rows;
}

/** The files a row shows: those without the tag, or all of them with View all matches. */
export function visibleAutoTagFiles(row: AutoTagRow, viewAll: boolean): AutoTagFile[] {
  return row.files.filter((file) => viewAll || file.needsChange);
}

/** The rows shown: those with files to change, or all of them with View all matches. */
export function visibleAutoTagRows(rows: readonly AutoTagRow[], viewAll: boolean): AutoTagRow[] {
  return rows.filter((row) => viewAll || (row.wouldChangeCount || 0) > 0);
}

/**
 * What the results area shows, each row's tag named from the catalog's tags by id, `tagsById`, and its rows under
 * their tags' categories, the catalog's `categories`, in the Tags tab's order, each category's rows in name order.
 */
export function autoTagResults(
  rows: readonly AutoTagRow[],
  viewAll: boolean,
  hasRun: boolean,
  categories: TagCatalogSnapshot["categories"],
  tagsById: ReadonlyMap<string, CatalogTagSnapshot>
): AutoTagResults {
  if (!hasRun) {
    return { kind: "placeholder", text: AUTO_TAG_BEFORE_SCAN };
  }
  if (rows.length === 0) {
    return { kind: "placeholder", text: AUTO_TAG_NOTHING_FOUND };
  }
  const visible = visibleAutoTagRows(rows, viewAll);
  if (visible.length === 0) {
    return { kind: "hint", text: AUTO_TAG_NO_ROWS };
  }
  const views = visible.map((row): AutoTagRowView => {
    const files = visibleAutoTagFiles(row, viewAll);
    const checked = files.filter(autoTagFileChecked).length;
    return {
      row,
      name: tagsById.get(row.tagId)?.name ?? "",
      files,
      checked: checked > 0 && checked === files.length,
      indeterminate: checked > 0 && checked < files.length,
      disabled: !row.files.some((file) => file.needsChange)
    };
  });
  return {
    kind: "rows",
    groups: groupByCategory(categories, views, (view) => ({ categoryId: tagsById.get(view.row.tagId)?.categoryId ?? "", name: view.name }))
  };
}

/** Counts only selected files that would change, among the files shown. */
export function autoTagSummary(rows: readonly AutoTagRow[], viewAll: boolean): string {
  if (rows.length === 0) {
    return AUTO_TAG_NO_MATCHES;
  }
  let totalMatches = 0;
  let totalWouldChange = 0;
  let selectedChanges = 0;
  for (const row of rows) {
    totalMatches += row.totalMatchedCount || 0;
    totalWouldChange += row.wouldChangeCount || 0;
    selectedChanges += visibleAutoTagFiles(row, viewAll).filter((file) => file.needsChange && file.selected).length;
  }
  return `Scan complete: ${rows.length} matching tags, ${totalMatches} matches, ${selectedChanges}/${totalWouldChange} selected changes.`;
}

/**
 * The status after the results change, such as a selection. It is left as it was before any scan, so a failed scan's
 * error stays, and while no row shows, since nothing shown changed. A scan sets its own summary.
 */
export function autoTagStatusAfterChange(rows: readonly AutoTagRow[], viewAll: boolean, hasRun: boolean, previous: string): string {
  if (!hasRun) {
    return previous;
  }
  if (rows.length > 0 && visibleAutoTagRows(rows, viewAll).length === 0) {
    return previous;
  }
  return autoTagSummary(rows, viewAll);
}

/** Apply has work while a file is selected, which only a file without the tag can be. */
export function autoTagApplyPending(rows: readonly AutoTagRow[], hasRun: boolean): boolean {
  return hasRun && rows.some((row) => row.files.some((file) => file.needsChange && file.selected));
}

/** Each row's tag and its selected files, by id, in scan order. A file that already has the tag is never sent. */
export function autoTagAssignments(rows: readonly AutoTagRow[]): AutoTagSaveAssignment[] {
  const assignments: AutoTagSaveAssignment[] = [];
  for (const row of rows) {
    const chosen = row.files.filter((file) => file.needsChange && file.selected && file.itemId);
    if (chosen.length > 0) {
      assignments.push({ tagId: row.tagId, itemIds: chosen.map((file) => file.itemId) });
    }
  }
  return assignments;
}

/** The request that applies Auto Tag's selected files, or none while there are none. */
export function planAutoTagApply(assignments: readonly AutoTagSaveAssignment[]): TagSaveStep[] {
  return planTagEditorSave({
    baselineCategories: [],
    displayCategories: [],
    catalogChanges: [],
    itemIds: [],
    addTagIds: [],
    removeTagIds: [],
    autoTagAssignments: assignments
  });
}

/** Selects or clears every file without its tag, which every row shows. */
export function selectAllAutoTagFiles(rows: readonly AutoTagRow[], selected: boolean): AutoTagRow[] {
  return rows.map((row) => selectRowFiles(row, selected));
}

/** Selects or clears a row's files without the tag. */
export function selectRowFiles(row: AutoTagRow, selected: boolean): AutoTagRow {
  return { ...row, files: row.files.map((file) => (file.needsChange ? { ...file, selected } : file)) };
}

/** Selects or clears the first file of a row with that item id. A file that has the tag stays as it is. */
export function selectFile(row: AutoTagRow, itemId: string, selected: boolean): AutoTagRow {
  const index = row.files.findIndex((file) => file.itemId === itemId);
  if (index < 0 || !row.files[index]!.needsChange) {
    return row;
  }
  const files = row.files.slice();
  files[index] = { ...files[index]!, selected };
  return { ...row, files };
}

/** Collapses the rows that show no files. */
export function collapseEmptyAutoTagRows(rows: readonly AutoTagRow[], viewAll: boolean): AutoTagRow[] {
  return rows.map((row) => (row.expanded && visibleAutoTagFiles(row, viewAll).length === 0 ? { ...row, expanded: false } : row));
}

/**
 * The rows once Apply has sent the selected files: each now has its tag, unselected, and its row has that many fewer
 * to change. Rows left with no file shown collapse.
 */
export function autoTagRowsAfterApply(rows: readonly AutoTagRow[], viewAll: boolean): AutoTagRow[] {
  const applied = rows.map((row) => {
    const count = row.files.filter((file) => file.needsChange && file.selected).length;
    if (count === 0) {
      return row;
    }
    return {
      ...row,
      wouldChangeCount: Math.max(0, (row.wouldChangeCount || 0) - count),
      files: row.files.map((file) => (file.needsChange && file.selected ? { ...file, needsChange: false, selected: false } : file))
    };
  });
  return collapseEmptyAutoTagRows(applied, viewAll);
}

/**
 * The rows once the server refuses an Apply sent from `sent`, the rows as they were then: each file it sent needs its
 * tag again, selected, and its row counts it again. Anything else changed since, such as a row expanded, stays.
 */
export function autoTagRowsAfterRefusal(rows: readonly AutoTagRow[], sent: readonly AutoTagRow[]): AutoTagRow[] {
  return rows.map((row) => {
    const sentRow = sent.find((candidate) => candidate.rowId === row.rowId);
    const sentIds = new Set(sentRow?.files.filter((file) => file.needsChange && file.selected).map((file) => file.itemId));
    const refused = (file: AutoTagFile) => !file.needsChange && sentIds.has(file.itemId);
    const count = row.files.filter(refused).length;
    if (count === 0) {
      return row;
    }
    return {
      ...row,
      wouldChangeCount: (row.wouldChangeCount || 0) + count,
      files: row.files.map((file) => (refused(file) ? { ...file, needsChange: true, selected: true } : file))
    };
  });
}

/**
 * Whether a tag of the scan's rows, by id, is no longer among the catalog's tags, `catalogTags`, as after a client
 * deletes it, or merges it into another, whose name the row's files may not hold.
 */
export function autoTagRowsLeftCatalog(rows: readonly AutoTagRow[], catalogTags: readonly Pick<CatalogTagSnapshot, "id">[]): boolean {
  const ids = new Set(catalogTags.map((tag) => tag.id));
  return rows.some((row) => !ids.has(row.tagId));
}

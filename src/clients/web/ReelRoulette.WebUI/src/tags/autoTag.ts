import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { requestFailure, UnauthorizedError } from "../api/serverRequest";
import type { TagSaveStep } from "../library/tagSave";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { tagsById, type TagCatalog } from "./tagCatalog";
import {
  AUTO_TAG_SCANNING,
  autoTagApplyPending,
  autoTagAssignments,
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
  type AutoTagResults,
  type AutoTagRow
} from "./autoTagModel";

const SCAN_FULL_LIBRARY_KEY = "tags.scanFullLibrary";

interface AutoTagState {
  scanFull: boolean;
  viewAll: boolean;
  rows: AutoTagRow[];
  hasRun: boolean;
  scanning: boolean;
  /** The status above the results, updated where the results change. */
  status: string;
}

/** What Auto Tag shows. Each change replaces it. */
export interface AutoTagView extends AutoTagState {
  results: AutoTagResults;
  /** Apply is enabled while a file is selected and no scan runs. */
  applyPending: boolean;
}

/**
 * Auto Tag, which opens over the whole page from the Tags tab to find files whose names hold a tag's name, with its own
 * Apply. Its rows name their tags from the tag catalog, under their categories. A profile switch, a change to what the
 * active profile shows, and a tag of its rows deleted or merged into another clear its scan.
 */
export interface AutoTag {
  /** Whether Auto Tag shows, over the whole page. */
  readonly isOpen: ReadonlySignal<boolean>;
  readonly view: ReadonlySignal<AutoTagView>;
  /** Whether a scan's rows show or are kept, which name their tags from the tag catalog, so it loads while they do. */
  readonly needsTagCatalog: ReadonlySignal<boolean>;

  /** Opens it with its last scan. */
  open(): void;
  /** The X: closes it and keeps its last scan. Not while a scan runs. */
  close(): void;
  /** Cancel: clears the scan and closes it. Not while a scan runs. */
  cancel(): void;
  /**
   * Sends the selected files in the background, and shows them as having their tag, until another scan. A refused
   * apply puts the rows back. Not while a scan runs, nor while the server runs without a library.
   */
  apply(): void;
  setScanFullLibrary(checked: boolean): void;
  setViewAll(checked: boolean): void;
  /** Selects every file without its tag; a file that has it can't be selected. */
  selectAll(): void;
  deselectAll(): void;
  scan(): Promise<void>;
  toggleRowExpanded(rowId: number): void;
  checkRow(rowId: number, checked: boolean): void;
  checkFile(rowId: number, itemId: string, checked: boolean): void;
}

export interface AutoTagOptions {
  store: AppStore;
  api: Pick<AppApi, "postJson">;
  /** The tag catalog, which names the rows' tags, loaded with each scan. */
  tagCatalog: Pick<TagCatalog, "catalog" | "ensureLoaded">;
  /** This device's memory, for Scan full library. */
  device: DeviceStore;
  /** Sends Apply's steps in the background with the tag editor's saves, and calls `onRefused` if the server refuses them. */
  save(steps: TagSaveStep[], onRefused: () => void): void;
}

/** As before any scan. */
const NO_SCAN = { rows: [], hasRun: false, scanning: false, status: "" } satisfies Partial<AutoTagState>;

export function createAutoTag(options: AutoTagOptions): AutoTag {
  const { store, api, device, tagCatalog } = options;
  const isOpen = signal(false);
  const state = signal<AutoTagState>({ ...NO_SCAN, scanFull: device.read(SCAN_FULL_LIBRARY_KEY, false, isBoolean), viewAll: false });
  const catalogTags = computed(() => tagsById(tagCatalog.catalog.value));
  const view = computed<AutoTagView>(() => {
    const { rows, viewAll, hasRun, scanning } = state.value;
    return {
      ...state.value,
      results: autoTagResults(rows, viewAll, hasRun, tagCatalog.catalog.value?.categories ?? [], catalogTags.value),
      applyPending: !scanning && autoTagApplyPending(rows, hasRun)
    };
  });
  /** Counts the scans and their clearing, so a refused Apply only puts back rows a new scan hasn't replaced. */
  let scans = 0;

  function update(change: Partial<AutoTagState>): void {
    state.value = { ...state.peek(), ...change };
  }

  /** Replaces the rows, and the status as the results now read. */
  function updateRows(rows: AutoTagRow[], viewAll = state.peek().viewAll): void {
    const { hasRun, status } = state.peek();
    update({ rows, viewAll, status: autoTagStatusAfterChange(rows, viewAll, hasRun, status) });
  }

  /** Changes one row. */
  function updateRow(rowId: number, change: (row: AutoTagRow) => AutoTagRow): void {
    updateRows(state.peek().rows.map((row) => (row.rowId === rowId ? change(row) : row)));
  }

  /** Clears the scan, so an Apply sent from it no longer puts its rows back. */
  function clearScan(): void {
    scans += 1;
    update(NO_SCAN);
  }

  // A kept scan whose tag has left the catalog, deleted or merged into another, is cleared, from this device or another,
  // and after a resync once the catalog loads again. A merged tag's files matched the old name, not the surviving tag's,
  // so its rows aren't moved to it: a new scan finds the files that match. A rename keeps the rows, named anew.
  tagCatalog.catalog.subscribe((catalog) => {
    const { rows, scanning } = state.peek();
    if (catalog && !scanning && autoTagRowsLeftCatalog(rows, catalog.tags)) {
      clearScan();
    }
  });
  // The scan covered the old profile's sources.
  store.on("profileSwitched", clearScan);
  // A change to what the active profile shows, its sources or the tags and categories it hides, as another device's
  // Show in or Edit Profile makes it, drops the scan too.
  store.on("profileViewChanged", clearScan);

  return {
    isOpen,
    view,
    needsTagCatalog: computed(() => state.value.rows.length > 0),

    open() {
      isOpen.value = true;
    },

    close() {
      if (!state.peek().scanning) {
        isOpen.value = false;
      }
    },

    cancel() {
      if (state.peek().scanning) {
        return;
      }
      clearScan();
      isOpen.value = false;
    },

    apply() {
      const { rows: sent, viewAll } = state.peek();
      if (!view.peek().applyPending || store.noLibrary.peek()) {
        return;
      }
      const steps = planAutoTagApply(autoTagAssignments(sent));
      if (steps.length === 0) {
        return;
      }
      const scan = scans;
      const applied = autoTagRowsAfterApply(sent, viewAll);
      update({ rows: applied, status: autoTagSummary(applied, viewAll) });
      options.save(steps, () => {
        // Unless a new scan has replaced them, a refused apply shows the files it sent as without their tag again.
        if (scans === scan) {
          const current = state.peek();
          const rows = autoTagRowsAfterRefusal(current.rows, sent);
          update({ rows, status: autoTagSummary(rows, current.viewAll) });
        }
      });
    },

    setScanFullLibrary(checked) {
      device.write(SCAN_FULL_LIBRARY_KEY, checked);
      update({ scanFull: checked });
    },

    setViewAll(checked) {
      updateRows(collapseEmptyAutoTagRows(state.peek().rows, checked), checked);
    },

    selectAll() {
      updateRows(selectAllAutoTagFiles(state.peek().rows, true));
    },

    deselectAll() {
      updateRows(selectAllAutoTagFiles(state.peek().rows, false));
    },

    async scan() {
      if (state.peek().scanning || store.noLibrary.peek()) {
        return;
      }
      update({ scanning: true, status: AUTO_TAG_SCANNING });
      // A profile switch clears the scan while it runs, and its rows, from the old profile's sources, then go unshown.
      const started = scans;
      let rows: AutoTagRow[];
      try {
        // The rows name their tags from the catalog, so a scan shows once both have loaded.
        const [answer] = await Promise.all([
          api.postJson("/api/autotag/scan", createAutoTagScanRequest(state.peek().scanFull, store.activeProfileId.peek())),
          tagCatalog.ensureLoaded()
        ]);
        rows = autoTagRowsFromScan(answer);
      } catch (error) {
        if (scans !== started) {
          return;
        }
        // A failed scan shows its failure in place, and relays it, with the results as before any scan and nothing to
        // apply. A 401 shows nothing there, since the pairing prompt, which the request has asked for, is the only thing
        // to show.
        clearScan();
        if (!(error instanceof UnauthorizedError)) {
          const failure = requestFailure("Scan failed", error);
          update({ status: failure.text });
          store.relayStatus(failure.logText);
        }
        return;
      }
      if (scans !== started) {
        return;
      }
      scans += 1;
      // The scan's summary replaces "Scanning…", even when every match already has its tag and no row shows.
      update({ rows, hasRun: true, scanning: false, status: autoTagSummary(rows, state.peek().viewAll) });
    },

    toggleRowExpanded(rowId) {
      updateRow(rowId, (row) => ({ ...row, expanded: !row.expanded }));
    },

    checkRow(rowId, checked) {
      updateRow(rowId, (row) => selectRowFiles(row, checked));
    },

    checkFile(rowId, itemId, checked) {
      if (itemId) {
        updateRow(rowId, (row) => selectFile(row, itemId, checked));
      }
    }
  };
}

import { batch, signal, type ReadonlySignal } from "@preact/signals";
import { noticeRequestFailure, refusalError, requestFailure, UnauthorizedError } from "../api/serverRequest";
import { DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import type { FilterDialog } from "../filter/filterDialog";
import { cloneFilterState } from "../filter/filterStateModel";
import type { BulkTarget } from "../library/bulkActions";
import type { Library } from "../library/library";
import { createAutoTagScanRequest, libraryQueryTagSaveEffect } from "../library/libraryQuerySession";
import { failureLine } from "../logging/relayLogLines";
import type { Notifications } from "../notifications/notifications";
import { askWhichProfiles } from "../profiles/profiles";
import { sameShowIn, type ShowInChoice } from "../profiles/profileVisibility";
import {
  createTagSaveSession,
  handleIncomingItemTags,
  retargetTagFilter,
  runTagEditorSave,
  type TagSaveHandle,
  type TagSaveStep,
  type TaggedItem
} from "../library/tagSave";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { createCoalescedRefresh } from "../state/coalescedRefresh";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import type { ServerConnection } from "../state/serverConnection";
import { countText } from "../text/countText";
import type { components } from "../types/openapi.generated";
import { actionBlock, createFieldReveal, isFlagged, type FieldProblem, type FieldReveal } from "../validation/fieldValidation";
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
  selectAllAutoTagFiles,
  selectFile,
  selectRowFiles,
  type AutoTagResults,
  type AutoTagRow
} from "./autoTagModel";
import type { TagCatalog } from "./tagCatalog";
import {
  addCategoryToOrder,
  autoTagAppliedFromResponse,
  categoryNameProblem,
  categoryOptions,
  categoryShowInBase,
  createPendingTagEdits,
  editedTags,
  editTagNameProblem,
  hasPendingTagEdits,
  initialCategoryOrder,
  moveCategoryInOrder,
  moveHeld,
  newTagNameProblem,
  normalizeTagKey,
  planAutoTagApply,
  planTagEdits,
  retargetHeldTag,
  savedTagModel,
  tagCategoryRows,
  tagEditorDisplay,
  tagRowsShown,
  tagSaveRequest,
  tagShowInBase,
  toggleItemTagChange,
  withTagEdit,
  type CatalogTag,
  type ItemTagChange,
  type PendingTagEdits,
  type TagAction,
  type TagCategory,
  type TagCategoryRow,
  type TagEditDraft,
  type TagEditorModel
} from "./tagEditorModel";
import { UNCATEGORIZED_CATEGORY_ID } from "./uncategorized";

const EXPANDED_CATEGORIES_KEY = "tags.expandedCategories";
const SCAN_FULL_LIBRARY_KEY = "tags.scanFullLibrary";
const SAVE_SUCCEEDED = "Tag editor changes applied";

/**
 * What the tab edits: the playing item, which it follows; a tile's item chosen through Edit tags…, which it keeps until
 * another item plays, a save lands, or Discard changes; or the selected items, chosen through Edit tags…, which it
 * follows while selection lasts (`live`), and once selection ends keeps as a chosen tile's item.
 */
export type TagEditTarget = { kind: "playing" } | { kind: "item" } | { kind: "selection"; live: boolean };

const PLAYING: TagEditTarget = { kind: "playing" };

/** The Edit Category dialog: the category, and the name and Show in typed and chosen. */
export interface CategoryEditDraft {
  categoryId: string;
  name: string;
  showIn: ShowInChoice;
}

/** Show in choices held for Save, or sent by a save that hasn't landed yet. */
type HeldShowIn = Pick<PendingTagEdits, "tagShowIn" | "categoryShowIn">;

interface AutoTagState {
  scanFull: boolean;
  viewAll: boolean;
  rows: AutoTagRow[];
  hasRun: boolean;
  scanning: boolean;
  /** The status above the results, updated where the results change. */
  status: string;
}

interface TagEditorState {
  /** The last tag model loaded, kept while a new one loads and while the editor is closed. */
  model: TagEditorModel | null;
  /** What the tab edits, which says when `itemIds` changes. */
  target: TagEditTarget;
  /**
   * The items being edited: the target's, which the editor keeps while it holds changes to their tags or a save hasn't
   * landed yet.
   */
  itemIds: string[];
  /** The file name of the one item being edited, for the line that names it while it isn't the one playing. */
  itemName: string;
  order: string[];
  orderChanged: boolean;
  itemTagChanges: ReadonlyMap<string, ItemTagChange>;
  pending: PendingTagEdits;
  /** The Show in choices saves on their way sent, which the rows follow until the saves land, or null. */
  sentShowIn: HeldShowIn | null;
  /** The categories expanded, which this device remembers; every other category is collapsed. */
  expanded: ReadonlySet<string>;
  /** The new tag's name and category, kept while the editor is closed. */
  newTagName: string;
  newTagCategoryId: string;
  /** The Edit Tag dialog's fields, kept after it closes, or null before it first opens. */
  edit: TagEditDraft | null;
  editing: boolean;
  /** The Edit Category dialog, or null while it is closed. */
  categoryEdit: CategoryEditDraft | null;
  /** The New Category dialog's name, or null while it is closed. */
  newCategory: { name: string } | null;
  autoTag: AutoTagState;
}

/** What the editor shows. Each change replaces it. */
export interface TagEditorView extends TagEditorState {
  /** The categories the active profile shows, each with the tags it shows, or null before a tag model loads. */
  categories: TagCategoryRow[] | null;
  /** The categories shown, which a new tag can go in and Edit {n} Tags offers. */
  categoryOptions: TagCategory[];
  /** The categories the Edit Tag dialog offers: the tag's own and the ones shown. */
  editCategoryOptions: TagCategory[];
  /** Shown in place of the categories after a change made before any tag model loaded. */
  noModel: boolean;
  /** Save is enabled and marked while there is something to save. */
  savePending: boolean;
  results: AutoTagResults;
  /** Auto Tag's Apply is enabled while a file is selected and no scan runs. */
  autoTagApplyPending: boolean;
  /**
   * The bold part of the line "Editing tags for …": how many items, for the selected items, or the file name of the
   * item being edited while it isn't the one playing; null hides the line.
   */
  editingFor: string | null;
  /** The line's tooltip: the item's name, or null for the selected items. */
  editingForTitle: string | null;
  /** The tab edits the selected items, however many. */
  editsSeveral: boolean;
  /** The Edit Tag name's problem, which disables its Save, or null. */
  editNameProblem: FieldProblem | null;
  editNameFlagged: boolean;
  /** The Edit Category name's problem, which disables its Save, or null. */
  categoryEditProblem: FieldProblem | null;
  categoryEditFlagged: boolean;
  /** The New Category name's problem, which disables its Save, or null. */
  newCategoryProblem: FieldProblem | null;
  newCategoryFlagged: boolean;
  /** The new tag name's problem, or null. */
  newTagProblem: FieldProblem | null;
  newTagFlagged: boolean;
  /** Add tag is disabled: the new tag name sits beside it, so any problem in it disables it. */
  addTagDisabled: boolean;
}

/**
 * The Tags tab's tag editor: the tags of the items it edits and the tag catalog, with Save, which sends their changes
 * in the background; and Auto Tag, which opens over the whole page from the tab to find files whose names hold a tag's
 * name, with its own Apply. The panel shows and hides the tab, and the editor keeps its changes while it is hidden. It
 * follows the playing item unless it holds changes to its items' tags or Edit tags… chose a tile or the selection.
 */
export interface TagEditor {
  /** Whether the Tags tab shows. */
  readonly isOpen: ReadonlySignal<boolean>;
  /** Whether Auto Tag shows, over the whole page. */
  readonly autoTagOpen: ReadonlySignal<boolean>;
  /** Null before the editor first opens. */
  readonly view: ReadonlySignal<TagEditorView | null>;
  /** Moves to the footer's new tag name, which New tag in this category does. */
  readonly reveal: FieldReveal<"newTag">;

  /**
   * The tab shows: loads the tags of the item it edits, which it doesn't while the server fails the compatibility
   * check or runs without a library, nor while a save is on its way, which loads them once it lands. A tab that shows
   * while the server has no library loads once it is ready. Its changes are as it was left with them.
   *
   * While it shows without changes, a tag catalog change or a resync loads the tags again, once for a burst of them;
   * with changes it keeps them and loads nothing. Such a load that fails keeps what the tab shows, says nothing, and
   * sends one line to the log. A hidden tab loads when it next shows.
   */
  open(): void;
  /** The tab hides: closes the editor's dialogs, keeping the changes. */
  close(): void;
  /**
   * Edit tags… in a library menu: points the tab at the selected items or at one tile's item. While the tab holds adds
   * or removes for other items, it first asks to discard them, keeping its catalog changes. Says whether it pointed the
   * tab, which the library then shows; Cancel changes nothing.
   */
  editTags(target: BulkTarget): Promise<boolean>;
  /**
   * Discard changes: drops the changes at once, without asking, closes the editor's dialogs, puts the categories back in
   * the order of the tags about to load, follows the playing item unless it edits a selection that lasts, and loads the
   * tags again, or once a save on its way lands. Disabled while there are no changes.
   */
  discardChanges(): void;
  /**
   * Shows the changes as saved and sends them in the background, leaving the panel open. Once the save lands, the
   * editor follows the playing item, unless it edits a selection that lasts or Edit tags… chose new items since, and
   * loads the tags again. Not while the server fails the compatibility check or runs without a library.
   */
  save(): void;

  toggleCategory(categoryId: string): void;
  /**
   * Moves a category to `to` among the categories shown that can move, until Save. Only it moves: the categories the
   * profile hides keep their order.
   */
  moveCategory(categoryId: string, to: number): void;
  /** Opens the New Category dialog. */
  addCategory(): void;
  typeNewCategoryName(text: string): void;
  /**
   * Closes the dialog, then asks which profiles show the new category, once a second profile exists, and adds it last,
   * before Uncategorized, holding the answer for Save. Does nothing while the name is empty or taken; the question's
   * Escape adds nothing.
   */
  saveNewCategory(): Promise<void>;
  cancelNewCategory(): void;

  /** Opens the Edit Category dialog. Not for Uncategorized. */
  editCategory(categoryId: string): void;
  typeCategoryName(text: string): void;
  chooseCategoryShowIn(choice: ShowInChoice): void;
  /**
   * Renames the category and holds its Show in until Save, or just closes when neither changed. Does nothing while the
   * name is empty or taken.
   */
  saveCategoryEdit(): void;
  cancelCategoryEdit(): void;
  /** Asks first, then deletes the category, its tags becoming Uncategorized, and closes the dialog. */
  deleteEditedCategory(): Promise<void>;
  /** Delete… in a category's menu: asks first, then deletes the category, its tags becoming Uncategorized. Not for Uncategorized. */
  deleteCategory(categoryId: string): Promise<void>;

  toggleTag(tagName: string, action: TagAction): void;
  typeNewTag(text: string): void;
  chooseNewTagCategory(categoryId: string): void;
  /**
   * New tag in this category, in a category's menu: chooses the category for the new tag and moves to its name, at once,
   * so a phone opens its keyboard.
   */
  newTagIn(categoryId: string): void;
  /**
   * Asks which profiles show the new tag, once a second profile exists, then creates it in the chosen category, until
   * Save, expanding the category so its chip shows. It doesn't put the tag on the playing item; the chip's add does.
   * Does nothing while the name has a problem; the question's Escape keeps the name in its field.
   */
  addTag(): Promise<void>;

  /** Opens the Edit Tag dialog, whose Save runs `onSaved`. */
  editTag(tagName: string, onSaved?: () => void): void;
  typeEditName(text: string): void;
  chooseEditCategory(categoryId: string): void;
  chooseEditShowIn(choice: ShowInChoice): void;
  /** Holds the rename, the move, and the Show in until Save. Does nothing while the name has a problem. */
  saveEdit(): void;
  cancelEdit(): void;
  /** Asks first about the tag as it was when the dialog opened, then deletes it and closes the dialog. */
  deleteEditedTag(): Promise<void>;
  /** Delete… in a tag's menu and in Edit {n} Tags: asks once, then deletes the tags. */
  deleteTags(tagNames: readonly string[]): Promise<void>;
  /** The tags' edits as their dialog starts them, from what the editor shows and holds. */
  startTagEdits(tagNames: readonly string[]): TagEditDraft[];
  /** Holds the edits until Save, as Edit Tag's Save holds its own. */
  holdTagEdits(edits: readonly TagEditDraft[]): void;

  /** Opens Auto Tag over the whole page, with its last scan. */
  openAutoTag(): void;
  /** The X: closes Auto Tag and keeps its last scan. Not while a scan runs. */
  closeAutoTag(): void;
  /** Cancel: clears the scan and closes Auto Tag. Not while a scan runs. */
  cancelAutoTag(): void;
  /**
   * Sends the selected files in the background, and shows them as having their tag, until another scan. A refused
   * apply puts the rows back. Not while a scan runs, nor while the server fails the compatibility check or runs without
   * a library.
   */
  applyAutoTag(): void;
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

export interface TagEditorOptions {
  store: AppStore;
  api: AppApi;
  connection: Pick<ServerConnection, "on">;
  /** The library's tiles, which a save changes, and its selection, which Edit tags… can point the tab at. */
  library: Pick<Library, "session" | "selection">;
  /** The Filter tab, whose unsaved changes take a tag renamed or deleted. */
  filter: Pick<FilterDialog, "reviseTags">;
  /** This device's memory, for the categories expanded and Scan full library. */
  device: DeviceStore;
  /** The in-app dialogs, for the confirmations, the creation question, and the notices of what failed. */
  dialogs: Pick<Dialogs, "confirm" | "notice" | "choose">;
  /** The one-off messages: a save that landed says so. */
  notifications: Pick<Notifications, "notify">;
  /** Ids for new categories. */
  newId?: () => string;
  /** The tag catalog the tabs share, which takes each catalog the editor loads. */
  tagCatalog?: Pick<TagCatalog, "take">;
}

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}

function emptyAutoTag(scanFull: boolean, viewAll: boolean): AutoTagState {
  return { scanFull, viewAll, rows: [], hasRun: false, scanning: false, status: "" };
}

export function createTagEditor(options: TagEditorOptions): TagEditor {
  const { store, api, connection, library, dialogs, notifications } = options;
  const newId = options.newId ?? (() => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`));

  const isOpen = signal(false);
  const autoTagOpen = signal(false);
  const view = signal<TagEditorView | null>(null);
  const reveal = createFieldReveal<"newTag">();
  let state: TagEditorState = {
    model: null,
    target: PLAYING,
    itemIds: [],
    itemName: "",
    order: [],
    orderChanged: false,
    itemTagChanges: new Map(),
    pending: createPendingTagEdits(),
    sentShowIn: null,
    expanded: new Set(options.device.read(EXPANDED_CATEGORIES_KEY, [] as string[], isIdList)),
    newTagName: "",
    newTagCategoryId: "",
    edit: null,
    editing: false,
    categoryEdit: null,
    newCategory: null,
    autoTag: emptyAutoTag(options.device.read(SCAN_FULL_LIBRARY_KEY, false, isBoolean), false)
  };

  const saves = createTagSaveSession();
  /** Saves and Auto Tag applies sent and not yet landed. The editor follows the playing item and loads the tags only once they land. */
  let savesInFlight = 0;
  /** Counts tag model loads, and saves, so only the latest load's reply is taken. */
  let loads = 0;
  /** Counts Auto Tag scans and their clearing, so a refused Apply only puts back rows a new scan hasn't replaced. */
  let scans = 0;
  /** What Edit Tag's Save runs, as its opener gave it. */
  let onEditSaved: (() => void) | undefined;

  function hasChanges(current: TagEditorState): boolean {
    return current.orderChanged || current.itemTagChanges.size > 0 || hasPendingTagEdits(current.pending);
  }

  /** The Show in choices the rows follow: those held for Save, over those saves on their way sent. */
  function rowShowIn(current: TagEditorState): HeldShowIn {
    const sent = current.sentShowIn;
    return sent
      ? {
          tagShowIn: new Map([...sent.tagShowIn, ...current.pending.tagShowIn]),
          categoryShowIn: new Map([...sent.categoryShowIn, ...current.pending.categoryShowIn])
        }
      : current.pending;
  }

  /**
   * Works out what the editor shows, and keeps the category order and the new tag's category as shown: the order
   * with categories dropped and added, and the first category shown when the chosen one is gone. The order and the
   * plan cover every category; only what renders leaves out the categories and tags the active profile hides.
   */
  function settle(next: TagEditorState): void {
    let categories: TagCategoryRow[] | null = null;
    let allCategories: TagCategory[] = [];
    let options: TagCategory[] = [];
    let editOptions: TagCategory[] = [];
    let tags: CatalogTag[] = [];
    const shown = tagRowsShown(store.profileHidden.peek(), store.activeProfile.peek(), rowShowIn(next));
    if (next.model) {
      const display = tagEditorDisplay(next.model, next.pending, next.order);
      tags = display.tags;
      allCategories = display.categories;
      categories = tagCategoryRows(display, next.expanded, next.itemTagChanges, next.model, { shown, held: next.pending });
      const offered = categoryOptions(display.categories);
      options = offered.filter((option) => shown.category(option.id));
      const ownCategoryId = next.edit?.oldCategoryId;
      editOptions = offered.filter((option) => option.id === ownCategoryId || shown.category(option.id));
      // With no category shown, a new tag goes to Uncategorized.
      const newTagCategoryId = options.some((option) => option.id === next.newTagCategoryId)
        ? next.newTagCategoryId
        : (options[0]?.id ?? "");
      // An order emptied to start over stays empty until the next tag model sets it.
      next = { ...next, order: next.order.length > 0 ? display.order : next.order, newTagCategoryId };
    }
    state = next;
    const editNameProblem = next.edit ? editTagNameProblem(next.edit.name, next.pending) : null;
    // New names are checked against the whole catalog, the categories and tags the profile hides included.
    const categoryEditProblem = next.categoryEdit
      ? categoryNameProblem(next.categoryEdit.name, allCategories, next.categoryEdit.categoryId, shown.category)
      : null;
    const newCategoryProblem = next.newCategory ? categoryNameProblem(next.newCategory.name, allCategories, null, shown.category) : null;
    const newTagProblem = newTagNameProblem(next.newTagName, tags, next.pending, shown.tag);
    const playingId = store.current.peek()?.itemId || "";
    const editsSeveral = next.target.kind === "selection";
    const editingFor = editsSeveral
      ? countText(next.itemIds.length, "item")
      : next.itemIds.length > 0 && next.itemIds[0] !== playingId
        ? next.itemName
        : null;
    view.value = {
      ...next,
      categories,
      categoryOptions: options,
      editCategoryOptions: editOptions,
      noModel: !next.model && hasChanges(next),
      savePending: hasChanges(next),
      results: autoTagResults(next.autoTag.rows, next.autoTag.viewAll, next.autoTag.hasRun),
      autoTagApplyPending: !next.autoTag.scanning && autoTagApplyPending(next.autoTag.rows, next.autoTag.hasRun),
      editingFor,
      editingForTitle: editsSeveral ? null : editingFor,
      editsSeveral,
      editNameProblem,
      editNameFlagged: isFlagged(editNameProblem),
      categoryEditProblem,
      categoryEditFlagged: isFlagged(categoryEditProblem),
      newCategoryProblem,
      newCategoryFlagged: isFlagged(newCategoryProblem),
      newTagProblem,
      newTagFlagged: isFlagged(newTagProblem),
      addTagDisabled: actionBlock(["newTag"], { newTag: newTagProblem }, ["newTag"]).disabled
    };
  }

  function update(change: Partial<TagEditorState>): void {
    settle({ ...state, ...change });
  }

  /** Replaces the Auto Tag rows, and the status as the results now read. */
  function updateRows(rows: AutoTagRow[], change: Partial<AutoTagState> = {}): void {
    const autoTag = { ...state.autoTag, ...change, rows };
    update({ autoTag: { ...autoTag, status: autoTagStatusAfterChange(rows, autoTag.viewAll, autoTag.hasRun, autoTag.status) } });
  }

  function cleared(): Pick<TagEditorState, "itemTagChanges" | "pending" | "orderChanged"> {
    return { itemTagChanges: new Map(), pending: createPendingTagEdits(), orderChanged: false };
  }

  /** Closes the Edit Tag, Edit Category, and New Category dialogs. Edit Tag keeps its fields. */
  function dialogsClosed(): Pick<TagEditorState, "editing" | "categoryEdit" | "newCategory"> {
    return { editing: false, categoryEdit: null, newCategory: null };
  }

  /** The categories expanded with these changed, which this device then remembers. */
  function withExpanded(ids: readonly string[], open: boolean): Set<string> {
    const expanded = new Set(state.expanded);
    for (const id of ids) {
      if (open) {
        expanded.add(id);
      } else {
        expanded.delete(id);
      }
    }
    options.device.write(EXPANDED_CATEGORIES_KEY, Array.from(expanded));
    return expanded;
  }

  /** Takes `change`; before the editor first opens, it only notes it. */
  function note(change: Partial<TagEditorState>): void {
    if (view.peek()) {
      update(change);
    } else {
      state = { ...state, ...change };
    }
  }

  /**
   * Settles what the tab edits, and says whether the items changed. Nothing moves while a save hasn't landed. A
   * selection that lasts gives its items; once it ends, the tab keeps them as chosen. Held adds or removes keep the
   * items, and so does a chosen tile or ended selection unless `mayLeaveChosen`, as when another item plays, a save
   * lands, or Discard changes. Otherwise the tab takes the playing item.
   */
  function settleTarget(mayLeaveChosen: boolean): boolean {
    if (savesInFlight > 0) {
      return false;
    }
    let target = state.target;
    if (target.kind === "selection" && target.live) {
      if (library.selection.active.peek()) {
        return take({ target, itemIds: library.selection.ids(), itemName: "" });
      }
      target = { kind: "selection", live: false };
    }
    if (state.itemTagChanges.size > 0 || (target.kind !== "playing" && !mayLeaveChosen)) {
      if (target !== state.target) {
        note({ target });
      }
      return false;
    }
    const current = store.current.peek();
    return take({ target: PLAYING, itemIds: current?.itemId ? [current.itemId] : [], itemName: current?.displayName || "" });
  }

  /** Whether `itemIds` are the items being edited, in the same order. */
  function editsItems(itemIds: readonly string[]): boolean {
    return itemIds.length === state.itemIds.length && itemIds.every((id, index) => id === state.itemIds[index]);
  }

  /** Takes a target and its items, and says whether the items changed. */
  function take(change: Pick<TagEditorState, "target" | "itemIds" | "itemName">): boolean {
    const same = editsItems(change.itemIds);
    if (!same || change.target !== state.target || change.itemName !== state.itemName) {
      note(same ? { target: change.target, itemName: change.itemName } : change);
    }
    return !same;
  }

  /**
   * Loads the tags of the item being edited; only the latest load is taken. Nothing loads while the server fails the
   * compatibility check or runs without a library.
   */
  async function loadModel(): Promise<void> {
    if (store.heldBack.peek()) {
      return;
    }
    const load = ++loads;
    // It asks with the items it edits, for how many of them hold each tag, so it can't share the catalog's own load,
    // which asks with none; the catalog takes the categories and tags it answers all the same.
    const loaded = (await api.postJson("/api/tag-editor/model", { itemIds: state.itemIds.slice() })) as TagEditorModel | null;
    const model = loaded || { categories: [], tags: [], tagCounts: [], itemCount: 0 };
    options.tagCatalog?.take(loaded);
    if (load === loads) {
      update({ model, order: state.order.length > 0 ? state.order : initialCategoryOrder(model) });
    }
  }

  /**
   * Loads the tags again, unless a save is on its way, which loads them once it lands, so a reply can't undo it. A
   * failure shows in the in-app notice as `failure`, with the server's reason when it gives one, except a 401, whose
   * pairing prompt is the thing to act on.
   */
  function reload(failure: string): void {
    if (savesInFlight > 0) {
      return;
    }
    loadModel().catch((error) => noticeRequestFailure(dialogs, failure, error));
  }

  /**
   * Settles what the tab edits, as `settleTarget` does, and while the tab shows, loads the tags when the items changed.
   * Says whether they changed.
   */
  function settleAndLoad(mayLeaveChosen: boolean): boolean {
    if (!settleTarget(mayLeaveChosen)) {
      return false;
    }
    if (isOpen.peek()) {
      reload("Tag editor unavailable");
    }
    return true;
  }

  /** Clears Auto Tag's scan, so an Apply sent from it no longer puts its rows back. */
  function clearScan(): void {
    scans += 1;
    update({ autoTag: emptyAutoTag(state.autoTag.scanFull, state.autoTag.viewAll) });
  }

  /**
   * A save or Auto Tag apply landed: the editor follows the playing item, unless it edits a selection that lasts or the
   * target changed since `sent` went, and while it shows, loads the tags again.
   */
  function saveLanded(sent: TagEditTarget): void {
    savesInFlight -= 1;
    // The rows follow the profile list again. `profilesChanged`, which brings the Show in choices the saves sent, comes
    // over the event stream, in no set order with the saves' answers, so a row can show as it was until it arrives.
    if (savesInFlight === 0 && state.sentShowIn) {
      update({ sentShowIn: null });
    }
    settleTarget(state.target === sent);
    if (isOpen.peek()) {
      reload("Tag load failed");
    }
  }

  // Tiles and filters the save changes.

  function loadedTagItems(): TaggedItem[] {
    return library.session.snapshot().items.map((item) => ({ id: item.id, tags: item.tags.slice() }));
  }

  function writeLoadedTagItems(items: readonly TaggedItem[]): void {
    library.session.writeTags(items.map((item) => ({ itemId: item.id, tags: item.tags })));
  }

  function tagFilterCanChangeMembership(): boolean {
    const applied = store.appliedFilter.peek();
    return (applied?.selectedTags?.length || 0) > 0 || (applied?.excludedTags?.length || 0) > 0;
  }

  function reloadOnLand(): boolean {
    return library.session.snapshot().inFlight || libraryQueryTagSaveEffect(store.appliedFilter.peek()) === "reload";
  }

  /**
   * Renames or removes a renamed or deleted tag in the presets, in place, then in the applied filter, which is replaced,
   * so the Filters line follows, and in the library's filter and the Filter tab's unsaved changes, as the server renames
   * or removes it in what each profile keeps. The preset dropdown is rebuilt.
   */
  function retargetFilters(step: TagSaveStep): void {
    let presetsChanged = false;
    for (const preset of store.filterPresets.peek()) {
      const filter = preset?.filterState as { selectedTags?: unknown; excludedTags?: unknown } | undefined;
      if (!filter || !Array.isArray(filter.selectedTags) || !Array.isArray(filter.excludedTags)) {
        continue;
      }
      presetsChanged = retargetTagFilter(filter.selectedTags, filter.excludedTags, step) || presetsChanged;
    }
    const applied = cloneFilterState(store.appliedFilter.peek());
    const filterChanged = retargetTagFilter(applied.selectedTags, applied.excludedTags, step);
    // Each profile's default filter takes the tag with the applied filter, so Default stays Default.
    batch(() => {
      store.reviseFilterTags((selected, excluded) => retargetTagFilter(selected, excluded, step));
      if (filterChanged) {
        store.appliedFilter.value = applied;
      }
    });
    library.session.reviseStoredFilter((selected, excluded) => {
      retargetTagFilter(selected, excluded, step);
    });
    options.filter.reviseTags((selected, excluded) => {
      retargetTagFilter(selected, excluded, step);
    });
    if (filterChanged || presetsChanged) {
      store.syncHeaderPresets();
    }
  }

  /**
   * A tag renamed or deleted, by this page's save or another client: the filters take the change, and a kept Auto Tag
   * scan, which may name the old tag, is cleared, so its Apply can't create the tag again. The editor's held changes
   * take it too, so Save doesn't send the old name back, and while the tab shows the tags load again. Other steps
   * change nothing.
   */
  function retargetTag(step: TagSaveStep): void {
    if (step.kind !== "rename-tag" && step.kind !== "delete-tag") {
      return;
    }
    // A rename that keeps the name only moves the tag to another category, as the server's event treats it. A rename
    // that only changes the case still retargets.
    if (step.kind === "rename-tag" && step.oldName.trim() === step.newName.trim()) {
      return;
    }
    retargetFilters(step);
    if (state.autoTag.hasRun && !state.autoTag.scanning) {
      clearScan();
    }
    const held = retargetHeldTag(state.itemTagChanges, state.pending, step);
    if (held.itemTagChanges !== state.itemTagChanges || held.pending !== state.pending) {
      update(held);
    }
    // A deleted tag's add or remove may have been the last one holding the item.
    if (!settleAndLoad(false) && isOpen.peek()) {
      reload("Tag load failed");
    }
  }

  /** Sends one step. Answers the count Tag apply answered, the named items in the library, and otherwise null. */
  async function postStep(handle: TagSaveHandle, step: TagSaveStep): Promise<number | null> {
    const request = tagSaveRequest(step);
    const response = await api.post(request.path, request.body);
    if (!response.ok) {
      throw await refusalError(response);
    }
    let count: number | null = null;
    if (step.kind === "apply-auto-tag") {
      saves.noteAutoTagResult(handle, autoTagAppliedFromResponse(await response.json().catch(() => null)));
    } else if (step.kind === "apply-item-tags") {
      const answer = (await response.json().catch(() => null)) as components["schemas"]["BulkChangeResponse"] | null;
      count = typeof answer?.count === "number" ? answer.count : null;
    }
    retargetTag(step);
    return count;
  }

  function projectLoadedTagItems(): void {
    const current = loadedTagItems();
    saves.project(current);
    writeLoadedTagItems(current);
  }

  function failSave(handle: TagSaveHandle, accepted: readonly TagSaveStep[]): boolean {
    const current = loadedTagItems();
    const rolledBack = saves.fail(handle, current, accepted);
    writeLoadedTagItems(current);
    return rolledBack;
  }

  /**
   * Sends the save's steps, and says whether the server took them all. A failed save shows its own error in the
   * in-app notice. A landed save says so, even when the library's reload after it fails, which the library reports:
   * one sent for the selected items whose Tag apply answered says how many items the server counted, and any other
   * says the changes applied.
   */
  async function saveInBackground(handle: TagSaveHandle, steps: TagSaveStep[], several: boolean): Promise<boolean> {
    let applied: number | null = null;
    const savedMessage = () => {
      const text = several && applied !== null ? `Updated tags on ${countText(applied, "item")}.` : SAVE_SUCCEEDED;
      notifications.notify({ kind: "actions", text, key: "tags" });
    };
    const result = await runTagEditorSave(steps, {
      async post(step) {
        applied = (await postStep(handle, step)) ?? applied;
      },
      label: (step) => tagSaveRequest(step).label
    });
    if (!result.ok) {
      // A step the server confirmed through its event before refusing a later one is not rolled back.
      if (failSave(handle, result.accepted)) {
        // A 401 has no failure to show: the pairing prompt shows instead.
        if (result.failure) {
          void dialogs.notice(result.failure.text, result.failure.logText);
        }
      } else {
        savedMessage();
      }
      return false;
    }
    projectLoadedTagItems();
    if (saves.succeed(handle, reloadOnLand()).reload) {
      try {
        await library.session.reloadLoaded();
      } catch {
        // The library reports its own failed load; the save has landed either way.
      }
    }
    savedMessage();
    return true;
  }

  /** An item-tags event: this page's own save, or another client's change, possibly a catalog rename or delete. */
  function applyItemTagsEvent(payload: any): void {
    const echo = {
      itemIds: payload.resolvedItemIds || payload.ResolvedItemIds || [],
      addedTags: payload.addedTags || payload.AddedTags || [],
      removedTags: payload.removedTags || payload.RemovedTags || []
    };
    const catalogReplacedTag = payload.catalogReplacedTag || payload.CatalogReplacedTag || null;
    handleIncomingItemTags(
      {
        resolvedItemIds: echo.itemIds,
        addedTags: echo.addedTags,
        removedTags: echo.removedTags,
        catalogReplacedTag,
        catalogReplacementTag: payload.catalogReplacementTag || payload.CatalogReplacementTag || null
      },
      {
        tagFilterCanChangeMembership,
        retarget: retargetTag,
        afterRetarget(handling) {
          const decision = saves.onEcho(echo, handling.hadTagFilter || reloadOnLand());
          if (decision.skipPatch) {
            projectLoadedTagItems();
            saves.sweep();
            if (decision.reload) {
              void library.session.reloadLoaded();
            }
            return;
          }
          saves.sweep();
          void library.session.applyTags({
            resolvedItemIds: echo.itemIds,
            addedTags: echo.addedTags,
            removedTags: echo.removedTags,
            catalogReplacedTag
          });
          if (handling.reloadBecauseFilterCleared) {
            void library.session.reloadLoaded();
          }
        }
      }
    );
  }

  connection.on("itemTagsChanged", applyItemTagsEvent);

  // A tab that showed while the server had no library loaded nothing, so while it shows it loads once the server is
  // ready, keeping its changes.
  connection.on("serverReady", () => {
    if (isOpen.peek()) {
      reload("Tag editor unavailable");
    }
  });

  /**
   * Whether a load for a server event can go: the tab shows without changes, no save is on its way, which loads once it
   * lands, and the server isn't held back.
   */
  function eventLoadCanGo(): boolean {
    return isOpen.peek() && !hasChanges(state) && savesInFlight === 0 && !store.heldBack.peek();
  }

  /**
   * Loads the tags again for a server event. A failure keeps what the tab shows and says nothing, sending one line to
   * the log naming the error's status or kind, never a name; a 401 has sent its own line and asked for pairing.
   */
  async function loadForEvents(): Promise<void> {
    if (!eventLoadCanGo()) {
      return;
    }
    try {
      await loadModel();
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) {
        void api.relayLog("warn", failureLine("tags=event-load-failed", error));
      }
    }
  }

  /** Loads the tags again once for a burst of server events. */
  const eventLoads = createCoalescedRefresh(loadForEvents);

  function requestEventLoad(): void {
    if (eventLoadCanGo()) {
      void eventLoads.request();
    }
  }

  // A catalog change, this page's own save's or another device's, can leave the tab's tags out of date. While it shows
  // without changes it loads again; with changes it keeps them, and a hidden tab loads when it next shows. A rename or
  // delete of a tag no file has comes only as a catalog change, without the old name, so a kept scan that names a tag
  // no longer in the catalog is cleared, and its Apply can't create the tag again.
  connection.on("tagCatalogChanged", (payload) => {
    requestEventLoad();
    const tags: unknown = payload?.tags ?? payload?.Tags;
    if (!Array.isArray(tags) || !state.autoTag.hasRun || state.autoTag.scanning) {
      return;
    }
    if (autoTagRowsLeftCatalog(state.autoTag.rows, tags.map((tag) => tag?.name ?? tag?.Name))) {
      clearScan();
    }
  });

  // Events missed can leave the tab's tags out of date, so it loads again as for a catalog change. The resync may have
  // replaced item-tags events this page's saves wait for, such as one past 1,000 items, so they stop waiting.
  connection.on("resyncRequired", () => {
    saves.forgetEchoes();
    requestEventLoad();
  });

  // The editor follows the playing item, and the line naming a held item follows it too.
  store.current.subscribe(() => {
    if (!settleAndLoad(true) && view.peek()) {
      update({});
    }
  });

  // While the tab edits a selection that lasts, it follows the selection's changes, and once selection ends, the
  // playing item, unless it holds adds or removes.
  library.selection.version.subscribe(() => {
    if (state.target.kind === "selection" && state.target.live) {
      settleAndLoad(true);
    }
  });

  function findCategory(categoryId: string): TagCategoryRow | undefined {
    return view.peek()?.categories?.find((category) => category.id === categoryId);
  }

  /** Asks once before deleting one tag or several. */
  function askToDeleteTags(tagNames: readonly string[]): Promise<boolean> {
    const message = tagNames.length === 1 ? `Delete tag "${tagNames[0]}"?` : `Delete ${countText(tagNames.length, "tag")}?`;
    return dialogs.confirm({ message, confirmLabel: "Delete", danger: true });
  }

  /** Asks before deleting a category, as Edit Category's Delete and a category's menu do. */
  function askToDeleteCategory(category: TagCategoryRow): Promise<boolean> {
    const message = `Delete category "${category.name || "Category"}"? Tags will become Uncategorized.`;
    return dialogs.confirm({ message, confirmLabel: "Delete", danger: true });
  }

  /**
   * Deletes tags, each with its held add or remove and Show in, as part of `change`, or only drops one and its renames
   * while Save hasn't created it. Any other keeps its renames, which another tag's may need, and Save deletes it last.
   */
  function holdTagDeletes(tagNames: readonly string[], change: Partial<TagEditorState>): void {
    const tags = editedTags(state.model, state.pending);
    const upsertTags = new Map(state.pending.upsertTags);
    let renameTags = state.pending.renameTags;
    const tagShowIn = new Map(state.pending.tagShowIn);
    const itemTagChanges = new Map(state.itemTagChanges);
    const deleteTags = new Map(state.pending.deleteTags);
    for (const name of tagNames) {
      const key = normalizeTagKey(name);
      const tag = tags.find((candidate) => normalizeTagKey(candidate.name) === key);
      if (tag?.newTag) {
        upsertTags.delete(normalizeTagKey(tag.newTag.name));
        renameTags = renameTags.filter((rename) => !tag.renames.includes(rename));
      } else {
        deleteTags.set(key, { name });
      }
      tagShowIn.delete(key);
      itemTagChanges.delete(key);
    }
    update({
      ...change,
      pending: { ...state.pending, deleteTags, upsertTags, renameTags, tagShowIn },
      itemTagChanges
    });
    // A deleted tag's add or remove may have been the last one holding the item.
    settleAndLoad(false);
  }

  function startTagEdits(tagNames: readonly string[]): TagEditDraft[] {
    const tags = state.model ? tagEditorDisplay(state.model, state.pending, state.order).tags : [];
    return tagNames.flatMap((tagName) => {
      const tag = tags.find((candidate) => candidate.name === tagName);
      if (!tag) {
        return [];
      }
      const { name, categoryId } = tag;
      const showIn =
        state.pending.tagShowIn.get(normalizeTagKey(name))?.choice ??
        tagShowInBase(state.model, state.pending, name, profileList(), store.newProfiles.peek());
      return [{ oldName: name, oldCategoryId: categoryId, name, categoryId, showIn }];
    });
  }

  /** Holds `edits` until Save, as part of `change`. The category a tag moves into expands, so the change is visible. */
  function holdTagEdits(edits: readonly TagEditDraft[], change: Partial<TagEditorState> = {}): void {
    const profiles = profileList();
    const newProfiles = store.newProfiles.peek();
    const pending = edits.reduce((held, edit) => withTagEdit(state.model, held, edit, profiles, newProfiles), state.pending);
    // Save sends renames first, so a renamed tag's held add or remove takes its new name.
    const itemTagChanges = edits.reduce(
      (held, { oldName, name }) => moveHeld(held, normalizeTagKey(oldName), normalizeTagKey(name), (entry) => ({ ...entry, name: name.trim() })),
      state.itemTagChanges
    );
    const movedInto = edits.filter((edit) => edit.categoryId !== edit.oldCategoryId).map((edit) => edit.categoryId);
    update({ ...change, pending, itemTagChanges, ...(movedInto.length > 0 ? { expanded: withExpanded(movedInto, true) } : {}) });
  }

  /**
   * Deletes a category, its tags becoming Uncategorized, and drops its held Show in, as part of `change`, or only drops
   * it while Save hasn't created it. Uncategorized expands when tags move into it, so the change is visible.
   */
  function deleteCategory(categoryId: string, change: Partial<TagEditorState>): void {
    const upsertCategories = new Map(state.pending.upsertCategories);
    upsertCategories.delete(categoryId);
    const categoryShowIn = new Map(state.pending.categoryShowIn);
    categoryShowIn.delete(categoryId);
    // A category Save hasn't created yet is only dropped: the server has no category to delete.
    const saved = (state.model?.categories ?? []).some((category) => category.id === categoryId);
    const deleteCategoryIds = saved ? new Set(state.pending.deleteCategoryIds).add(categoryId) : state.pending.deleteCategoryIds;
    const hadTags = (findCategory(categoryId)?.chips.length ?? 0) > 0;
    update({
      ...change,
      ...(hadTags ? { expanded: withExpanded([UNCATEGORIZED_CATEGORY_ID], true) } : {}),
      pending: { ...state.pending, deleteCategoryIds, upsertCategories, categoryShowIn },
      order: state.order.filter((id) => id !== categoryId)
    });
  }

  function profileList() {
    return store.profiles.peek() ?? [];
  }

  const editor: TagEditor = {
    isOpen,
    autoTagOpen,
    view,
    reveal,

    open() {
      settleTarget(false);
      // A moved category keeps its place; otherwise the categories take the order of the tags about to load.
      update({ order: state.orderChanged ? state.order : [] });
      isOpen.value = true;
      reload("Tag editor unavailable");
    },

    close() {
      if (!isOpen.peek()) {
        return;
      }
      update(dialogsClosed());
      isOpen.value = false;
    },

    async editTags(bulk) {
      const several = bulk.kind === "selection";
      // Adds and removes held for other items would land on these, so they go first, after asking.
      const same = several
        ? state.target.kind === "selection" && state.target.live
        : state.target.kind !== "selection" && state.itemIds.length === 1 && state.itemIds[0] === bulk.itemId;
      if (state.itemTagChanges.size > 0 && !same) {
        if (!(await dialogs.confirm(DISCARD_CHANGES))) {
          return false;
        }
        // The catalog changes and the category order stay.
        update({ itemTagChanges: new Map() });
      }
      const itemIds = several ? library.selection.ids() : [bulk.itemId];
      const tile = several ? undefined : library.session.snapshot().items.find((item) => item.id === bulk.itemId);
      const change: Partial<TagEditorState> = {
        target: several ? { kind: "selection", live: true } : { kind: "item" },
        itemIds,
        itemName: tile?.fileName ?? ""
      };
      // Until the new items' counts load, which waits for a save on its way, their chips show no tag and Add and Remove
      // stay disabled, rather than show the last items' states.
      if (state.model && !editsItems(itemIds)) {
        change.model = { ...state.model, tagCounts: [], itemCount: 0 };
      }
      note(change);
      return true;
    },

    discardChanges() {
      update({
        ...cleared(),
        ...dialogsClosed(),
        order: []
      });
      settleTarget(true);
      reload("Tag load failed");
    },

    save() {
      if (!hasChanges(state) || store.heldBack.peek()) {
        return;
      }
      const steps = planTagEdits({
        model: state.model,
        pending: state.pending,
        order: state.order,
        itemTagChanges: state.itemTagChanges,
        itemIds: state.itemIds.slice(),
        profiles: profileList(),
        newProfiles: store.newProfiles.peek(),
        clientId: store.identity.clientId
      });
      if (steps.length === 0) {
        // The changes cancel out, so they are dropped, and their dots go, as an undo of the last one would.
        update(cleared());
        settleAndLoad(false);
        void dialogs.notice("No tag changes to save.");
        return;
      }
      const loaded = loadedTagItems();
      const handle = saves.begin(loaded, steps, false, tagFilterCanChangeMembership());
      writeLoadedTagItems(loaded);
      // The editor shows the changes as saved until the tags load again once the save lands. A load sent before now
      // answers with the tags as they were, so its reply is dropped.
      const before = state.model;
      const model = savedTagModel(state.model, state.pending, state.order, state.itemTagChanges);
      const sent = state.target;
      loads += 1;
      // Rows a held Show in hides stay hidden until the save lands, when the profile list has the choice.
      update({ model, order: initialCategoryOrder(model), sentShowIn: rowShowIn(state), ...cleared() });
      savesInFlight += 1;
      void saveInBackground(handle, steps, sent.kind === "selection").then((saved) => {
        // A refused save shows the tags as they were, unless they have loaded since, in case they can't load again.
        if (!saved && state.model === model) {
          update({ model: before, order: before ? initialCategoryOrder(before) : [] });
        }
        saveLanded(sent);
      });
    },

    toggleCategory(categoryId) {
      update({ expanded: withExpanded([categoryId], !state.expanded.has(categoryId)) });
    },

    moveCategory(categoryId, to) {
      const shown = (view.peek()?.categories ?? []).map((category) => category.id);
      const order = moveCategoryInOrder(state.order, shown, categoryId, to);
      if (order) {
        update({ order, orderChanged: true });
      }
    },

    addCategory() {
      update({ newCategory: { name: "" } });
    },

    typeNewCategoryName(text) {
      if (state.newCategory) {
        update({ newCategory: { name: text } });
      }
    },

    async saveNewCategory() {
      if (!state.newCategory || view.peek()?.newCategoryProblem) {
        return;
      }
      const name = state.newCategory.name.trim();
      update({ newCategory: null });
      const answer = await askWhichProfiles(store, dialogs, "category", name);
      if (!answer) {
        return;
      }
      const id = newId();
      const upsertCategories = new Map(state.pending.upsertCategories).set(id, {
        id,
        name,
        sortOrder: state.order.length,
        onlyProfileId: answer.onlyProfileId
      });
      update({ pending: { ...state.pending, upsertCategories }, order: addCategoryToOrder(state.order, id) });
    },

    cancelNewCategory() {
      update({ newCategory: null });
    },

    editCategory(categoryId) {
      const category = findCategory(categoryId);
      if (!category || category.uncategorized) {
        return;
      }
      const showIn =
        state.pending.categoryShowIn.get(categoryId) ??
        categoryShowInBase(state.model, state.pending, categoryId, profileList(), store.newProfiles.peek());
      update({ categoryEdit: { categoryId, name: category.name.trim(), showIn } });
    },

    typeCategoryName(text) {
      if (state.categoryEdit) {
        update({ categoryEdit: { ...state.categoryEdit, name: text } });
      }
    },

    chooseCategoryShowIn(choice) {
      if (state.categoryEdit) {
        update({ categoryEdit: { ...state.categoryEdit, showIn: choice } });
      }
    },

    saveCategoryEdit() {
      const edit = state.categoryEdit;
      if (!edit || view.peek()?.categoryEditProblem) {
        return;
      }
      const category = findCategory(edit.categoryId);
      if (!category) {
        update({ categoryEdit: null });
        return;
      }
      // A Show in put back as it was saved holds nothing.
      const base = categoryShowInBase(state.model, state.pending, edit.categoryId, profileList(), store.newProfiles.peek());
      const categoryShowIn = new Map(state.pending.categoryShowIn);
      if (sameShowIn(edit.showIn, base)) {
        categoryShowIn.delete(edit.categoryId);
      } else {
        categoryShowIn.set(edit.categoryId, edit.showIn);
      }
      const name = edit.name.trim();
      let upsertCategories = state.pending.upsertCategories;
      if (name !== category.name.trim()) {
        const sortOrder = Math.max(0, state.order.indexOf(edit.categoryId));
        // A new category keeps its creation question's answer.
        const held = upsertCategories.get(edit.categoryId);
        upsertCategories = new Map(upsertCategories).set(edit.categoryId, { ...held, id: edit.categoryId, name, sortOrder });
      }
      update({ pending: { ...state.pending, upsertCategories, categoryShowIn }, categoryEdit: null });
    },

    cancelCategoryEdit() {
      update({ categoryEdit: null });
    },

    async deleteEditedCategory() {
      const category = state.categoryEdit ? findCategory(state.categoryEdit.categoryId) : undefined;
      if (!category || category.uncategorized || !(await askToDeleteCategory(category))) {
        return;
      }
      // The dialog may have closed while it asked.
      if (state.categoryEdit?.categoryId === category.id) {
        deleteCategory(category.id, { categoryEdit: null });
      }
    },

    async deleteCategory(categoryId) {
      const category = findCategory(categoryId);
      if (category && !category.uncategorized && (await askToDeleteCategory(category))) {
        deleteCategory(category.id, {});
      }
    },

    toggleTag(tagName, action) {
      update({ itemTagChanges: toggleItemTagChange(state.itemTagChanges, tagName, action) });
      // Undoing the last add or remove ends the hold on the playing item; a chosen tile or selection stays.
      settleAndLoad(false);
    },

    typeNewTag(text) {
      update({ newTagName: text });
    },

    chooseNewTagCategory(categoryId) {
      update({ newTagCategoryId: categoryId });
    },

    newTagIn(categoryId) {
      update({ newTagCategoryId: categoryId });
      reveal.reveal("newTag");
    },

    async addTag() {
      const current = view.peek();
      if (!current || current.addTagDisabled) {
        return;
      }
      const name = state.newTagName.trim();
      const categoryId = state.newTagCategoryId || UNCATEGORIZED_CATEGORY_ID;
      const answer = await askWhichProfiles(store, dialogs, "tag", name);
      // Another device may have given a tag the name while the question asked.
      if (!answer || view.peek()?.addTagDisabled) {
        return;
      }
      const key = normalizeTagKey(name);
      const upsertTags = new Map(state.pending.upsertTags).set(key, { name, categoryId, onlyProfileId: answer.onlyProfileId });
      const expanded = state.expanded.has(categoryId) ? state.expanded : withExpanded([categoryId], true);
      update({ pending: { ...state.pending, upsertTags }, expanded, newTagName: "" });
    },

    editTag(tagName, onSaved) {
      // The dialog offers the tag's own category and the ones shown.
      const [edit] = startTagEdits([tagName]);
      if (edit) {
        onEditSaved = onSaved;
        update({ edit, editing: true });
      }
    },

    typeEditName(text) {
      if (state.edit && state.editing) {
        update({ edit: { ...state.edit, name: text } });
      }
    },

    chooseEditCategory(categoryId) {
      if (state.edit && state.editing) {
        update({ edit: { ...state.edit, categoryId } });
      }
    },

    chooseEditShowIn(choice) {
      if (state.edit && state.editing) {
        update({ edit: { ...state.edit, showIn: choice } });
      }
    },

    saveEdit() {
      const edit = state.edit;
      if (!edit || !state.editing || view.peek()?.editNameProblem) {
        return;
      }
      holdTagEdits([edit], { editing: false });
      onEditSaved?.();
    },

    cancelEdit() {
      update({ editing: false });
    },

    async deleteEditedTag() {
      const edit = state.edit;
      if (!edit || !state.editing || !(await askToDeleteTags([edit.oldName]))) {
        return;
      }
      // The dialog may have closed while it asked.
      if (state.editing) {
        holdTagDeletes([edit.oldName], { editing: false });
      }
    },

    async deleteTags(tagNames) {
      if (await askToDeleteTags(tagNames)) {
        holdTagDeletes(tagNames, {});
      }
    },

    startTagEdits,
    holdTagEdits: (edits) => holdTagEdits(edits),

    openAutoTag() {
      autoTagOpen.value = true;
    },

    closeAutoTag() {
      if (!state.autoTag.scanning) {
        autoTagOpen.value = false;
      }
    },

    cancelAutoTag() {
      if (state.autoTag.scanning) {
        return;
      }
      clearScan();
      autoTagOpen.value = false;
    },

    applyAutoTag() {
      const autoTag = state.autoTag;
      if (autoTag.scanning || !autoTagApplyPending(autoTag.rows, autoTag.hasRun) || store.heldBack.peek()) {
        return;
      }
      const steps = planAutoTagApply(autoTagAssignments(autoTag.rows));
      if (steps.length === 0) {
        return;
      }
      const loaded = loadedTagItems();
      const handle = saves.begin(loaded, steps, false, tagFilterCanChangeMembership());
      writeLoadedTagItems(loaded);
      const sent = autoTag.rows;
      const target = state.target;
      const scan = scans;
      const applied = autoTagRowsAfterApply(sent, autoTag.viewAll);
      update({ autoTag: { ...autoTag, rows: applied, status: autoTagSummary(applied, autoTag.viewAll) } });
      savesInFlight += 1;
      void saveInBackground(handle, steps, false).then((saved) => {
        // Unless a new scan has replaced them, a refused apply shows the files it sent as without their tag again.
        if (!saved && scans === scan) {
          const rows = autoTagRowsAfterRefusal(state.autoTag.rows, sent);
          update({ autoTag: { ...state.autoTag, rows, status: autoTagSummary(rows, state.autoTag.viewAll) } });
        }
        saveLanded(target);
      });
    },

    setScanFullLibrary(checked) {
      options.device.write(SCAN_FULL_LIBRARY_KEY, checked);
      update({ autoTag: { ...state.autoTag, scanFull: checked } });
    },

    setViewAll(checked) {
      updateRows(collapseEmptyAutoTagRows(state.autoTag.rows, checked), { viewAll: checked });
    },

    selectAll() {
      updateRows(selectAllAutoTagFiles(state.autoTag.rows, true));
    },

    deselectAll() {
      updateRows(selectAllAutoTagFiles(state.autoTag.rows, false));
    },

    async scan() {
      if (state.autoTag.scanning || store.heldBack.peek()) {
        return;
      }
      update({ autoTag: { ...state.autoTag, scanning: true, status: AUTO_TAG_SCANNING } });
      // A profile switch clears the scan while it runs, and its rows, from the old profile's sources, then go unshown.
      const started = scans;
      let rows: AutoTagRow[];
      try {
        rows = autoTagRowsFromScan(
          await api.postJson("/api/autotag/scan", createAutoTagScanRequest(state.autoTag.scanFull, store.activeProfileId.peek()))
        );
      } catch (error) {
        if (scans !== started) {
          return;
        }
        // A failed scan shows its failure in place, and relays it, with the results as before any scan and nothing to
        // apply. A 401 shows nothing there, since the pairing prompt, which the request has asked for, is the only thing
        // to show.
        scans += 1;
        let status = "";
        if (!(error instanceof UnauthorizedError)) {
          const failure = requestFailure("Scan failed", error);
          status = failure.text;
          store.relayStatus(failure.logText);
        }
        update({ autoTag: { ...state.autoTag, rows: [], hasRun: false, scanning: false, status } });
        return;
      }
      if (scans !== started) {
        return;
      }
      scans += 1;
      // The scan's summary replaces "Scanning…", even when every match already has its tag and no row shows.
      update({ autoTag: { ...state.autoTag, rows, hasRun: true, scanning: false, status: autoTagSummary(rows, state.autoTag.viewAll) } });
    },

    toggleRowExpanded(rowId) {
      updateRows(state.autoTag.rows.map((row) => (row.rowId === rowId ? { ...row, expanded: !row.expanded } : row)));
    },

    checkRow(rowId, checked) {
      updateRows(state.autoTag.rows.map((row) => (row.rowId === rowId ? selectRowFiles(row, checked) : row)));
    },

    checkFile(rowId, itemId, checked) {
      if (!itemId) {
        return;
      }
      updateRows(state.autoTag.rows.map((row) => (row.rowId === rowId ? selectFile(row, itemId, checked) : row)));
    }
  };

  // A profile switch drops the tab's unsaved changes, which its "Discard changes?" asked about, and Auto Tag's kept scan,
  // which covered the old profile's sources.
  store.on("profileSwitched", () => {
    editor.discardChanges();
    clearScan();
  });
  // A change to what the active profile shows, its sources or the tags and categories it hides, as another device's
  // Show in or Edit Profile makes it, drops the kept scan too.
  store.on("profileViewChanged", clearScan);
  // The rows show what the active profile shows, whenever what it hides changes: the first profile list, which can
  // come after the tags, another device's change, or the tag catalog placing a hidden category's tags. The tab keeps
  // its unsaved changes.
  store.profileHidden.subscribe(() => {
    if (view.peek()) {
      update({});
    }
  });

  return editor;
}

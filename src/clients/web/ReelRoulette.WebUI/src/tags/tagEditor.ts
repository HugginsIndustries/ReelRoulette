import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { noticeRequestFailure, refusalError } from "../api/serverRequest";
import { DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import type { BulkTarget } from "../library/bulkActions";
import { shownName } from "../library/itemMetadata";
import type { Library } from "../library/library";
import { libraryQueryTagSaveEffect } from "../library/libraryQuerySession";
import { mutateItemState } from "../logging/itemStateLog";
import type { Notifications } from "../notifications/notifications";
import { playingFileName, playingName } from "../playback/nowPlaying";
import { sameShowIn, type ShowInChoice } from "../profiles/profileVisibility";
import {
  createTagSaveSession,
  runTagEditorSave,
  type CatalogChangeStep,
  type TagSaveHandle,
  type TagSaveStep,
  type TaggedItem
} from "../library/tagSave";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { createCoalescedRefresh } from "../state/coalescedRefresh";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection } from "../state/serverConnection";
import { countText } from "../text/countText";
import type { ServerEventPayloads } from "../types/serverContracts";
import { actionBlock, createFieldReveal, isFlagged, type FieldProblem, type FieldReveal } from "../validation/fieldValidation";
import type { TagCatalog } from "./tagCatalog";
import { tagCatalogChange, type TagCatalogChange } from "./tagCatalogChange";
import { tagNameInText } from "./tagNameText";
import {
  addCategoryToOrder,
  categoryDeleteMerges,
  categoryDeleteMergeText,
  categoryNameProblem,
  categoryOptions,
  categoryShowInBase,
  createPendingTagEdits,
  editTagNameProblem,
  hasPendingTagEdits,
  initialCategoryOrder,
  itemTagChangesAfterMerges,
  moveCategoryInOrder,
  newTagNameProblem,
  planTagEdits,
  reviseHeldTags,
  savedTagModel,
  tagCategoryRows,
  tagEditorDisplay,
  tagRowsShown,
  tagSaveRequest,
  tagShowInBase,
  toggleItemTagChange,
  withoutUnnamedNewCategories,
  withTagDeletes,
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
import { UNCATEGORIZED_CATEGORY_ID, UNCATEGORIZED_CATEGORY_NAME } from "./uncategorized";

const EXPANDED_CATEGORIES_KEY = "tags.expandedCategories";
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
  /**
   * The name of the one item being edited, its title or else its file's name without the extension, for the line that
   * names it while it isn't the one playing.
   */
  itemName: string;
  /** That item's file's name, whose name without the extension the line names it by once its title is cleared. */
  itemFileName: string;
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
  /**
   * The bold part of the line "Editing tags for …": how many items, for the selected items, or the name of the item
   * being edited, its title or else its file's name without the extension, while it isn't the one playing; null hides
   * the line.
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
 * in the background, as it does Auto Tag's Apply. The panel shows and hides the tab, and the editor keeps its changes
 * while it is hidden. It follows the playing item unless it holds changes to its items' tags or Edit tags… chose a tile
 * or the selection.
 */
export interface TagEditor {
  /** Whether the Tags tab shows. */
  readonly isOpen: ReadonlySignal<boolean>;
  /** Null before the editor first opens. */
  readonly view: ReadonlySignal<TagEditorView | null>;
  /**
   * A reload would lose what the editor holds beyond its unsaved changes: a new tag's name typed, or Edit Tag, Edit
   * Category, or New Category open.
   */
  readonly holdsReload: ReadonlySignal<boolean>;
  /** Moves to the footer's new tag name, which New tag in this category does. */
  readonly reveal: FieldReveal<"newTag">;

  /**
   * The tab shows: loads the tags of the item it edits, which it doesn't while the server runs without a library, nor
   * while a save is on its way, which loads them once it lands. A tab that shows while the server has no library loads
   * once it is ready. Its changes are as it was left with them.
   *
   * While it shows, a tag catalog change loads the tags again, keeping its changes, and a resync does while it has none,
   * or, while it has some, once the catalog after the resync comes, once for a burst of them. Such a load that fails
   * keeps what the tab shows, says nothing, and sends one line to the log. A hidden tab loads when it next shows.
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
   * loads the tags again. Not while the server runs without a library.
   */
  save(): void;
  /**
   * Sends Auto Tag's Apply in the background as a save of its own, and calls `onRefused` if the server refuses it. Once
   * it lands, the editor follows the playing item and loads the tags again, as after Save.
   */
  saveAutoTag(steps: TagSaveStep[], onRefused: () => void): void;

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
   * Closes the dialog and adds the category last, before Uncategorized, until Save, shown in every profile. Does nothing
   * while the name is empty or taken.
   */
  saveNewCategory(): void;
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

  toggleTag(tagId: string, action: TagAction): void;
  typeNewTag(text: string): void;
  chooseNewTagCategory(categoryId: string): void;
  /**
   * New tag in this category, in a category's menu: chooses the category for the new tag and moves to its name, at once,
   * so a phone opens its keyboard.
   */
  newTagIn(categoryId: string): void;
  /**
   * Creates the new tag in the chosen category, until Save, shown in every profile, expanding the category so its chip
   * shows. It doesn't put the tag on the playing item; the chip's add does. Does nothing while the name has a problem.
   */
  addTag(): void;

  /** Opens the Edit Tag dialog, whose Save runs `onSaved`. */
  editTag(tagId: string, onSaved?: () => void): void;
  typeEditName(text: string): void;
  chooseEditCategory(categoryId: string): void;
  chooseEditShowIn(choice: ShowInChoice): void;
  /** Holds the rename, the move, and the Show in until Save. Does nothing while the name has a problem. */
  saveEdit(): void;
  cancelEdit(): void;
  /** Asks first about the tag as it was when the dialog opened, then deletes it and closes the dialog. */
  deleteEditedTag(): Promise<void>;
  /** Delete… in a tag's menu and in Edit {n} Tags: asks once, then deletes the tags. */
  deleteTags(tagIds: readonly string[]): Promise<void>;
  /** The tags' edits as their dialog starts them, from what the editor shows and holds. */
  startTagEdits(tagIds: readonly string[]): TagEditDraft[];
  /** Holds the edits until Save, as Edit Tag's Save holds its own. */
  holdTagEdits(edits: readonly TagEditDraft[]): void;
}

export interface TagEditorOptions {
  store: AppStore;
  api: AppApi;
  connection: Pick<ServerConnection, "on">;
  /** The library's tiles, which a save changes, and its selection, which Edit tags… can point the tab at. */
  library: Pick<Library, "session" | "selection" | "loadedItem">;
  /** This device's memory, for the categories expanded. */
  device: DeviceStore;
  /** The in-app dialogs, for the confirmations and the notices of what failed. */
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  /** The one-off messages: a save that landed says so. */
  notifications: Pick<Notifications, "notify">;
  /** Ids for new categories. */
  newId?: () => string;
  /** The tag catalog the tabs share, which takes each catalog the editor loads and gives the catalog after a resync. */
  tagCatalog?: Pick<TagCatalog, "take" | "onResynced">;
}

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}

export function createTagEditor(options: TagEditorOptions): TagEditor {
  const { store, api, connection, library, dialogs, notifications } = options;
  const newId = options.newId ?? (() => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`));

  const isOpen = signal(false);
  const view = signal<TagEditorView | null>(null);
  const reveal = createFieldReveal<"newTag">();
  let state: TagEditorState = {
    model: null,
    target: PLAYING,
    itemIds: [],
    itemName: "",
    itemFileName: "",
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
    newCategory: null
  };

  const saves = createTagSaveSession();
  /** Saves and Auto Tag applies sent and not yet landed. The editor follows the playing item and loads the tags only once they land. */
  let savesInFlight = 0;
  /** Counts tag model loads, and saves, so only the latest load's reply is taken. */
  let loads = 0;
  /** Whether the tag catalog changed since the tags last loaded, which the tab follows even while it holds changes. */
  let catalogChanged = false;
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
    let newTagCategory: TagCategory = { id: UNCATEGORIZED_CATEGORY_ID, name: UNCATEGORIZED_CATEGORY_NAME, sortOrder: 0 };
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
      newTagCategory = offered.find((option) => option.id === newTagCategoryId) ?? newTagCategory;
      // An order emptied to start over stays empty until the next tag model sets it.
      next = { ...next, order: next.order.length > 0 ? display.order : next.order, newTagCategoryId };
    }
    state = next;
    const editNameProblem = next.edit ? editTagNameProblem(next.edit.name) : null;
    // New names are checked against the whole catalog, the categories and tags the profile hides included: a category's
    // against every category, and a tag's against every tag in the category chosen for it.
    const categoryEditProblem = next.categoryEdit
      ? categoryNameProblem(next.categoryEdit.name, allCategories, next.categoryEdit.categoryId, shown.category)
      : null;
    const newCategoryProblem = next.newCategory ? categoryNameProblem(next.newCategory.name, allCategories, null, shown.category) : null;
    const newTagProblem = newTagNameProblem(next.newTagName, newTagCategory, tags, shown.tag);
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
        return take({ target, itemIds: library.selection.ids(), itemName: "", itemFileName: "" });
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
    return take({
      target: PLAYING,
      itemIds: current?.itemId ? [current.itemId] : [],
      itemName: current ? playingName(current) : "",
      itemFileName: current ? playingFileName(current) : ""
    });
  }

  /** Whether `itemIds` are the items being edited, in the same order. */
  function editsItems(itemIds: readonly string[]): boolean {
    return itemIds.length === state.itemIds.length && itemIds.every((id, index) => id === state.itemIds[index]);
  }

  /** Takes a target and its items, and says whether the items changed. */
  function take(change: Pick<TagEditorState, "target" | "itemIds" | "itemName" | "itemFileName">): boolean {
    const same = editsItems(change.itemIds);
    if (!same || change.target !== state.target || change.itemName !== state.itemName) {
      note(same ? { target: change.target, itemName: change.itemName, itemFileName: change.itemFileName } : change);
    }
    return !same;
  }

  /**
   * Loads the tags of the item being edited; only the latest load is taken. Nothing loads while the server runs
   * without a library.
   */
  async function loadModel(): Promise<void> {
    if (store.noLibrary.peek()) {
      return;
    }
    const load = ++loads;
    // It asks with the items it edits, for how many of them hold each tag, so it can't share the catalog's own load,
    // which asks with none; the catalog takes the categories and tags it answers all the same.
    catalogChanged = false;
    const model = await api.postJson("/api/tag-editor/model", { itemIds: state.itemIds.slice() });
    options.tagCatalog?.take(model);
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

  // Tiles the save changes.

  function loadedTagItems(): TaggedItem[] {
    return library.session.snapshot().items.map((item) => ({ id: item.id, tagIds: item.tagIds.slice() }));
  }

  function writeLoadedTagItems(items: readonly TaggedItem[]): void {
    library.session.writeTags(items.map((item) => ({ itemId: item.id, tagIds: item.tagIds })));
  }

  function tagFilterCanChangeMembership(): boolean {
    const applied = store.appliedFilter.peek();
    return applied.includedTagIds.length > 0 || applied.excludedTagIds.length > 0;
  }

  function reloadOnLand(): boolean {
    return library.session.snapshot().inFlight || libraryQueryTagSaveEffect(store.appliedFilter.peek()) === "reload";
  }

  /** Sends one step. Answers the count Tag apply answered, the named items in the library, and otherwise null. */
  async function postStep(handle: TagSaveHandle, step: TagSaveStep): Promise<number | null> {
    const request = tagSaveRequest(step);
    let count: number | null = null;
    // Auto-tag apply answers the tags it wrote, and Tag apply how many of the items are in the library.
    if (request.route === "/api/autotag/apply") {
      const { applied } = await mutateItemState(
        api.log,
        { change: "autoTags" },
        (trace) => api.postJson("/api/autotag/apply", request.body, { trace }),
        (answer) => new Set(answer.applied.flatMap((assignment) => assignment.changedItemIds)).size
      );
      saves.noteAutoTagResult(handle, applied);
    } else if (request.route === "/api/tag-editor/apply-item-tags") {
      ({ count } = await mutateItemState(
        api.log,
        { change: "tags" },
        (trace) => api.postJson("/api/tag-editor/apply-item-tags", request.body, { trace }),
        (answer) => answer.count
      ));
    } else {
      const response = await api.post(request.route, request.body);
      if (!response.ok) {
        throw await refusalError(response);
      }
    }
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
          void dialogs.notice(result.failure);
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

  /**
   * Updates the loaded tiles and sends the steps in the background. If the server refuses them, `onRefused` runs before
   * the editor takes the save as landed.
   */
  function startSave(steps: TagSaveStep[], onRefused: () => void): void {
    const loaded = loadedTagItems();
    const handle = saves.begin(loaded, steps, false, tagFilterCanChangeMembership());
    writeLoadedTagItems(loaded);
    const sent = state.target;
    savesInFlight += 1;
    void saveInBackground(handle, steps, sent.kind === "selection").then((saved) => {
      if (!saved) {
        onRefused();
      }
      saveLanded(sent);
    });
  }

  /** An item-tags event: this page's own save's, whose tiles it already shows, or another client's change. */
  function applyItemTagsEvent(payload: ServerEventPayloads["itemTagsChanged"]): void {
    const echo = { itemIds: payload.resolvedItemIds, addedTagIds: payload.addedTagIds, removedTagIds: payload.removedTagIds };
    const decision = saves.onEcho(echo, tagFilterCanChangeMembership() || reloadOnLand());
    saves.sweep();
    if (decision.skipPatch) {
      projectLoadedTagItems();
      if (decision.reload) {
        void library.session.reloadLoaded();
      }
      return;
    }
    void library.session.applyTags(payload);
  }

  connection.on("itemTagsChanged", applyItemTagsEvent);
  // A new title for the one item the tab edits names it anew.
  connection.on("itemMetadataChanged", (payload) => {
    const change = state.target.kind === "item" ? payload.items.find((item) => item.itemId === state.itemIds[0]) : undefined;
    if (change) {
      note({ itemName: shownName(change.metadata.title, state.itemFileName) });
    }
  });

  // A tab that showed while the server had no library loaded nothing, so while it shows it loads once the server is
  // ready, keeping its changes.
  connection.on("serverReady", () => {
    if (isOpen.peek()) {
      reload("Tag editor unavailable");
    }
  });

  /**
   * Whether a load for a server event can go: the tab shows, without changes unless the catalog changed, no save is on
   * its way, which loads once it lands, and the server has a library.
   */
  function eventLoadCanGo(): boolean {
    return isOpen.peek() && (catalogChanged || !hasChanges(state)) && savesInFlight === 0 && !store.noLibrary.peek();
  }

  /**
   * Loads the tags again for a server event. A failure keeps what the tab shows and says nothing.
   */
  async function loadForEvents(): Promise<void> {
    if (!eventLoadCanGo()) {
      return;
    }
    try {
      await loadModel();
    } catch {
      // The tab keeps what it shows.
    }
  }

  /** Loads the tags again once for a burst of server events. */
  const eventLoads = createCoalescedRefresh(connection, loadForEvents);

  function requestEventLoad(): void {
    if (eventLoadCanGo()) {
      void eventLoads.request();
    }
  }

  // A catalog change, this page's own save's or another device's, can leave the tab's tags out of date. The held changes
  // follow a merge to the tag merged into and drop a tag the catalog no longer has, so Save sends no tag it lacks, and
  // while the tab shows it loads again, keeping them; a hidden tab loads when it next shows. The catalog after a
  // resync, which may have missed a delete or a merge, drops the ids it lacks the same way, and loads only a tab that
  // held changes, since the resync loaded one that held none.
  function takeCatalogChange(change: TagCatalogChange, resync: boolean): void {
    const loads = !resync || hasChanges(state);
    const held = reviseHeldTags(state.itemTagChanges, state.pending, change);
    if (held.itemTagChanges !== state.itemTagChanges || held.pending !== state.pending) {
      note(held);
      // A dropped add or remove may have been the last one holding the item.
      settleTarget(false);
    }
    if (loads) {
      catalogChanged = true;
      requestEventLoad();
    }
  }

  connection.on("tagCatalogChanged", (payload) => takeCatalogChange(tagCatalogChange(payload), false));
  options.tagCatalog?.onResynced((catalog) => takeCatalogChange(tagCatalogChange({ ...catalog, merges: [] }), true));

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

  /**
   * The names the editor shows the tags of these ids by, for asking about them outside their categories, each with its
   * category's name when another category has a tag of its name, with the held changes.
   */
  function shownNames(tagIds: readonly string[]): string[] {
    if (!state.model) {
      return [];
    }
    const display = tagEditorDisplay(state.model, state.pending, state.order);
    return tagIds.flatMap((id) => {
      const tag = display.tags.find((candidate) => candidate.id === id);
      return tag ? [tagNameInText(tag, display)] : [];
    });
  }

  /** Asks once before deleting one tag or several. */
  function askToDeleteTags(tagNames: readonly string[]): Promise<boolean> {
    const message = tagNames.length === 1 ? `Delete tag "${tagNames[0]}"?` : `Delete ${countText(tagNames.length, "tag")}?`;
    return dialogs.confirm({ message, confirmLabel: "Delete", danger: true });
  }

  /**
   * Asks before deleting a category, as Edit Category's Delete and a category's menu do, naming the tags that would
   * merge into Uncategorized's tags of their names, and counting those the active profile hides.
   */
  function askToDeleteCategory(category: TagCategoryRow): Promise<boolean> {
    const shown = tagRowsShown(store.profileHidden.peek(), store.activeProfile.peek(), rowShowIn(state));
    const merges = categoryDeleteMergeText(categoryDeleteMerges(state.model, state.pending, category.id), shown.tag);
    const message = [`Delete category "${category.name || "Category"}"? Tags will become Uncategorized.`, merges].filter(Boolean).join(" ");
    return dialogs.confirm({ message, confirmLabel: "Delete", danger: true });
  }

  /**
   * Deletes tags, each with its held add or remove and Show in, as part of `change`, or only drops one and its held
   * changes while Save hasn't created it. Any other keeps the changes held before it, which another tag's may need.
   */
  function holdTagDeletes(tagIds: readonly string[], change: Partial<TagEditorState>): void {
    update({ ...change, ...withTagDeletes(state.model, state.pending, state.itemTagChanges, tagIds) });
    // A deleted tag's add or remove may have been the last one holding the item.
    settleAndLoad(false);
  }

  function startTagEdits(tagIds: readonly string[]): TagEditDraft[] {
    const tags = state.model ? tagEditorDisplay(state.model, state.pending, state.order).tags : [];
    return tagIds.flatMap((id) => {
      const tag = tags.find((candidate) => candidate.id === id);
      if (!tag) {
        return [];
      }
      const { name, categoryId } = tag;
      const showIn = state.pending.tagShowIn.get(id) ?? tagShowInBase(state.model, id, profileList(), store.newProfiles.peek());
      return [{ id, oldName: name, oldCategoryId: categoryId, name, categoryId, showIn }];
    });
  }

  /** Holds `edits` until Save, as part of `change`. The category a tag moves into expands, so the change is visible. */
  function holdTagEdits(edits: readonly TagEditDraft[], change: Partial<TagEditorState> = {}): void {
    const profiles = profileList();
    const newProfiles = store.newProfiles.peek();
    const pending = edits.reduce((held, edit) => withTagEdit(state.model, held, edit, profiles, newProfiles), state.pending);
    // A tag merged into another passes its held add or remove to that tag.
    const itemTagChanges = itemTagChangesAfterMerges(state.model, pending, state.itemTagChanges);
    const movedInto = edits.filter((edit) => edit.categoryId !== edit.oldCategoryId).map((edit) => edit.categoryId);
    update({ ...change, pending, itemTagChanges, ...(movedInto.length > 0 ? { expanded: withExpanded(movedInto, true) } : {}) });
  }

  /**
   * Deletes a category, its tags becoming Uncategorized, each merging into a tag of its name there, and drops its held
   * Show in, as part of `change`. A category Save hasn't created yet is only dropped while no held new tag or move names
   * it, since the server has no category to delete; while one does, it stays held, so Save creates it before that
   * request and deletes it after, as the tab shows. Held adds and removes follow the merges. Uncategorized expands when
   * tags move into it, so the change is visible.
   */
  function deleteCategory(categoryId: string, change: Partial<TagEditorState>): void {
    const saved = new Set((state.model?.categories ?? []).map((category) => category.id));
    const holdsTags = tagEditorDisplay(state.model, state.pending, state.order).tags.some((tag) => tag.categoryId === categoryId);
    const upsertCategories = new Map(state.pending.upsertCategories);
    if (saved.has(categoryId)) {
      upsertCategories.delete(categoryId);
    }
    const categoryShowIn = new Map(state.pending.categoryShowIn);
    categoryShowIn.delete(categoryId);
    const catalogChanges: readonly CatalogChangeStep[] = [...state.pending.catalogChanges, { kind: "delete-category", categoryId }];
    const pending = withoutUnnamedNewCategories({ ...state.pending, catalogChanges, upsertCategories, categoryShowIn }, (id) => saved.has(id));
    update({
      ...change,
      ...(holdsTags ? { expanded: withExpanded([UNCATEGORIZED_CATEGORY_ID], true) } : {}),
      pending,
      itemTagChanges: itemTagChangesAfterMerges(state.model, pending, state.itemTagChanges),
      order: state.order.filter((id) => id !== categoryId)
    });
  }

  function profileList() {
    return store.profiles.peek() ?? [];
  }

  const editor: TagEditor = {
    isOpen,
    view,
    holdsReload: computed(() => {
      const shown = view.value;
      return shown !== null && (shown.newTagName.trim() !== "" || shown.editing || shown.categoryEdit !== null || shown.newCategory !== null);
    }),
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
      const tile = several ? null : library.loadedItem(bulk.itemId);
      const change: Partial<TagEditorState> = {
        target: several ? { kind: "selection", live: true } : { kind: "item" },
        itemIds,
        itemName: tile ? shownName(tile.metadata.title, tile.fileName) : "",
        itemFileName: tile?.fileName ?? ""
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
      if (!hasChanges(state) || store.noLibrary.peek()) {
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
      // The editor shows the changes as saved until the tags load again once the save lands. A load sent before now
      // answers with the tags as they were, so its reply is dropped.
      const before = state.model;
      const model = savedTagModel(state.model, state.pending, state.order, state.itemTagChanges);
      loads += 1;
      // Rows a held Show in hides stay hidden until the save lands, when the profile list has the choice.
      update({ model, order: initialCategoryOrder(model), sentShowIn: rowShowIn(state), ...cleared() });
      startSave(steps, () => {
        // A refused save shows the tags as they were, unless they have loaded since, in case they can't load again.
        if (state.model === model) {
          update({ model: before, order: before ? initialCategoryOrder(before) : [] });
        }
      });
    },

    saveAutoTag: startSave,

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

    saveNewCategory() {
      if (!state.newCategory || view.peek()?.newCategoryProblem) {
        return;
      }
      const id = newId();
      const upsertCategories = new Map(state.pending.upsertCategories).set(id, { id, name: state.newCategory.name.trim(), sortOrder: state.order.length });
      update({ newCategory: null, pending: { ...state.pending, upsertCategories }, order: addCategoryToOrder(state.order, id) });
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
        upsertCategories = new Map(upsertCategories).set(edit.categoryId, { id: edit.categoryId, name, sortOrder });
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

    toggleTag(tagId, action) {
      update({ itemTagChanges: toggleItemTagChange(state.itemTagChanges, tagId, action) });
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

    addTag() {
      const current = view.peek();
      if (!current || current.addTagDisabled) {
        return;
      }
      const name = state.newTagName.trim();
      const categoryId = state.newTagCategoryId || UNCATEGORIZED_CATEGORY_ID;
      const catalogChanges = [...state.pending.catalogChanges, { kind: "create-tag" as const, id: newId(), name, categoryId }];
      const expanded = state.expanded.has(categoryId) ? state.expanded : withExpanded([categoryId], true);
      update({ pending: { ...state.pending, catalogChanges }, expanded, newTagName: "" });
    },

    editTag(tagId, onSaved) {
      // The dialog offers the tag's own category and the ones shown.
      const [edit] = startTagEdits([tagId]);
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
      if (!edit || !state.editing || !(await askToDeleteTags(shownNames([edit.id])))) {
        return;
      }
      // The dialog may have closed while it asked.
      if (state.editing) {
        holdTagDeletes([edit.id], { editing: false });
      }
    },

    async deleteTags(tagIds) {
      if (await askToDeleteTags(shownNames(tagIds))) {
        holdTagDeletes(tagIds, {});
      }
    },

    startTagEdits,
    holdTagEdits: (edits) => holdTagEdits(edits)
  };

  // A profile switch drops the tab's unsaved changes, which its "Discard changes?" asked about.
  store.on("profileSwitched", () => editor.discardChanges());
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

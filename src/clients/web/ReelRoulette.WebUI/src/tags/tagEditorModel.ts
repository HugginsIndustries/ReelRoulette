import { compareTagNames } from "../library/tagNameOrder";
import { planTagEditorSave, type AutoTagSaveAssignment, type TagSaveStep } from "../library/tagSave";
import type { Profile } from "../profiles/profileModel";
import {
  categoryFold,
  moveInFullOrder,
  sameShowIn,
  shownWithHeld,
  showsCategory,
  startingShowIn,
  tagFold,
  visibilityChange,
  type NewProfiles,
  type ProfileHidden,
  type SetVisibilityRequest,
  type ShowInChoice,
  type VisibilityChange
} from "../profiles/profileVisibility";
import type { components } from "../types/openapi.generated";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_ID } from "./uncategorized";

export interface TagCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface CatalogTag {
  name: string;
  categoryId: string;
}

/**
 * The tag catalog, how many of the items being edited hold each tag, and how many of them are in the library, as
 * `POST /api/tag-editor/model` returns them.
 */
export type TagEditorModel = components["schemas"]["TagEditorModelResponse"];

export type TagAction = "add" | "remove";

/** A tag the user asked to add to or remove from the items being edited, keyed by its normalized name. */
export interface ItemTagChange {
  action: TagAction;
  name: string;
}

export interface TagRename {
  oldName: string;
  newName: string;
  /** The new category, or null to keep the tag's category. */
  newCategoryId: string | null;
}

/**
 * A category or tag the editor holds for Save. A new one keeps the creation question's answer: the profile "Only this
 * profile" chose, or null for "All profiles".
 */
export type HeldCategory = TagCategory & { onlyProfileId?: string | null };
export type HeldTag = CatalogTag & { onlyProfileId?: string | null };

/** A tag's Show in choice held for Save, with the tag's name as the editor shows it. */
export interface HeldTagShowIn {
  name: string;
  choice: ShowInChoice;
}

/** Catalog edits the user made that Save has not sent yet. Tag keys are normalized names. */
export interface PendingTagEdits {
  upsertCategories: ReadonlyMap<string, HeldCategory>;
  deleteCategoryIds: ReadonlySet<string>;
  upsertTags: ReadonlyMap<string, HeldTag>;
  renameTags: ReadonlyMap<string, TagRename>;
  deleteTags: ReadonlyMap<string, { name: string }>;
  /** Show in choices Edit Tag and Edit {n} Tags hold, by the tag's name as the editor shows it, normalized. */
  tagShowIn: ReadonlyMap<string, HeldTagShowIn>;
  /** Show in choices Edit Category holds, by the category's id. */
  categoryShowIn: ReadonlyMap<string, ShowInChoice>;
}

/** An edit of a tag: the tag as it was, and the name, category, and Show in its dialog gives it. */
export interface TagEditDraft {
  oldName: string;
  oldCategoryId: string;
  name: string;
  categoryId: string;
  showIn: ShowInChoice;
}

/** The catalog with the pending edits applied, in the order the editor shows it. */
export interface TagEditorDisplay {
  categories: TagCategory[];
  tags: CatalogTag[];
  /**
   * How many of the items being edited hold each tag, by its normalized name, with renames applied. A tag renamed into
   * another one's name takes the larger count, which is as many as the merged tag surely has.
   */
  counts: ReadonlyMap<string, number>;
  /** How many items are being edited that the library holds. */
  itemCount: number;
  /** The category order with categories that no longer show dropped and new ones added, kept for the next change. */
  order: string[];
}

export type ChipState = "state-all" | "state-some" | "state-none";

export interface TagChipRow {
  name: string;
  state: ChipState;
  pending: TagAction | null;
  /** Add shows: some item being edited lacks the tag, or its add is held, which a press undoes. */
  canAdd: boolean;
  /** Remove shows: some item being edited has the tag, or its remove is held, which a press undoes. */
  canRemove: boolean;
  /** The saved catalog has a tag by this name, which a tag Save hasn't created or renamed yet doesn't. */
  saved: boolean;
}

export interface TagCategoryRow {
  id: string;
  name: string;
  uncategorized: boolean;
  collapsed: boolean;
  chips: TagChipRow[];
  /** How many of its tags the items being edited have, which its header shows while above 0. */
  inUse: number;
  /**
   * It holds unsaved changes: a held add or remove on one of its tags, or a name or tags that differ from the saved
   * ones, as a new category's always do. A new order alone doesn't count.
   */
  unsaved: boolean;
}

/**
 * The Edit Tag dialog's name problem: an empty name, which disables Save. Another tag's name is allowed, since the
 * server merges the two tags.
 */
export function editTagNameProblem(name: string): FieldProblem | null {
  return name.trim() ? null : EMPTY_FIELD;
}

/**
 * The New Category and Edit Category dialogs' name problem: an empty name, or the name of another category in the
 * catalog, ignoring case, either of which disables Save. Uncategorized's name is always taken, even while its row isn't
 * showing, since a category with that name would fold into it. A name only a category the profile hides has says so,
 * since the tab doesn't show that one; `shows` tells which categories show, every one when left out. `ownId` is the
 * category being edited, or null for a new one.
 */
export function categoryNameProblem(
  name: string,
  categories: readonly Pick<TagCategory, "id" | "name">[],
  ownId: string | null,
  shows: (categoryId: string) => boolean = () => true
): FieldProblem | null {
  const key = name.trim().toLowerCase();
  if (!key) {
    return EMPTY_FIELD;
  }
  const takenBy = isUncategorizedName(key)
    ? UNCATEGORIZED_CATEGORY_ID
    : categories.find((category) => category.id !== ownId && category.name.trim().toLowerCase() === key)?.id;
  if (takenBy === undefined) {
    return null;
  }
  return {
    message: shows(takenBy) ? "Use a name no other category has." : "Use a name no other category has. A category this profile hides has it."
  };
}

/**
 * The new tag name's problem: an empty name, or the name of a tag in the catalog, in any category, ignoring case,
 * either of which disables Add tag. A name only a tag the profile hides has says so, since the tab doesn't show that
 * one; `shows` tells which tags show, every one when left out. A tag waiting to be deleted is gone, so its name is free.
 */
export function newTagNameProblem(
  name: string,
  tags: readonly CatalogTag[],
  shows: (name: string, categoryId: string) => boolean = () => true
): FieldProblem | null {
  const key = normalizeTagKey(name);
  if (!key) {
    return EMPTY_FIELD;
  }
  const taken = tags.find((tag) => normalizeTagKey(tag.name) === key);
  if (!taken) {
    return null;
  }
  return { message: shows(taken.name, taken.categoryId) ? "Use a name no other tag has." : "Use a name no other tag has. A tag this profile hides has it." };
}

export function normalizeTagKey(tagName: unknown): string {
  return String(tagName || "").trim().toLowerCase();
}


/** Whether a category name is Uncategorized's, ignoring case and spaces. */
function isUncategorizedName(name: unknown): boolean {
  return String(name || "").trim().toLowerCase() === "uncategorized";
}

function isUncategorizedCategory(category: { id?: unknown; name?: unknown }): boolean {
  return isUncategorizedCategoryId(category.id) || isUncategorizedName(category.name);
}

function uncategorized(): TagCategory {
  return { id: UNCATEGORIZED_CATEGORY_ID, name: "Uncategorized", sortOrder: Number.MAX_SAFE_INTEGER };
}

export function createPendingTagEdits(): PendingTagEdits {
  return {
    upsertCategories: new Map(),
    deleteCategoryIds: new Set(),
    upsertTags: new Map(),
    renameTags: new Map(),
    deleteTags: new Map(),
    tagShowIn: new Map(),
    categoryShowIn: new Map()
  };
}

export function hasPendingTagEdits(pending: PendingTagEdits): boolean {
  return (
    pending.upsertCategories.size > 0 ||
    pending.deleteCategoryIds.size > 0 ||
    pending.upsertTags.size > 0 ||
    pending.renameTags.size > 0 ||
    pending.deleteTags.size > 0 ||
    pending.tagShowIn.size > 0 ||
    pending.categoryShowIn.size > 0
  );
}

/** Moves the entry held under `oldKey` to `newKey`, unless one is already held there, or drops it when `newKey` is null. */
function moveHeld<T>(entries: ReadonlyMap<string, T>, oldKey: string, newKey: string | null, rename: (entry: T) => T): ReadonlyMap<string, T> {
  const entry = entries.get(oldKey);
  if (entry === undefined) {
    return entries;
  }
  const next = new Map(entries);
  next.delete(oldKey);
  if (newKey !== null && (newKey === oldKey || !next.has(newKey))) {
    next.set(newKey, rename(entry));
  }
  return next;
}

/**
 * The held adds and removes and tag edits once a tag is renamed or deleted elsewhere, so Save doesn't send the old
 * name back: a rename moves each one held for the old name to the new one, unless one is already held for the new
 * name, and a delete drops them, a held Show in under the name a held rename gave the tag included. A held rename
 * keeps the name the user gave, or takes the new one when it only moved the tag's category. Gives back the same
 * objects when nothing held names the tag.
 */
export function retargetHeldTag(
  itemTagChanges: ReadonlyMap<string, ItemTagChange>,
  pending: PendingTagEdits,
  step: Extract<TagSaveStep, { kind: "rename-tag" | "delete-tag" }>
): { itemTagChanges: ReadonlyMap<string, ItemTagChange>; pending: PendingTagEdits } {
  const oldKey = normalizeTagKey(step.kind === "rename-tag" ? step.oldName : step.name);
  const newName = step.kind === "rename-tag" ? step.newName.trim() : "";
  const newKey = newName ? normalizeTagKey(newName) : null;
  const upsertTags = moveHeld(pending.upsertTags, oldKey, newKey, (tag) => ({ ...tag, name: newName }));
  const renameTags = moveHeld(pending.renameTags, oldKey, newKey, (rename) => ({
    ...rename,
    oldName: newName,
    newName: normalizeTagKey(rename.newName) === oldKey ? newName : rename.newName
  }));
  const deleteTags = moveHeld(pending.deleteTags, oldKey, newKey, () => ({ name: newName }));
  let tagShowIn = moveHeld(pending.tagShowIn, oldKey, newKey, (held) => ({ ...held, name: newName }));
  const renamedTo = pending.renameTags.get(oldKey);
  if (newKey === null && renamedTo) {
    tagShowIn = moveHeld(tagShowIn, normalizeTagKey(renamedTo.newName), null, (held) => held);
  }
  const changed =
    upsertTags !== pending.upsertTags || renameTags !== pending.renameTags || deleteTags !== pending.deleteTags || tagShowIn !== pending.tagShowIn;
  return {
    itemTagChanges: moveHeld(itemTagChanges, oldKey, newKey, (change) => ({ ...change, name: newName })),
    pending: changed ? { ...pending, upsertTags, renameTags, deleteTags, tagShowIn } : pending
  };
}

/** One entry per category id, with any Uncategorized category under the Uncategorized id and name. */
function canonicalizeCategories(categories: readonly Partial<TagCategory>[]): TagCategory[] {
  const deduped = new Map<string, TagCategory>();
  for (const category of categories) {
    const id = isUncategorizedCategory(category) ? UNCATEGORIZED_CATEGORY_ID : String(category.id || "");
    if (!deduped.has(id)) {
      deduped.set(id, {
        id,
        name: id === UNCATEGORIZED_CATEGORY_ID ? "Uncategorized" : String(category.name || ""),
        sortOrder: Number(category.sortOrder ?? 0)
      });
    }
  }
  return Array.from(deduped.values());
}

/** Orders categories by their saved sort order, then name, as the Tags tab starts them and the Info tab orders tags. */
export function bySortOrderThenName(a: { name: string; sortOrder?: number | null }, b: { name: string; sortOrder?: number | null }): number {
  const x = Number(a.sortOrder || 0);
  const y = Number(b.sortOrder || 0);
  return x !== y ? x - y : compareTagNames(a.name, b.name);
}

/**
 * Every one of `categories`, by sort order, then name, each with its tags' names in name order, as Add Profile and Edit
 * Profile list them. A tag goes with its category's id ignoring case, and with Uncategorized while it names none.
 */
export function tagsByCategory<C extends { id: string; name: string; sortOrder?: number | null }>(
  categories: readonly C[],
  tags: readonly { name: string; categoryId: string }[]
): { category: C; names: string[] }[] {
  return [...categories].sort(bySortOrderThenName).map((category) => ({
    category,
    names: tags
      .filter((tag) => categoryFold(tag.categoryId) === categoryFold(category.id))
      .map((tag) => tag.name)
      .sort(compareTagNames)
  }));
}

/**
 * The catalog's categories that have tags, by sort order, then name, each with its tags' names in name order, as the
 * Filter tab lists them for its tag filters and the Randomization tab for Spread by tags.
 */
export function categoriesWithTags<C extends { id: string; name: string; sortOrder?: number | null }>(
  categories: readonly C[],
  tags: readonly { name: string; categoryId: string }[]
): { category: C; names: string[] }[] {
  return tagsByCategory(categories, tags).filter(({ names }) => names.length > 0);
}

/** The model's category ids by sort order, then name: the order the editor starts with. */
export function initialCategoryOrder(model: TagEditorModel): string[] {
  return canonicalizeCategories(model.categories ?? []).sort(bySortOrderThenName).map((category) => category.id);
}

/** Categories for the new tag's, Edit Tag's, and Edit {n} Tags' lists, by sort order then name, always with Uncategorized. */
export function categoryOptions(categories: readonly TagCategory[]): TagCategory[] {
  const options = canonicalizeCategories(categories);
  if (!options.some((category) => isUncategorizedCategoryId(category.id))) {
    options.push(uncategorized());
  }
  return options.sort(bySortOrderThenName);
}

/** Puts the categories in `order`, then any not in it, then Uncategorized when it is among them. */
function orderCategories(categories: readonly TagCategory[], order: readonly string[]): { ordered: TagCategory[]; order: string[] } {
  const includeUncategorized = categories.some((category) => isUncategorizedCategoryId(category.id));
  const byId = new Map(categories.map((category) => [category.id, category]));
  const wanted = order.length > 0 ? order : categories.map((category) => category.id);
  const ordered: TagCategory[] = [];
  const seen = new Set<string>();
  for (const id of wanted) {
    const category = byId.get(id);
    if (seen.has(id) || !category) {
      continue;
    }
    ordered.push(category);
    seen.add(id);
  }
  for (const category of categories) {
    if (seen.has(category.id) || isUncategorizedCategoryId(category.id)) {
      continue;
    }
    ordered.push(category);
    seen.add(category.id);
  }
  if (includeUncategorized && !seen.has(UNCATEGORIZED_CATEGORY_ID)) {
    ordered.push(byId.get(UNCATEGORIZED_CATEGORY_ID) ?? uncategorized());
  }
  return { ordered, order: ordered.map((category) => category.id) };
}

/**
 * The catalog with the pending edits applied: renamed and new categories, deleted ones gone with their tags under
 * Uncategorized, new, renamed, moved, and deleted tags, and renamed tags' counts under their new names. Categories
 * follow `order` and get their place as their sort order; Uncategorized shows last, and only while a tag has no
 * category.
 */
export function tagEditorDisplay(model: TagEditorModel | null, pending: PendingTagEdits, order: readonly string[]): TagEditorDisplay {
  // A field the answer leaves out reads as empty, or 0.
  const source: Partial<TagEditorModel> = model ?? {};
  let categories = canonicalizeCategories(source.categories ?? []);
  pending.upsertCategories.forEach((category, id) => {
    const existing = categories.find((candidate) => candidate.id === id);
    if (existing) {
      existing.name = String(category.name || existing.name || "");
    } else {
      categories.push({ id, name: String(category.name || ""), sortOrder: Number(category.sortOrder || 0) });
    }
  });
  categories = categories.filter((category) => isUncategorizedCategoryId(category.id) || !pending.deleteCategoryIds.has(category.id));

  let tags: CatalogTag[] = (source.tags ?? [])
    .map((tag) => ({ name: String(tag.name || ""), categoryId: String(tag.categoryId || UNCATEGORIZED_CATEGORY_ID) }))
    .filter((tag) => tag.name.length > 0);
  pending.upsertTags.forEach((upsert, key) => {
    const existing = tags.find((tag) => normalizeTagKey(tag.name) === key);
    if (existing) {
      existing.categoryId = String(upsert.categoryId || UNCATEGORIZED_CATEGORY_ID);
    } else {
      tags.push({ name: String(upsert.name || ""), categoryId: String(upsert.categoryId || UNCATEGORIZED_CATEGORY_ID) });
    }
  });
  pending.renameTags.forEach((rename) => {
    const existing = tags.find((tag) => normalizeTagKey(tag.name) === normalizeTagKey(rename.oldName));
    if (existing) {
      existing.name = String(rename.newName || existing.name);
      if (typeof rename.newCategoryId === "string") {
        existing.categoryId = rename.newCategoryId;
      }
    }
  });

  const counts = new Map<string, number>();
  for (const row of source.tagCounts ?? []) {
    const key = normalizeTagKey(row?.name);
    const count = Number(row?.itemCount ?? 0);
    if (key && count > 0) {
      counts.set(key, Math.max(count, counts.get(key) ?? 0));
    }
  }
  // A renamed tag's count moves to its new name. Merged into a tag the items already hold, the union can't be known
  // from counts, so it takes the larger of the two, as many as surely hold it.
  pending.renameTags.forEach((rename) => {
    const oldKey = normalizeTagKey(rename.oldName);
    const newKey = normalizeTagKey(rename.newName || rename.oldName);
    const moved = counts.get(oldKey);
    if (moved === undefined) {
      return;
    }
    counts.delete(oldKey);
    counts.set(newKey, Math.max(moved, counts.get(newKey) ?? 0));
  });

  pending.deleteTags.forEach((_, key) => {
    tags = tags.filter((tag) => normalizeTagKey(tag.name) !== key);
  });
  const categoryIds = new Set(categories.map((category) => category.id));
  for (const tag of tags) {
    if (!tag.categoryId || pending.deleteCategoryIds.has(tag.categoryId) || !categoryIds.has(tag.categoryId)) {
      tag.categoryId = UNCATEGORIZED_CATEGORY_ID;
    }
  }

  const hasUncategorizedTags = tags.some((tag) => isUncategorizedCategoryId(tag.categoryId));
  const hasUncategorized = categories.some((category) => isUncategorizedCategoryId(category.id));
  if (hasUncategorizedTags && !hasUncategorized) {
    categories.push(uncategorized());
  } else if (!hasUncategorizedTags && hasUncategorized) {
    categories = categories.filter((category) => !isUncategorizedCategoryId(category.id));
  }
  const arranged = orderCategories(canonicalizeCategories(categories), order);
  arranged.ordered.forEach((category, index) => {
    category.sortOrder = isUncategorizedCategoryId(category.id) ? Number.MAX_SAFE_INTEGER : index;
  });
  tags.sort((a, b) => compareTagNames(a.name, b.name));
  return { categories: arranged.ordered, tags, counts, itemCount: Number(source.itemCount ?? 0), order: arranged.order };
}

/**
 * The tag model as it will be once a save of these changes lands: the catalog with the pending edits applied, in the
 * editor's order, and the counts with the held adds, which every item then has, and removes, which none has, applied
 * and deleted tags gone. The editor shows it until the tags load again.
 */
export function savedTagModel(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  order: readonly string[],
  itemTagChanges: ReadonlyMap<string, ItemTagChange>
): TagEditorModel {
  const display = tagEditorDisplay(model, pending, order);
  const counts = new Map(display.counts);
  pending.deleteTags.forEach((_, key) => counts.delete(key));
  for (const change of itemTagChanges.values()) {
    counts.set(normalizeTagKey(change.name), change.action === "add" ? display.itemCount : 0);
  }
  const names = new Map(display.tags.map((tag) => [normalizeTagKey(tag.name), tag.name]));
  const tagCounts = [...counts]
    .filter(([, count]) => count > 0)
    .map(([key, count]) => ({ name: names.get(key) ?? key, itemCount: count }));
  return {
    categories: display.categories
      .filter((category) => !isUncategorizedCategoryId(category.id))
      .map((category) => ({ id: category.id, name: category.name, sortOrder: category.sortOrder })),
    tags: display.tags.map((tag) => ({ name: tag.name, categoryId: isUncategorizedCategoryId(tag.categoryId) ? "" : tag.categoryId })),
    tagCounts,
    itemCount: display.itemCount
  };
}

/** Whether all, some, or none of the `itemCount` items being edited have a tag `count` of them hold. */
export function chipState(count: number, itemCount: number): ChipState {
  if (count <= 0) {
    return "state-none";
  }
  return itemCount > 0 && count >= itemCount ? "state-all" : "state-some";
}

function categoryShape(category: TagCategory, tags: readonly CatalogTag[]): string {
  const names = tags
    .filter((tag) => (isUncategorizedCategoryId(tag.categoryId) ? UNCATEGORIZED_CATEGORY_ID : tag.categoryId) === category.id)
    .map((tag) => tag.name);
  return JSON.stringify([category.name, names]);
}

/** Which categories, and which tags in their category, the Tags tab shows. */
export interface TagRowsShown {
  category(categoryId: string): boolean;
  tag(name: string, categoryId: string): boolean;
}

const EVERY_ROW: TagRowsShown = { category: () => true, tag: () => true };

/**
 * Which categories and tags the Tags tab shows in `profile`, the active one, which hides `hidden`: a Show in held for
 * Save decides for its category or tag, and otherwise what the profile hides does. A tag hides with its category.
 */
export function tagRowsShown(
  hidden: ProfileHidden | null,
  profile: Profile | null,
  held: Pick<PendingTagEdits, "tagShowIn" | "categoryShowIn">
): TagRowsShown {
  const category = (categoryId: string) =>
    shownWithHeld(held.categoryShowIn.get(categoryId), profile, showsCategory(hidden, categoryId));
  return {
    category,
    tag(name, categoryId) {
      const choice = held.tagShowIn.get(normalizeTagKey(name))?.choice;
      return category(categoryId) && shownWithHeld(choice, profile, !hidden?.ownTags.has(tagFold(name)));
    }
  };
}

/**
 * The Tags tab's categories, each with its tags by name. A category is collapsed unless `expanded` holds it, and the
 * saved `model` tells which ones hold unsaved changes and which tags Save hasn't created or renamed yet, as a Show in
 * held for it or one of its tags, `held`, does. Only the categories and tags `shown` shows are listed, the header's
 * count counting only those, and Uncategorized goes once none of its tags shows.
 */
export function tagCategoryRows(
  display: TagEditorDisplay,
  expanded: ReadonlySet<string>,
  itemTagChanges: ReadonlyMap<string, ItemTagChange>,
  model: TagEditorModel | null,
  view: { shown?: TagRowsShown; held?: Pick<PendingTagEdits, "tagShowIn" | "categoryShowIn"> } = {}
): TagCategoryRow[] {
  const shown = view.shown ?? EVERY_ROW;
  const saved = tagEditorDisplay(model, createPendingTagEdits(), []);
  const savedShapes = new Map(saved.categories.map((category) => [category.id, categoryShape(category, saved.tags)]));
  const savedNames = new Set(saved.tags.map((tag) => normalizeTagKey(tag.name)));
  return display.categories.flatMap((category) => {
    if (!shown.category(category.id)) {
      return [];
    }
    const isUncategorized = isUncategorizedCategoryId(category.id);
    const tags = display.tags.filter(
      (tag) => (isUncategorizedCategoryId(tag.categoryId) ? UNCATEGORIZED_CATEGORY_ID : tag.categoryId) === category.id
    );
    const chips = tags
      .filter((tag) => shown.tag(tag.name, tag.categoryId))
      .map((tag): TagChipRow => {
        const key = normalizeTagKey(tag.name);
        const state = chipState(display.counts.get(key) ?? 0, display.itemCount);
        const pending = itemTagChanges.get(key)?.action ?? null;
        // Only what would change something shows: with no item being edited, Add and Remove change nothing, nor does
        // Add on a tag every item has, or Remove on one none has, unless its own change is held, which a press undoes.
        return {
          name: tag.name,
          state,
          pending,
          canAdd: pending === "add" || (display.itemCount > 0 && state !== "state-all"),
          canRemove: pending === "remove" || (display.itemCount > 0 && state !== "state-none"),
          saved: savedNames.has(key)
        };
      });
    // Uncategorized shows only while it has tags, so it goes once every one of them is hidden.
    if (isUncategorized && chips.length === 0) {
      return [];
    }
    const showInHeld =
      view.held !== undefined &&
      (view.held.categoryShowIn.has(category.id) || tags.some((tag) => view.held!.tagShowIn.has(normalizeTagKey(tag.name))));
    return [
      {
        id: category.id,
        name: category.name,
        uncategorized: isUncategorized,
        collapsed: !expanded.has(category.id),
        chips,
        inUse: chips.filter((chip) => chip.state !== "state-none").length,
        unsaved:
          chips.some((chip) => chip.pending !== null) || showInHeld || savedShapes.get(category.id) !== categoryShape(category, display.tags)
      }
    ];
  });
}

/**
 * Moves a category in the full `order` to `to`, counted among `shown`, the categories the tab shows, in their order.
 * Only it moves: right before the shown category it was dropped in front of, or right after the last shown one when
 * dropped at the end, and every other category, hidden ones included, keeps its order. Null when it is already there
 * or cannot move there; Uncategorized never moves and stays last.
 */
export function moveCategoryInOrder(order: readonly string[], shown: readonly string[], categoryId: string, to: number): string[] | null {
  if (!categoryId || isUncategorizedCategoryId(categoryId)) {
    return null;
  }
  const movable = order.filter((id) => !isUncategorizedCategoryId(id));
  const visible = shown.filter((id) => movable.includes(id));
  const from = visible.indexOf(categoryId);
  if (from < 0 || to < 0 || to >= visible.length || to === from) {
    return null;
  }
  const moved = moveInFullOrder(movable, visible, from, to);
  return order.some((id) => isUncategorizedCategoryId(id)) ? [...moved, UNCATEGORIZED_CATEGORY_ID] : moved;
}

/** Adds a new category last, before Uncategorized. */
export function addCategoryToOrder(order: readonly string[], categoryId: string): string[] {
  const next = order.slice();
  const uncategorizedIndex = next.findIndex((id) => isUncategorizedCategoryId(id));
  if (uncategorizedIndex >= 0) {
    next.splice(uncategorizedIndex, 0, categoryId);
  } else {
    next.push(categoryId);
  }
  return next;
}

/** Turns a held change off when it is chosen again, and otherwise holds it. */
export function toggleItemTagChange(
  itemTagChanges: ReadonlyMap<string, ItemTagChange>,
  tagName: string,
  action: TagAction
): Map<string, ItemTagChange> {
  const next = new Map(itemTagChanges);
  const key = normalizeTagKey(tagName);
  if (next.get(key)?.action === action) {
    next.delete(key);
  } else {
    next.set(key, { action, name: tagName });
  }
  return next;
}

/**
 * Where the tag the editor shows as `name` came from: the saved catalog's tag, by its saved name, with the held renames
 * applied in order as the editor applies them, or, for a tag Save hasn't created yet, the creation question's answer.
 */
function tagOrigin(model: TagEditorModel | null, pending: PendingTagEdits, name: string): { savedName: string | null; onlyProfileId: string | null } {
  const entries = (model?.tags ?? []).map((tag) => {
    const savedName = String(tag.name || "");
    return { current: savedName, savedName: savedName as string | null, onlyProfileId: null as string | null };
  });
  pending.upsertTags.forEach((tag, key) => {
    if (!entries.some((entry) => normalizeTagKey(entry.current) === key)) {
      entries.push({ current: tag.name, savedName: null, onlyProfileId: tag.onlyProfileId ?? null });
    }
  });
  pending.renameTags.forEach((rename) => {
    const entry = entries.find((candidate) => normalizeTagKey(candidate.current) === normalizeTagKey(rename.oldName));
    if (entry) {
      entry.current = rename.newName || entry.current;
    }
  });
  const key = normalizeTagKey(name);
  return entries.find((entry) => normalizeTagKey(entry.current) === key) ?? { savedName: null, onlyProfileId: null };
}

/**
 * The Show in choice the tag the editor shows as `name` has without one held for it: the saved tag's, as the profile
 * list has it, or for a tag Save hasn't created yet, the one its creation question's answer gives.
 */
export function tagShowInBase(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  name: string,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  const origin = tagOrigin(model, pending, name);
  return startingShowIn("tag", origin.savedName === null ? null : { id: origin.savedName }, origin.onlyProfileId, profiles, newProfiles);
}

/**
 * The Show in choice a category has without one held for it: the saved category's, as the profile list has it, or for
 * a category Save hasn't created yet, the one its creation question's answer gives.
 */
export function categoryShowInBase(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  categoryId: string,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  const saved = (model?.categories ?? []).some((category) => category.id === categoryId);
  const onlyProfileId = pending.upsertCategories.get(categoryId)?.onlyProfileId ?? null;
  return startingShowIn("category", saved ? { id: categoryId } : null, onlyProfileId, profiles, newProfiles);
}

/**
 * The held changes with `edit` held too: its rename, its move to another category, or both, as one held rename, and its
 * Show in. A rename alone keeps the category already held for the tag.
 */
export function withTagEdit(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  edit: TagEditDraft,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): PendingTagEdits {
  const name = edit.name.trim();
  const key = normalizeTagKey(edit.oldName);
  // The Show in is held under the tag's new name, and a choice put back as it was saved holds nothing.
  const tagShowIn = new Map(pending.tagShowIn);
  tagShowIn.delete(key);
  if (!sameShowIn(edit.showIn, tagShowInBase(model, pending, edit.oldName, profiles, newProfiles))) {
    tagShowIn.set(normalizeTagKey(name), { name, choice: edit.showIn });
  }
  const moved = edit.categoryId !== edit.oldCategoryId;
  // A change of capitals alone is a rename too; the held change is still found by the folded name.
  if (name === edit.oldName.trim() && !moved) {
    return { ...pending, tagShowIn };
  }
  const deleteTags = new Map(pending.deleteTags);
  deleteTags.delete(key);
  const renameTags = new Map(pending.renameTags).set(key, {
    oldName: edit.oldName,
    newName: name,
    newCategoryId: moved ? edit.categoryId : (pending.renameTags.get(key)?.newCategoryId ?? null)
  });
  return { ...pending, deleteTags, renameTags, tagShowIn };
}

export interface TagSavePlanState {
  model: TagEditorModel | null;
  pending: PendingTagEdits;
  order: readonly string[];
  itemTagChanges: ReadonlyMap<string, ItemTagChange>;
  itemIds: readonly string[];
  /** The profile list and what a profile added later would hide, which the held Show in choices are compared with. */
  profiles: readonly Profile[];
  newProfiles: NewProfiles | null;
  /** This client, which the Show in request names. */
  clientId: string;
}

/**
 * The request for the Show in choices held, each naming its tag by its final name, leaving out one that is now as its
 * tag or category has it, such as a new one's left as its creation question's answer gives it, or null for none.
 */
function heldVisibility(state: TagSavePlanState, display: TagEditorDisplay): SetVisibilityRequest | null {
  const changes: VisibilityChange[] = [];
  state.pending.categoryShowIn.forEach((choice, categoryId) => {
    const kept = display.categories.some((category) => category.id === categoryId);
    if (kept && !sameShowIn(choice, categoryShowInBase(state.model, state.pending, categoryId, state.profiles, state.newProfiles))) {
      changes.push(visibilityChange("category", categoryId, choice));
    }
  });
  state.pending.tagShowIn.forEach((held, key) => {
    const tag = display.tags.find((candidate) => normalizeTagKey(candidate.name) === key);
    if (tag && !sameShowIn(held.choice, tagShowInBase(state.model, state.pending, tag.name, state.profiles, state.newProfiles))) {
      changes.push(visibilityChange("tag", tag.name, held.choice));
    }
  });
  return changes.length > 0 ? { changes, clientId: state.clientId } : null;
}

/**
 * The requests that save the editor's changes, in the order they are sent. A new tag or category carries its creation
 * question's answer; one the saved catalog has already takes none.
 */
export function planTagEdits(state: TagSavePlanState): TagSaveStep[] {
  const display = tagEditorDisplay(state.model, state.pending, state.order);
  const toPlan = (category: TagCategory) => ({
    id: String(category.id || ""),
    name: String(category.name || ""),
    sortOrder: Number(category.sortOrder || 0)
  });
  const savedCategories = new Set((state.model?.categories ?? []).map((category) => String(category.id || "")));
  const savedTags = new Set((state.model?.tags ?? []).map((tag) => normalizeTagKey(tag.name)));
  const addTags: string[] = [];
  const removeTags: string[] = [];
  for (const change of state.itemTagChanges.values()) {
    (change.action === "add" ? addTags : removeTags).push(change.name);
  }
  return planTagEditorSave({
    baselineCategories: (state.model?.categories ?? []).map(toPlan),
    displayCategories: display.categories.map((category) => ({
      ...toPlan(category),
      onlyProfileId: savedCategories.has(category.id) ? null : (state.pending.upsertCategories.get(category.id)?.onlyProfileId ?? null)
    })),
    deleteCategoryIds: [...state.pending.deleteCategoryIds],
    upsertTags: [...state.pending.upsertTags.values()].map((tag) => ({
      name: tag.name,
      categoryId: tag.categoryId,
      onlyProfileId: savedTags.has(normalizeTagKey(tag.name)) ? null : (tag.onlyProfileId ?? null)
    })),
    renameTags: [...state.pending.renameTags.values()],
    deleteTags: [...state.pending.deleteTags.values()],
    visibility: heldVisibility(state, display),
    itemIds: state.itemIds,
    addTags,
    removeTags,
    autoTagAssignments: []
  });
}

/** The request that applies Auto Tag's selected files, or none while there are none. */
export function planAutoTagApply(assignments: readonly AutoTagSaveAssignment[]): TagSaveStep[] {
  return planTagEditorSave({
    baselineCategories: [],
    displayCategories: [],
    deleteCategoryIds: [],
    upsertTags: [],
    renameTags: [],
    deleteTags: [],
    itemIds: [],
    addTags: [],
    removeTags: [],
    autoTagAssignments: assignments
  });
}

export interface TagSaveRequest {
  path: string;
  body: unknown;
  /** Names the step in a failed save's message, such as "Tag apply failed.". */
  label: string;
}

/** The request that sends one save step. */
export function tagSaveRequest(step: TagSaveStep): TagSaveRequest {
  switch (step.kind) {
    case "upsert-category":
      return {
        path: "/api/tag-editor/upsert-category",
        body: { id: step.id, name: step.name, sortOrder: step.sortOrder, ...(step.onlyProfileId ? { onlyProfileId: step.onlyProfileId } : {}) },
        label: "Category update"
      };
    case "delete-category":
      return {
        path: "/api/tag-editor/delete-category",
        body: { categoryId: step.categoryId, newCategoryId: null },
        label: "Category delete"
      };
    case "upsert-tag":
      return {
        path: "/api/tag-editor/upsert-tag",
        body: { name: step.name, categoryId: step.categoryId || "", ...(step.onlyProfileId ? { onlyProfileId: step.onlyProfileId } : {}) },
        label: "Tag update"
      };
    case "rename-tag":
      return {
        path: "/api/tag-editor/rename-tag",
        body: { oldName: step.oldName, newName: step.newName, newCategoryId: step.newCategoryId },
        label: "Tag rename"
      };
    case "delete-tag":
      return { path: "/api/tag-editor/delete-tag", body: { name: step.name }, label: "Tag delete" };
    case "set-visibility":
      return { path: "/api/profiles/visibility", body: step.request, label: "Visibility update" };
    case "apply-item-tags":
      return {
        path: "/api/tag-editor/apply-item-tags",
        body: { itemIds: step.itemIds, addTags: step.addTags, removeTags: step.removeTags },
        label: "Tag apply"
      };
    case "apply-auto-tag":
      return {
        path: "/api/autotag/apply",
        body: { assignments: step.assignments.map((assignment) => ({ tagName: assignment.tagName, itemPaths: assignment.itemPaths })) },
        label: "Auto-tag apply"
      };
  }
}

/** The tags each auto-tag assignment newly wrote, from the apply response. */
export function autoTagAppliedFromResponse(body: unknown): Array<{ tagName: string; changedItemIds: string[] }> {
  const response = body as { applied?: unknown; Applied?: unknown } | null;
  const rows = response?.applied || response?.Applied || [];
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows.map((row) => ({
    tagName: String(row?.tagName || row?.TagName || ""),
    changedItemIds: Array.isArray(row?.changedItemIds) ? row.changedItemIds : Array.isArray(row?.ChangedItemIds) ? row.ChangedItemIds : []
  }));
}

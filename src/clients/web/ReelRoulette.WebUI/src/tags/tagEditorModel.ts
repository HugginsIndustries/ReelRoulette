import type { ApiRoute } from "../api/routes";
import { compareTagNames } from "../library/tagNameOrder";
import { planTagEditorSave, type CatalogChangeStep, type TagChangeStep, type TagSaveStep } from "../library/tagSave";
import type { Profile } from "../profiles/profileModel";
import {
  categoryFold,
  moveInFullOrder,
  sameShowIn,
  shownWithHeld,
  showsCategory,
  startingShowIn,
  visibilityChange,
  type NewProfiles,
  type ProfileHidden,
  type SetVisibilityRequest,
  type ShowInChoice,
  type VisibilityChange
} from "../profiles/profileVisibility";
import { countText } from "../text/countText";
import { listText } from "../text/names";
import type { components } from "../types/openapi.generated";
import type { TagCatalogChange } from "./tagCatalogChange";
import { tagNameFold } from "./tagNameFold";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_ID, UNCATEGORIZED_CATEGORY_NAME } from "./uncategorized";

export interface TagCategory {
  id: string;
  name: string;
  sortOrder: number;
}

/** A tag: its id, which never changes, its name, and the id of its category. */
export interface CatalogTag {
  id: string;
  name: string;
  categoryId: string;
}

/**
 * The tag catalog, how many of the items being edited hold each tag, and how many of them are in the library, as
 * `POST /api/tag-editor/model` returns them.
 */
export type TagEditorModel = components["schemas"]["TagEditorModelResponse"];

export type TagAction = "add" | "remove";

/** A tag the user asked to add to or remove from the items being edited, held by the tag's id. */
export interface ItemTagChange {
  action: TagAction;
}

/** Catalog edits the user made that Save has not sent yet. Tags are held by id. */
export interface PendingTagEdits {
  upsertCategories: ReadonlyMap<string, TagCategory>;
  /**
   * Each held new tag, rename or move, tag delete, and category delete, in the order they were made, which the editor
   * shows them by and Save sends them in: a new tag can take the name a rename or a delete before it freed, a rename or
   * a move onto the name of another tag in the category it ends in merges into that tag, a new one included, and a
   * category's delete merges each tag it holds by then into a tag of its name in Uncategorized.
   */
  catalogChanges: readonly CatalogChangeStep[];
  /** Show in choices Edit Tag and Edit {n} Tags hold, by the tag's id. */
  tagShowIn: ReadonlyMap<string, ShowInChoice>;
  /** Show in choices Edit Category holds, by the category's id. */
  categoryShowIn: ReadonlyMap<string, ShowInChoice>;
}

/** An edit of a tag: the tag as it was, and the name, category, and Show in its dialog gives it. */
export interface TagEditDraft {
  id: string;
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
   * How many of the items being edited hold each tag, by its id. A tag another merges into takes the larger count of
   * the two, which is as many as the merged tag surely has.
   */
  counts: ReadonlyMap<string, number>;
  /** How many items are being edited that the library holds. */
  itemCount: number;
  /** The category order with categories that no longer show dropped and new ones added, kept for the next change. */
  order: string[];
}

export type ChipState = "state-all" | "state-some" | "state-none";

export interface TagChipRow {
  id: string;
  name: string;
  state: ChipState;
  pending: TagAction | null;
  /** Add shows: some item being edited lacks the tag, or its add is held, which a press undoes. */
  canAdd: boolean;
  /** Remove shows: some item being edited has the tag, or its remove is held, which a press undoes. */
  canRemove: boolean;
  /** The saved catalog has the tag, which a tag Save hasn't created yet doesn't. */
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
 * server merges the two tags, and so is a deleted tag's, which Save deletes before the rename, in the order they were
 * made.
 */
export function editTagNameProblem(name: string): FieldProblem | null {
  return tagNameFold(name) ? null : EMPTY_FIELD;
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
 * The new tag name's problem: an empty name, or the name of a tag in the category chosen for it, `category`, ignoring
 * case, as the editor shows the tags with the held changes, either of which disables Add tag. A tag in another category
 * may have the name. A name a held rename or delete freed is free, since Save sends the changes in the order they were
 * made. A name only a tag the profile hides has says so, since the tab doesn't show that one; `shows` tells which tags
 * show, every one when left out.
 */
export function newTagNameProblem(
  name: string,
  category: Pick<TagCategory, "id" | "name">,
  tags: readonly CatalogTag[],
  shows: (tag: CatalogTag) => boolean = () => true
): FieldProblem | null {
  const key = tagNameFold(name);
  if (!key) {
    return EMPTY_FIELD;
  }
  const taken = tags.find((tag) => sameCategory(tag.categoryId, category.id) && tagNameFold(tag.name) === key);
  if (!taken) {
    return null;
  }
  return { message: tagNameTakenMessage(category.name, !shows(taken)) };
}

/**
 * New tag name's message for a name the category chosen, `categoryName`, already has, saying so when only a tag the
 * profile hides has it.
 */
export function tagNameTakenMessage(categoryName: string, hidden: boolean): string {
  const message = `Use a name no other tag in ${categoryName} has.`;
  return hidden ? `${message} A tag this profile hides has it.` : message;
}

/** Whether two category ids name the same category, ignoring case, with no id read as Uncategorized's. */
function sameCategory(left: string | null | undefined, right: string | null | undefined): boolean {
  return categoryFold(left) === categoryFold(right);
}

/** Whether a category name is Uncategorized's, ignoring case and spaces. */
function isUncategorizedName(name: unknown): boolean {
  return String(name || "").trim().toLowerCase() === "uncategorized";
}

function isUncategorizedCategory(category: { id?: unknown; name?: unknown }): boolean {
  return isUncategorizedCategoryId(category.id) || isUncategorizedName(category.name);
}

function uncategorized(): TagCategory {
  return { id: UNCATEGORIZED_CATEGORY_ID, name: UNCATEGORIZED_CATEGORY_NAME, sortOrder: Number.MAX_SAFE_INTEGER };
}

export function createPendingTagEdits(): PendingTagEdits {
  return {
    upsertCategories: new Map(),
    catalogChanges: [],
    tagShowIn: new Map(),
    categoryShowIn: new Map()
  };
}

export function hasPendingTagEdits(pending: PendingTagEdits): boolean {
  return (
    pending.upsertCategories.size > 0 ||
    pending.catalogChanges.length > 0 ||
    pending.tagShowIn.size > 0 ||
    pending.categoryShowIn.size > 0
  );
}

/**
 * Entries held by tag id with each merged tag's entry moved to the tag it merged into, unless one is already held
 * there, and an entry whose tag `keep` doesn't keep dropped. The same map when nothing changes.
 */
function heldOnSurvivors<T>(entries: ReadonlyMap<string, T>, merges: ReadonlyMap<string, string>, keep: (id: string) => boolean = () => true): ReadonlyMap<string, T> {
  let changed = false;
  const next = new Map<string, T>();
  entries.forEach((entry, id) => {
    const into = merges.get(id);
    if (into !== undefined) {
      changed = true;
      if (!entries.has(into) && keep(into)) {
        next.set(into, entry);
      }
    } else if (keep(id)) {
      next.set(id, entry);
    } else {
      changed = true;
    }
  });
  return changed ? next : entries;
}

/** The ids of the tags held changes create, which the catalog doesn't have until Save. */
function heldNewTagIds(pending: Pick<PendingTagEdits, "catalogChanges">): Set<string> {
  return new Set(pending.catalogChanges.flatMap((change) => (change.kind === "create-tag" ? [change.id] : [])));
}

/** The ids of the categories held changes delete. */
export function heldCategoryDeletes(pending: Pick<PendingTagEdits, "catalogChanges">): Set<string> {
  return new Set(pending.catalogChanges.flatMap((change) => (change.kind === "delete-category" ? [change.categoryId] : [])));
}

/**
 * The held changes without each held delete of a new category, `saved` telling which categories the catalog has, and
 * without its create, once no held new tag or move names it: Save creates a deleted new category, and deletes it, only
 * while a request it sends puts a tag there, so that request lands as the tab shows. The same object when nothing
 * changes.
 */
export function withoutUnnamedNewCategories(pending: PendingTagEdits, saved: (categoryId: string) => boolean): PendingTagEdits {
  const named = new Set(
    pending.catalogChanges.flatMap((change) =>
      (change.kind === "create-tag" || change.kind === "update-tag") && change.categoryId !== null ? [change.categoryId] : []
    )
  );
  const unnamed = [...heldCategoryDeletes(pending)].filter((id) => !saved(id) && !named.has(id));
  if (unnamed.length === 0) {
    return pending;
  }
  const upsertCategories = new Map(pending.upsertCategories);
  unnamed.forEach((id) => upsertCategories.delete(id));
  const catalogChanges = pending.catalogChanges.filter((change) => change.kind !== "delete-category" || !unnamed.includes(change.categoryId));
  return { ...pending, upsertCategories, catalogChanges };
}

/**
 * The held adds, removes, and changes once the catalog changed elsewhere, as `change` says: each one held for a tag
 * merged into another is held for that tag, and each one for a tag the catalog no longer has, other than a new tag Save
 * hasn't created yet, goes, so Save sends no tag the catalog lacks, as does a held delete of a category the catalog no
 * longer has, other than a new one Save creates first, while a held change still names it. Gives back the same objects
 * when nothing changes.
 */
export function reviseHeldTags(
  itemTagChanges: ReadonlyMap<string, ItemTagChange>,
  pending: PendingTagEdits,
  change: TagCatalogChange
): { itemTagChanges: ReadonlyMap<string, ItemTagChange>; pending: PendingTagEdits } {
  const created = heldNewTagIds(pending);
  const keep = (id: string) => change.hasTag(id) || created.has(id);
  const catalogChanges = pending.catalogChanges.flatMap((held): CatalogChangeStep[] => {
    if (held.kind === "delete-category") {
      return change.hasCategory(held.categoryId) || pending.upsertCategories.has(held.categoryId) ? [held] : [];
    }
    if (held.kind === "create-tag") {
      return [held];
    }
    const id = change.merges.get(held.id) ?? held.id;
    return keep(id) ? [id === held.id ? held : { ...held, id }] : [];
  });
  const changesChanged =
    catalogChanges.length !== pending.catalogChanges.length || catalogChanges.some((held, index) => held !== pending.catalogChanges[index]);
  const tagShowIn = heldOnSurvivors(pending.tagShowIn, change.merges, keep);
  return {
    itemTagChanges: heldOnSurvivors(itemTagChanges, change.merges, keep),
    pending:
      changesChanged || tagShowIn !== pending.tagShowIn
        ? withoutUnnamedNewCategories({ ...pending, catalogChanges: changesChanged ? catalogChanges : pending.catalogChanges, tagShowIn }, (id) =>
            change.hasCategory(id)
          )
        : pending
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
        name: id === UNCATEGORIZED_CATEGORY_ID ? UNCATEGORIZED_CATEGORY_NAME : String(category.name || ""),
        sortOrder: Number(category.sortOrder ?? 0)
      });
    }
  }
  return Array.from(deduped.values());
}

/** Orders categories by their saved sort order, then name, as the Tags tab starts them and lists of tags by category order them. */
export function bySortOrderThenName(a: { name: string; sortOrder?: number | null }, b: { name: string; sortOrder?: number | null }): number {
  const x = Number(a.sortOrder || 0);
  const y = Number(b.sortOrder || 0);
  return x !== y ? x - y : compareTagNames(a.name, b.name);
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

/** A tag as the held changes leave it, and whether the saved catalog has it. */
interface EditedTag extends CatalogTag {
  saved: boolean;
}

/**
 * The tags, as the tab shows them with the held changes, that deleting category `categoryId` after those changes would
 * merge into tags of their names in Uncategorized, in name order.
 */
export function categoryDeleteMerges(
  model: Pick<TagEditorModel, "tags"> | null,
  pending: Pick<PendingTagEdits, "catalogChanges">,
  categoryId: string
): CatalogTag[] {
  const before = editedTags(model, pending);
  const after = editedTags(model, { catalogChanges: [...pending.catalogChanges, { kind: "delete-category", categoryId }] });
  return before.tags
    .filter((tag) => after.merges.has(tag.id))
    .map(({ id, name, categoryId: category }) => ({ id, name, categoryId: category }))
    .sort((a, b) => compareTagNames(a.name, b.name));
}

/**
 * The category delete confirmation's sentence about the tags its delete would merge, `merging`, or none without any:
 * the tags the tab shows by name, and those the profile hides, which `shows` tells, as a count, since the tab doesn't
 * show them.
 */
export function categoryDeleteMergeText(merging: readonly CatalogTag[], shows: (tag: CatalogTag) => boolean = () => true): string {
  if (merging.length === 0) {
    return "";
  }
  const hidden = merging.filter((tag) => !shows(tag)).length;
  const parts = [...merging.filter(shows).map((tag) => `"${tag.name}"`), ...(hidden > 0 ? [`${countText(hidden, "tag")} this profile hides`] : [])];
  return `${listText(parts)} will merge into the Uncategorized ${merging.length === 1 ? "tag of that name" : "tags of those names"}.`;
}

/**
 * The saved tags with the held changes applied in the order they were made, as the server applies them as Save sends
 * them: a new tag added, a rename or move changing only its tag, a tag's delete removing it, and a category's delete
 * moving the tags it holds by then to Uncategorized. A tag that a rename, a move, or a category's delete leaves with the
 * name of another tag in its category, ignoring case, merges into that one, which keeps its id, its category, and its
 * own Show in, and takes the new name of a rename, or keeps its own. `merges` maps each merged tag's id to the id of the
 * tag it is part of now.
 */
export function editedTags(
  model: Pick<TagEditorModel, "tags"> | null,
  pending: Pick<PendingTagEdits, "catalogChanges">
): { tags: EditedTag[]; merges: ReadonlyMap<string, string> } {
  let tags = (model?.tags ?? []).flatMap((tag): EditedTag[] => {
    const name = String(tag.name || "");
    return name ? [{ id: tag.id, name, categoryId: String(tag.categoryId || UNCATEGORIZED_CATEGORY_ID), saved: true }] : [];
  });
  const merges = new Map<string, string>();
  /** The tag of `name` in `categoryId`, other than `tag`, which a change leaving `tag` there merges it into. */
  const namesake = (tag: EditedTag, name: string, categoryId: string) =>
    tags.find((candidate) => candidate !== tag && sameCategory(candidate.categoryId, categoryId) && tagNameFold(candidate.name) === tagNameFold(name));
  const merge = (tag: EditedTag, into: EditedTag) => {
    tags = tags.filter((candidate) => candidate !== tag);
    merges.forEach((intoId, fromId) => {
      if (intoId === tag.id) {
        merges.set(fromId, into.id);
      }
    });
    merges.set(tag.id, into.id);
  };
  for (const change of pending.catalogChanges) {
    if (change.kind === "delete-category") {
      if (isUncategorizedCategoryId(change.categoryId)) {
        continue;
      }
      for (const tag of tags.filter((candidate) => sameCategory(candidate.categoryId, change.categoryId))) {
        const into = namesake(tag, tag.name, UNCATEGORIZED_CATEGORY_ID);
        if (into) {
          merge(tag, into);
        } else {
          tag.categoryId = UNCATEGORIZED_CATEGORY_ID;
        }
      }
      continue;
    }
    if (change.kind === "create-tag") {
      tags.push({ id: change.id, name: change.name, categoryId: change.categoryId || UNCATEGORIZED_CATEGORY_ID, saved: false });
      continue;
    }
    const tag = tags.find((candidate) => candidate.id === change.id);
    if (!tag) {
      continue;
    }
    if (change.kind === "delete-tag") {
      tags = tags.filter((candidate) => candidate !== tag);
      continue;
    }
    const categoryId = change.categoryId ?? tag.categoryId;
    const name = change.name ?? tag.name;
    const into = namesake(tag, name, categoryId);
    if (!into) {
      tag.name = name;
      tag.categoryId = categoryId;
      continue;
    }
    if (change.name !== null) {
      into.name = name;
    }
    merge(tag, into);
  }
  return { tags, merges };
}

/**
 * The catalog with the pending edits applied: renamed and new categories, deleted ones gone with their tags under
 * Uncategorized, new, renamed, moved, merged, and deleted tags, and merged tags' counts on the tags they merged into. Categories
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
  const deleted = heldCategoryDeletes(pending);
  categories = categories.filter((category) => isUncategorizedCategoryId(category.id) || !deleted.has(category.id));

  const edited = editedTags(model, pending);
  const tags = edited.tags.map(({ id, name, categoryId }): CatalogTag => ({ id, name, categoryId }));

  const counts = new Map<string, number>();
  for (const row of source.tagCounts ?? []) {
    const count = Number(row?.itemCount ?? 0);
    if (row?.tagId && count > 0) {
      counts.set(row.tagId, count);
    }
  }
  // A merged tag's count moves to the tag it merged into. The union can't be known from counts, so it takes the
  // larger of the two, as many as surely hold it.
  edited.merges.forEach((intoId, fromId) => {
    const moved = counts.get(fromId);
    if (moved !== undefined) {
      counts.delete(fromId);
      counts.set(intoId, Math.max(moved, counts.get(intoId) ?? 0));
    }
  });
  const shownIds = new Set(tags.map((tag) => tag.id));
  counts.forEach((_, id) => {
    if (!shownIds.has(id)) {
      counts.delete(id);
    }
  });
  const categoryIds = new Set(categories.map((category) => category.id));
  for (const tag of tags) {
    if (!tag.categoryId || !categoryIds.has(tag.categoryId)) {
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
  itemTagChanges.forEach((change, id) => {
    counts.set(id, change.action === "add" ? display.itemCount : 0);
  });
  const tagCounts = [...counts].filter(([, count]) => count > 0).map(([tagId, count]) => ({ tagId, itemCount: count }));
  return {
    categories: display.categories
      .filter((category) => !isUncategorizedCategoryId(category.id))
      .map((category) => ({ id: category.id, name: category.name, sortOrder: category.sortOrder })),
    tags: display.tags.map((tag) => ({ id: tag.id, name: tag.name, categoryId: isUncategorizedCategoryId(tag.categoryId) ? "" : tag.categoryId })),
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
  const held = tags
    .filter((tag) => (isUncategorizedCategoryId(tag.categoryId) ? UNCATEGORIZED_CATEGORY_ID : tag.categoryId) === category.id)
    .map((tag) => [tag.id, tag.name]);
  return JSON.stringify([category.name, held]);
}

/** Which categories, and which tags in their category, the Tags tab shows. */
export interface TagRowsShown {
  category(categoryId: string): boolean;
  tag(tag: Pick<CatalogTag, "id" | "categoryId">): boolean;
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
    tag(tag) {
      return category(tag.categoryId) && shownWithHeld(held.tagShowIn.get(tag.id), profile, !hidden?.ownTags.has(tag.id));
    }
  };
}

/**
 * The Tags tab's categories, each with its tags in name order. A category is collapsed unless `expanded` holds it, and
 * the saved `model` tells which ones hold unsaved changes and which tags Save hasn't created yet, as a Show in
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
  const savedIds = new Set(saved.tags.map((tag) => tag.id));
  return display.categories.flatMap((category) => {
    if (!shown.category(category.id)) {
      return [];
    }
    const isUncategorized = isUncategorizedCategoryId(category.id);
    const tags = display.tags.filter(
      (tag) => (isUncategorizedCategoryId(tag.categoryId) ? UNCATEGORIZED_CATEGORY_ID : tag.categoryId) === category.id
    );
    const chips = tags
      .filter((tag) => shown.tag(tag))
      .map((tag): TagChipRow => {
        const state = chipState(display.counts.get(tag.id) ?? 0, display.itemCount);
        const pending = itemTagChanges.get(tag.id)?.action ?? null;
        // Only what would change something shows: with no item being edited, Add and Remove change nothing, nor does
        // Add on a tag every item has, or Remove on one none has, unless its own change is held, which a press undoes.
        return {
          id: tag.id,
          name: tag.name,
          state,
          pending,
          canAdd: pending === "add" || (display.itemCount > 0 && state !== "state-all"),
          canRemove: pending === "remove" || (display.itemCount > 0 && state !== "state-none"),
          saved: savedIds.has(tag.id)
        };
      });
    // Uncategorized shows only while it has tags, so it goes once every one of them is hidden.
    if (isUncategorized && chips.length === 0) {
      return [];
    }
    const showInHeld =
      view.held !== undefined &&
      (view.held.categoryShowIn.has(category.id) || tags.some((tag) => view.held!.tagShowIn.has(tag.id)));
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
  tagId: string,
  action: TagAction
): Map<string, ItemTagChange> {
  const next = new Map(itemTagChanges);
  if (next.get(tagId)?.action === action) {
    next.delete(tagId);
  } else {
    next.set(tagId, { action });
  }
  return next;
}

/**
 * The Show in choice of the tag with `tagId` without one held for it: the saved tag's, as the profile list has it, a
 * tag another merges into keeping its own, or for a tag Save hasn't created yet, every profile.
 */
export function tagShowInBase(
  model: TagEditorModel | null,
  tagId: string,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  const saved = (model?.tags ?? []).some((tag) => tag.id === tagId);
  return startingShowIn("tag", saved ? { id: tagId } : null, profiles, newProfiles);
}

/**
 * The Show in choice a category has without one held for it: the saved category's, as the profile list has it, or for
 * a category Save hasn't created yet, every profile.
 */
export function categoryShowInBase(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  categoryId: string,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  const saved = (model?.categories ?? []).some((category) => category.id === categoryId);
  return startingShowIn("category", saved ? { id: categoryId } : null, profiles, newProfiles);
}

/**
 * The held changes with `edit` held too: its rename, its move to another category, or both, as one more held change,
 * and its Show in, which a choice put back as it was saved holds nothing for.
 */
export function withTagEdit(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  edit: TagEditDraft,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): PendingTagEdits {
  const name = edit.name.trim();
  const tagShowIn = new Map(pending.tagShowIn);
  tagShowIn.delete(edit.id);
  if (!sameShowIn(edit.showIn, tagShowInBase(model, edit.id, profiles, newProfiles))) {
    tagShowIn.set(edit.id, edit.showIn);
  }
  const moved = edit.categoryId !== edit.oldCategoryId;
  // A change of capitals alone is a rename too.
  const renamed = name !== edit.oldName.trim();
  if (!renamed && !moved) {
    return { ...pending, tagShowIn };
  }
  // A move alone sends no name, so it keeps a rename another device makes before Save.
  const update: TagChangeStep = { kind: "update-tag", id: edit.id, name: renamed ? name : null, categoryId: moved ? edit.categoryId : null };
  return { ...pending, catalogChanges: [...pending.catalogChanges, update], tagShowIn };
}

/**
 * The held changes and adds and removes with the tags of `tagIds` deleted: a new tag Save hasn't created yet only
 * goes, with its held changes, since the server has no tag to delete, and any other is deleted after the changes held
 * before it, which another tag's may need. Each one's held add or remove and Show in go too. A tag a held rename merged
 * into a dropped new tag would stand again, under that tag's name, so it is deleted too, as the tab showed it gone.
 */
export function withTagDeletes(
  model: Pick<TagEditorModel, "tags" | "categories"> | null,
  pending: PendingTagEdits,
  itemTagChanges: ReadonlyMap<string, ItemTagChange>,
  tagIds: readonly string[]
): { pending: PendingTagEdits; itemTagChanges: ReadonlyMap<string, ItemTagChange> } {
  const created = heldNewTagIds(pending);
  const dropped = new Set(tagIds.filter((id) => created.has(id)));
  const deletes = tagIds.filter((id) => !created.has(id)).map((id): TagChangeStep => ({ kind: "delete-tag", id }));
  const tagShowIn = new Map(pending.tagShowIn);
  const changes = new Map(itemTagChanges);
  for (const id of tagIds) {
    tagShowIn.delete(id);
    changes.delete(id);
  }
  const kept = pending.catalogChanges.filter((change) => change.kind === "delete-category" || !dropped.has(change.id));
  const saved = new Set((model?.categories ?? []).map((category) => category.id));
  const next = withoutUnnamedNewCategories({ ...pending, catalogChanges: [...kept, ...deletes], tagShowIn }, (id) => saved.has(id));
  const shown = new Set(editedTags(model, pending).tags.map((tag) => tag.id));
  const standing = editedTags(model, next).tags.filter((tag) => !shown.has(tag.id)).map((tag) => tag.id);
  return standing.length > 0 ? withTagDeletes(model, next, changes, standing) : { pending: next, itemTagChanges: changes };
}

/**
 * The held adds and removes once held edits merge tags into others: each one held for a merged tag is held for the tag
 * it merged into, unless one is held there already, since Save sends the merge first.
 */
export function itemTagChangesAfterMerges(
  model: TagEditorModel | null,
  pending: PendingTagEdits,
  itemTagChanges: ReadonlyMap<string, ItemTagChange>
): ReadonlyMap<string, ItemTagChange> {
  return heldOnSurvivors(itemTagChanges, editedTags(model, pending).merges);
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
 * The request for the Show in choices held, each naming its tag or category by id, leaving out one for a tag merged
 * into another or deleted, and one that is now as its tag or category has it, such as a new one's left at every
 * profile, or null for none.
 */
function heldVisibility(state: TagSavePlanState, display: TagEditorDisplay): SetVisibilityRequest | null {
  const changes: VisibilityChange[] = [];
  state.pending.categoryShowIn.forEach((choice, categoryId) => {
    const kept = display.categories.some((category) => category.id === categoryId);
    if (kept && !sameShowIn(choice, categoryShowInBase(state.model, state.pending, categoryId, state.profiles, state.newProfiles))) {
      changes.push(visibilityChange("category", categoryId, choice));
    }
  });
  state.pending.tagShowIn.forEach((choice, tagId) => {
    const kept = display.tags.some((tag) => tag.id === tagId);
    if (kept && !sameShowIn(choice, tagShowInBase(state.model, tagId, state.profiles, state.newProfiles))) {
      changes.push(visibilityChange("tag", tagId, choice));
    }
  });
  return changes.length > 0 ? { changes, clientId: state.clientId } : null;
}

/**
 * The requests that save the editor's changes, in the order they are sent: the categories, then the catalog's changes
 * in the order they were made, then Show in, then the adds and removes. A new category a held delete removes is created
 * after the others, since it holds tags made or moved into it, which its delete moves as the tab shows. A new or moved
 * tag whose category is gone otherwise, as after another device deleted it, goes to Uncategorized, as the tab shows it.
 */
export function planTagEdits(state: TagSavePlanState): TagSaveStep[] {
  const display = tagEditorDisplay(state.model, state.pending, state.order);
  const toPlan = (category: TagCategory) => ({
    id: String(category.id || ""),
    name: String(category.name || ""),
    sortOrder: Number(category.sortOrder || 0)
  });
  const deleted = heldCategoryDeletes(state.pending);
  const saved = new Set((state.model?.categories ?? []).map((category) => category.id));
  const deletedNew = [...deleted].flatMap((id) => {
    const category = saved.has(id) ? undefined : state.pending.upsertCategories.get(id);
    return category ? [category] : [];
  });
  const shownCategoryId = (categoryId: string) =>
    deleted.has(categoryId) || display.categories.some((category) => category.id === categoryId) ? categoryId : UNCATEGORIZED_CATEGORY_ID;
  const addTagIds: string[] = [];
  const removeTagIds: string[] = [];
  state.itemTagChanges.forEach((change, tagId) => {
    (change.action === "add" ? addTagIds : removeTagIds).push(tagId);
  });
  return planTagEditorSave({
    baselineCategories: (state.model?.categories ?? []).map(toPlan),
    displayCategories: [...display.categories, ...deletedNew].map(toPlan),
    catalogChanges: state.pending.catalogChanges.map((change): CatalogChangeStep => {
      if (change.kind === "create-tag") {
        return { ...change, categoryId: shownCategoryId(change.categoryId) };
      }
      return change.kind === "update-tag" && change.categoryId !== null ? { ...change, categoryId: shownCategoryId(change.categoryId) } : change;
    }),
    visibility: heldVisibility(state, display),
    itemIds: state.itemIds,
    addTagIds,
    removeTagIds,
    autoTagAssignments: []
  });
}

/** The routes the save steps post to. */
type TagSaveRoute = Extract<
  ApiRoute<"post">,
  | "/api/tag-editor/upsert-category"
  | "/api/tag-editor/delete-category"
  | "/api/tag-editor/create-tag"
  | "/api/tag-editor/update-tag"
  | "/api/tag-editor/delete-tag"
  | "/api/profiles/visibility"
  | "/api/tag-editor/apply-item-tags"
  | "/api/autotag/apply"
>;

export interface TagSaveRequest {
  route: TagSaveRoute;
  body: unknown;
  /** Names the step in a failed save's message, such as "Tag apply failed.". */
  label: string;
}

/** The request that sends one save step. */
export function tagSaveRequest(step: TagSaveStep): TagSaveRequest {
  switch (step.kind) {
    case "upsert-category":
      return {
        route: "/api/tag-editor/upsert-category",
        body: { id: step.id, name: step.name, sortOrder: step.sortOrder },
        label: "Category update"
      };
    case "delete-category":
      return {
        route: "/api/tag-editor/delete-category",
        body: { categoryId: step.categoryId, newCategoryId: null },
        label: "Category delete"
      };
    case "create-tag":
      return {
        route: "/api/tag-editor/create-tag",
        body: { id: step.id, name: step.name, categoryId: step.categoryId || "" },
        label: "Tag update"
      };
    case "update-tag":
      return {
        route: "/api/tag-editor/update-tag",
        body: { id: step.id, name: step.name, categoryId: step.categoryId },
        label: "Tag rename"
      };
    case "delete-tag":
      return { route: "/api/tag-editor/delete-tag", body: { id: step.id }, label: "Tag delete" };
    case "set-visibility":
      return { route: "/api/profiles/visibility", body: step.request, label: "Visibility update" };
    case "apply-item-tags":
      return {
        route: "/api/tag-editor/apply-item-tags",
        body: { itemIds: step.itemIds, addTagIds: step.addTagIds, removeTagIds: step.removeTagIds },
        label: "Tag apply"
      };
    case "apply-auto-tag":
      return {
        route: "/api/autotag/apply",
        body: { assignments: step.assignments.map((assignment) => ({ tagId: assignment.tagId, itemIds: assignment.itemIds })) },
        label: "Auto-tag apply"
      };
  }
}


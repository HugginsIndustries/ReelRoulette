import { categoryFold } from "../profiles/profileVisibility";
import type { ServerEventPayloads } from "../types/serverContracts";
import { UNCATEGORIZED_CATEGORY_ID } from "./uncategorized";

/**
 * What a `tagCatalogChanged` tells a device about the ids it holds: the tags the change merged into another, whose ids
 * move to the tag they merged into, and the tags and categories the catalog has now, so a device drops the ids of
 * deleted ones from what it holds, as the server dropped them from what it stores.
 */
export interface TagCatalogChange {
  /** Each merged tag's id, to the id of the tag it merged into. */
  readonly merges: ReadonlyMap<string, string>;
  /** Whether the catalog has the tag of this id. */
  hasTag(id: string): boolean;
  /** Whether the catalog has the category of this id, ignoring case, Uncategorized and no id always. */
  hasCategory(id: string): boolean;
}

export function tagCatalogChange(
  payload: Pick<ServerEventPayloads["tagCatalogChanged"], "categories" | "tags" | "merges">
): TagCatalogChange {
  const tagIds = new Set(payload.tags.map((tag) => tag.id));
  const categoryIds = new Set([UNCATEGORIZED_CATEGORY_ID, ...payload.categories.map((category) => categoryFold(category.id))]);
  return {
    merges: new Map((payload.merges ?? []).map((merge) => [merge.fromId, merge.intoId])),
    hasTag: (id) => tagIds.has(id),
    hasCategory: (id) => categoryIds.has(categoryFold(id))
  };
}

/**
 * The ids with the tag of `intoId` in place of the tag of `fromId`, once, where the first of the two was, or the same
 * list when it doesn't hold `fromId`. Its counterpart is the server's merge in the filters it stores (ReplacingTag in
 * LibraryCatalogStoredValues), and both are locked to shared/fixtures/filter-tag-merge-delete.json.
 */
export function mergeTagId(ids: readonly string[], fromId: string, intoId: string): readonly string[] {
  if (!ids.includes(fromId)) {
    return ids;
  }
  const either = (id: string) => id === fromId || id === intoId;
  const first = ids.findIndex(either);
  const rest = ids.filter((id) => !either(id));
  return [...rest.slice(0, first), intoId, ...rest.slice(first)];
}

/**
 * The ids without the tag of `id`, or the same list when it doesn't hold it. Its counterpart is the server's delete in
 * the filters it stores (RemovingTag in LibraryCatalogStoredValues), and both are locked to
 * shared/fixtures/filter-tag-merge-delete.json.
 */
export function removeTagId(ids: readonly string[], id: string): readonly string[] {
  return ids.includes(id) ? ids.filter((each) => each !== id) : ids;
}

/** The ids with each merged tag's id moved to the tag it merged into, as `mergeTagId` moves one, or the same list. */
export function mergeTagIds(ids: readonly string[], merges: ReadonlyMap<string, string>): readonly string[] {
  let merged = ids;
  merges.forEach((intoId, fromId) => {
    merged = mergeTagId(merged, fromId, intoId);
  });
  return merged;
}

/**
 * The ids as a catalog change leaves them: each merged tag's id moved to the tag it merged into, and the ids of tags
 * the catalog lacks dropped, except those `keep` says to keep, such as a new tag held before Save. The same list when
 * nothing changes.
 */
export function reviseTagIds(ids: readonly string[], change: TagCatalogChange, keep: (id: string) => boolean = () => false): readonly string[] {
  const revised = mergeTagIds(ids, change.merges);
  const known = revised.filter((id) => change.hasTag(id) || keep(id));
  return known.length === revised.length ? revised : known;
}

/** Match modes, keyed by category id, without those of categories the catalog lacks, or the same modes when it has all. */
export function reviseMatchModes<T>(modes: Record<string, T> | null | undefined, change: TagCatalogChange): Record<string, T> | null | undefined {
  if (!modes) {
    return modes;
  }
  const kept = Object.entries(modes).filter(([id]) => change.hasCategory(id));
  if (kept.length === Object.keys(modes).length) {
    return modes;
  }
  return kept.length > 0 ? Object.fromEntries(kept) : null;
}

/** A filter's fields that hold tag and category ids, in either of its shapes: the app's own or the API's. */
interface FilterIds {
  includedTagIds?: string[] | null;
  excludedTagIds?: string[] | null;
  categoryLocalMatchModes?: Record<string, unknown> | null;
}

/**
 * A filter as a catalog change leaves it: its included and excluded tags revised as `reviseTagIds` says, and the match
 * modes of categories the catalog lacks dropped, as the server leaves the filters it stores. The same filter when
 * nothing changes.
 */
export function reviseFilter<F extends FilterIds>(filter: F, change: TagCatalogChange): F {
  const includedTagIds = filter.includedTagIds ? reviseTagIds(filter.includedTagIds, change) : filter.includedTagIds;
  const excludedTagIds = filter.excludedTagIds ? reviseTagIds(filter.excludedTagIds, change) : filter.excludedTagIds;
  const categoryLocalMatchModes = reviseMatchModes(filter.categoryLocalMatchModes, change);
  if (
    includedTagIds === filter.includedTagIds &&
    excludedTagIds === filter.excludedTagIds &&
    categoryLocalMatchModes === filter.categoryLocalMatchModes
  ) {
    return filter;
  }
  return {
    ...filter,
    includedTagIds: includedTagIds && [...includedTagIds],
    excludedTagIds: excludedTagIds && [...excludedTagIds],
    categoryLocalMatchModes
  } as F;
}

/** Category ids, such as tag spread's, without those of categories the catalog lacks, or the same list when it has all. */
export function reviseCategoryIds(ids: readonly string[], change: TagCatalogChange): readonly string[] {
  const kept = ids.filter((id) => change.hasCategory(id));
  return kept.length === ids.length ? ids : kept;
}

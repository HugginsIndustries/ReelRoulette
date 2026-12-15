import { HttpStatusError } from "../api/serverRequest";
import type { AppApi } from "../state/appApi";
import type { LibrarySortMode } from "./libraryBrowseModel";
import { projectionItemOf, type LibraryProjectionItem } from "./libraryProjectionModel";

/** Reads one item, or null for one that has left the library. Any other failure throws, as `postJson` does. */
export async function readLibraryItem(
  api: Pick<AppApi, "postJson">,
  itemId: string,
  options?: RequestInit
): Promise<LibraryProjectionItem | null> {
  try {
    return projectionItemOf(await api.postJson("/api/library/item", { id: itemId }, options));
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

/** The Library's sort, for a read that takes it. */
export interface LibraryItemsSort {
  sortMode: LibrarySortMode;
  sortDescending: boolean;
}

/**
 * Reads the items with `itemIds`, once each, in `sort` when given, or else in the order each was first named. Items that
 * left the library, or whose source is off, are left out. Any failure throws, as `postJson` does.
 */
export async function readLibraryItems(
  api: Pick<AppApi, "postJson">,
  itemIds: readonly string[],
  sort: LibraryItemsSort | null = null,
  options?: RequestInit
): Promise<LibraryProjectionItem[]> {
  if (itemIds.length === 0) {
    return [];
  }
  const answer = await api.postJson("/api/library/items", { itemIds: [...itemIds], ...sort }, options);
  return answer.items.map(projectionItemOf);
}

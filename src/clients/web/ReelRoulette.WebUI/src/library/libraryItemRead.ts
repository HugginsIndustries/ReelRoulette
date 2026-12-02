import { HttpStatusError } from "../api/serverRequest";
import type { AppApi } from "../state/appApi";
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

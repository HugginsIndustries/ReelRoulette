import { getProjectionItemAspectRatio } from "../library/libraryGridController";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";

/** The shapes of the Library tiles of `items`, in order, as the Library's grid lays them out. */
export function buildItemAspectRatios(items: readonly LibraryProjectionItem[], showPosters: boolean): number[] {
  return items.map((item) => getProjectionItemAspectRatio(item, showPosters));
}

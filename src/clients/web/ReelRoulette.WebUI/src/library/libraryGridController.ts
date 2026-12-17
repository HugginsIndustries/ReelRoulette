import { shownPoster, tileAspectRatio } from "../grid/tileGridLayout";
import {
  createTileGridController,
  type GridZoomFigures,
  type TileGridCoverage
} from "../grid/tileGridController";
import type { TileGridModel } from "../grid/tileGridRows";
import { resumeShareOf, tileImageUrl } from "../grid/tileGridTile";
import { shownName } from "./itemMetadata";
import type { LibraryProjectionItem } from "./libraryProjectionModel";
import { LIBRARY_NO_MATCH_MESSAGE } from "./libraryOverlayModel";
import { LIBRARY_QUERY_WINDOW_SIZE } from "./libraryQuerySession";

export type LibraryGridCoverage = TileGridCoverage;

export interface LibraryGridController {
  setBrowseContent(input: { visibleItems: readonly LibraryProjectionItem[]; resetScroll?: boolean }): void;
  /** Marks the playing item's tile, or none, on the tiles shown and on those shown later. */
  setPlayingItemId(itemId: string | null): void;
  /** Marks the tile a menu acts on alone, or none, on the tiles shown and on those shown later. */
  setMenuItemId(itemId: string | null): void;
  /** Marks the selected items' tiles, as `isSelected` says, on the tiles shown and on those shown later. */
  setSelection(isSelected: (itemId: string) => boolean): void;
  /**
   * Whether movies' tiles show their posters, which lays the tiles out again at once, or, while the grid is hidden, as it
   * next shows, keeping the first item in view at the view's top.
   */
  setShowPosters(showPosters: boolean): void;
  measureCoverage(): LibraryGridCoverage | null;
  flushDeferredLayout(): void;
  destroy(): void;
}

export interface LibraryGridOptions {
  onCoverage?: (coverage: LibraryGridCoverage) => void;
  /** The row height the rows aim for, a whole number of pixels from 120 to 300. Defaults to 160. */
  rowHeight?: number;
  /** Whether movies' tiles show their posters at first. Defaults to off. */
  showPosters?: boolean;
  /** A zoom over the grid settled at a new row height for the rows to aim for. */
  onRowHeightChange?: (rowHeight: number) => void;
  /**
   * A zoom over the grid showed a scale, or settled when `settled` says so: the row height it would settle at there, or
   * settled at, and the gap at that height, for Show layout measurements.
   */
  onZoom?: (zoom: GridZoomFigures, settled: boolean) => void;
  /** Whether a finger's moves now drag a tile rather than scroll the grid, as `liftTile` says. */
  holdsTouch?: () => boolean;
}

/** The shape of a Library item's tile, as `tileAspectRatio` says: its poster's while it shows one, and its thumbnail's otherwise. */
export function getProjectionItemAspectRatio(item: LibraryProjectionItem, showPosters: boolean): number {
  return tileAspectRatio(item.mediaType, shownPoster(item, showPosters), item.thumbnailWidth ?? 0, item.thumbnailHeight ?? 0);
}

/**
 * A Library item's tile: keyed by the item's id, shaped by its poster while it shows one and by its thumbnail
 * otherwise, and showing the poster, or the thumbnail of an item that has one, as `tileImageUrl` says.
 */
export function libraryTileModel(apiBaseUrl: string, showPosters: () => boolean): TileGridModel<LibraryProjectionItem> {
  return {
    keyOf: (item) => item.id,
    aspectOf: (item) => getProjectionItemAspectRatio(item, showPosters()),
    viewOf: (item, tileWidth, tileHeight) => ({
      tileWidth,
      tileHeight,
      name: shownName(item.metadata.title, item.fileName),
      imageUrl: tileImageUrl(apiBaseUrl, item.id, shownPoster(item, showPosters()), item.hasThumbnail, item.thumbnailVersion),
      isFavorite: item.isFavorite,
      isBlacklisted: item.isBlacklisted,
      resumeShare: resumeShareOf(item.resumePosition)
    }),
    keyAttribute: "itemId"
  };
}

/**
 * The Library tab's grid: the shared tile grid of the Library's items, which loads a page at a time as its coverage
 * asks, and reads "No items match" while nothing matches.
 */
export function createLibraryGridController(
  container: HTMLElement,
  apiBaseUrl: string,
  options?: LibraryGridOptions
): LibraryGridController {
  let showPosters = options?.showPosters ?? false;
  const grid = createTileGridController(container, libraryTileModel(apiBaseUrl, () => showPosters), {
    empty: { text: LIBRARY_NO_MATCH_MESSAGE, className: "library-overlay-status" },
    onCoverage: options?.onCoverage,
    coveragePageSize: LIBRARY_QUERY_WINDOW_SIZE,
    rowHeight: options?.rowHeight,
    onRowHeightChange: options?.onRowHeightChange,
    onZoom: options?.onZoom,
    holdsTouch: options?.holdsTouch
  });

  return {
    setBrowseContent: ({ visibleItems, resetScroll }) => grid.setContent({ items: visibleItems, resetScroll }),
    setPlayingItemId: grid.setPlayingKey,
    setMenuItemId: grid.setMenuKey,
    setSelection: grid.setSelection,
    setShowPosters(next) {
      if (next === showPosters) {
        return;
      }
      showPosters = next;
      grid.reshape();
    },
    measureCoverage: grid.measureCoverage,
    flushDeferredLayout: grid.flushDeferredLayout,
    destroy: grid.destroy
  };
}

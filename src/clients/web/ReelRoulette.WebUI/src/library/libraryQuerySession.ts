import { requestFailure } from "../api/serverRequest";
import type { FilterState, FlagFilterMode } from "../filter/filterStateModel";
import { cloneFilterState, createDefaultFilterState, serializeFilterStateForApi } from "../filter/filterStateModel";
import type { components } from "../types/openapi.generated";
import type { ItemMetadataChange, ItemRatingChange, ItemStateChange, ServerEventPayloads } from "../types/serverContracts";
import { mergeTagIds, reviseFilter, type TagCatalogChange } from "../tags/tagCatalogChange";
import {
  createDefaultBrowseControls,
  formatBrowseResultSummary,
  type LibraryBrowseControls,
  type LibrarySortMode
} from "./libraryBrowseModel";
import { DEFAULT_GRID_OVERSCAN_PX } from "../grid/tileGridVirtualizer";
import type { LibraryProjectionItem, LibraryQueryPage } from "./libraryProjectionModel";
import {
  applyItemMetadataChanged,
  applyItemRatingChanged,
  applyItemStateChanged,
  applyPlaybackRecorded,
  applyResumePositionChanged,
  findProjectionItem,
  indexProjectionItems
} from "./libraryProjectionSync";
import type { PlaybackRecordedPayload, ResumePositionChangedPayload } from "./libraryProjectionSync";

export const LIBRARY_QUERY_WINDOW_SIZE = 200;
/** The server's query limit, so a reload of up to this many loaded tiles is one request. */
export const LIBRARY_QUERY_RELOAD_LIMIT = 10_000;
export const LIBRARY_QUERY_SEARCH_DEBOUNCE_MS = 300;

export type LibraryQueryKind = "reset" | "reload" | "append";
export type LibraryQueryTileEvent = "favorite" | "playback" | "tags" | "rating" | "metadata";
export type LibraryQueryTileEffect = "patch" | "reload";
export type LibraryWindowPhase = "idle" | "loading" | "ready" | "empty" | "error";

type LibraryIdsQueryRequest = components["schemas"]["LibraryIdsQueryRequest"];

/**
 * What a query matches by: the filter, the search, and the active profile, without its sort or its page, as
 * `POST /api/library/query-ids` takes them, always with the filter and the search, and with the profile unless it is
 * the default one before the profile list has given its id.
 */
export type LibraryMatchQuery = {
  [Key in "filterState" | "search"]-?: NonNullable<LibraryIdsQueryRequest[Key]>;
} & Pick<LibraryIdsQueryRequest, "profileId">;

export interface LibraryQueryRequest extends LibraryMatchQuery {
  sortMode: LibrarySortMode;
  sortDescending: boolean;
  offset: number;
  limit: number;
}

export interface LibraryQuerySessionSnapshot {
  items: readonly LibraryProjectionItem[];
  totalCount: number;
  searchBaselineCount: number;
  hasResult: boolean;
  phase: LibraryWindowPhase;
  /** What a failed first load says in place of the tiles, such as "Library load failed.", or null. */
  failureText: string | null;
  /** The failed load's HTTP status, when the error carried one, such as 408 from a server stalled on its storage. */
  errorStatus: number | null;
  /** The count line, while the window is ready. */
  summary: string | null;
  searchQuery: string;
  overlayVisible: boolean;
  scrollTop: number;
  inFlight: boolean;
}

export interface LibraryQuerySessionEvent {
  scroll: "top" | "keep";
  /** The window was read again from its first page, so items may have left the results. */
  reloaded?: boolean;
  /**
   * A failed load's message: for the first page, its `last.log` line, with its status, since the body shows
   * `failureText`; for a later one, the popup's text.
   */
  statusMessage: string | null;
  /**
   * Which load `statusMessage` reports failed: the first page, which the body shows in place of the tiles, or a later
   * one, which leaves the tiles already loaded.
   */
  failure?: "load" | "browse";
  /** A later page's failure's `last.log` line, with its status and without the server's reason, for the popup to relay. */
  logText?: string;
  /** The HTTP status of the failed request `statusMessage` reports, when it carried one, such as 401. */
  failureStatus?: number | null;
}

/** The items a tag change reached, and the ids of the tags it added and removed. */
export type ItemTagsChange = Pick<ServerEventPayloads["itemTagsChanged"], "resolvedItemIds" | "addedTagIds" | "removedTagIds">;

export interface LibraryTileFlags {
  isFavorite: boolean;
  isBlacklisted: boolean;
}

/**
 * One item's change from a favorite, blacklist, playback, tag, or rating event. `before` is the favorite and blacklist
 * before the event: the loaded tile's, or the event's previous values for an item that is not loaded. A rating change
 * gives the event's rating and the one before, in stars or null for none, and a play the item's play count after it.
 */
export interface LibraryTileChange {
  kind: LibraryQueryTileEvent;
  loaded: boolean;
  before?: LibraryTileFlags | null;
  after?: LibraryTileFlags | null;
  addedTagIds?: readonly string[] | null;
  removedTagIds?: readonly string[] | null;
  rating?: number | null;
  previousRating?: number | null;
  /** A play's count after it, which every playback change carries. */
  playCount?: number;
  /**
   * Whether a metadata change may have changed the title and the release date: for a loaded tile, whether they differ
   * from its own, and for an item that isn't loaded, whose values before the event doesn't carry, true.
   */
  titleChanged?: boolean;
  releaseDateChanged?: boolean;
}

export type LibraryTileEffectFilter = Pick<
  FilterState,
  "favoritesMode" | "blacklistedMode" | "onlyNeverPlayed" | "onlyUnrated" | "minRating" | "includedTagIds" | "excludedTagIds" | "releasedRange"
>;

/** The sort and the search a tile change's effect depends on. */
export type LibraryTileEffectControls = Pick<LibraryBrowseControls, "sortMode" | "searchQuery">;

export type LibraryQueryFn = (request: LibraryQueryRequest, signal: AbortSignal) => Promise<LibraryQueryPage>;

export interface LibraryQuerySession {
  snapshot(): LibraryQuerySessionSnapshot;
  /** The filter and the search of the query the window shows, or of the one it is loading. */
  matchQuery(): LibraryMatchQuery;
  /** Whether a query with `filter` and `controls` would match by another filter or search than `matchQuery`'s. */
  changesMatch(filter: FilterState, controls: LibraryBrowseControls): boolean;
  setListener(listener: (event: LibraryQuerySessionEvent) => void): void;
  ensureLoaded(filter: FilterState, controls: LibraryBrowseControls): Promise<void>;
  resetQuery(filter: FilterState, controls: LibraryBrowseControls): Promise<void>;
  setOverlayVisible(visible: boolean): void;
  noteScroll(scrollTop: number): void;
  considerFill(extentHeight: number, viewportBottom: number, lastPageHeight: number): Promise<void>;
  /**
   * Applies one event's favorite and blacklist changes, one item's or a batch's: the window reloads once when any of
   * them calls for it, and otherwise each loaded tile is patched.
   */
  applyFavorites(changes: readonly ItemStateChange[]): Promise<void>;
  applyPlayback(payload: PlaybackRecordedPayload): Promise<void>;
  /**
   * Puts each video's place, or none, on its loaded tile, one event's, a settling save's or a clear's. No filter or sort
   * reads it, so only an open query, which may answer with the places from before, is replayed.
   */
  applyResumePositions(changes: readonly ResumePositionChangedPayload[]): Promise<void>;
  applyTags(payload: ItemTagsChange): Promise<void>;
  /** Applies one event's rating changes, one item's or a batch's, as `applyFavorites` does. */
  applyRatings(changes: readonly ItemRatingChange[]): Promise<void>;
  /** Applies one event's metadata changes, one item's or a batch's, as `applyFavorites` does. */
  applyMetadata(changes: readonly ItemMetadataChange[]): Promise<void>;
  writeTags(updates: readonly { itemId: string; tagIds: readonly string[] }[]): void;
  /** Moves each merged tag's id to the tag it merged into on the loaded tiles, as a catalog change says. */
  applyTagMerges(merges: ReadonlyMap<string, string>): void;
  /** Revises the filter of the query the window shows as a catalog change says, and answers whether it changed. */
  reviseStoredFilter(change: TagCatalogChange): boolean;
  reloadLoaded(): Promise<void>;
  resync(): Promise<void>;
}

export function isEmptyLibraryResult(totalCount: number, searchBaselineCount: number, searchQuery: string): boolean {
  return totalCount === 0 && searchBaselineCount === 0 && !String(searchQuery || "").trim();
}

/**
 * Fill once less than one page of loaded tiles is left below the screen, so fast scrolling does not reach the
 * end of them, and never later than the rendered overscan.
 */
export function libraryQueryShouldFill(
  loadedCount: number,
  totalCount: number,
  loadedExtentHeight: number,
  viewportBottom: number,
  lastPageHeight: number
): boolean {
  if (loadedCount <= 0 || totalCount <= 0 || loadedCount >= totalCount) {
    return false;
  }
  return loadedExtentHeight - viewportBottom < Math.max(lastPageHeight, DEFAULT_GRID_OVERSCAN_PX);
}

export function libraryQueryNextWindow(loadedCount: number): { offset: number; limit: number } {
  return { offset: Math.max(0, loadedCount), limit: LIBRARY_QUERY_WINDOW_SIZE };
}

export function libraryQueryReloadWindows(loadedCount: number): Array<{ offset: number; limit: number }> {
  if (loadedCount <= 0) {
    return [{ offset: 0, limit: LIBRARY_QUERY_WINDOW_SIZE }];
  }
  const windows: Array<{ offset: number; limit: number }> = [];
  let offset = 0;
  while (offset < loadedCount) {
    const limit = Math.min(LIBRARY_QUERY_RELOAD_LIMIT, loadedCount - offset);
    windows.push({ offset, limit });
    offset += limit;
  }
  return windows;
}

/**
 * Reload the loaded window only when the change can alter what it shows, its order, or how many items match. A loaded
 * tile reloads when a changed field is in the filter or sort and can take it out or move it. An item that is not
 * loaded reloads when the change could bring it into the results or take it out of them, so the count follows. Locked
 * to src/test/fixtures/library-tile-effect.json.
 */
export function libraryQueryTileEffect(
  change: LibraryTileChange,
  filter: LibraryTileEffectFilter,
  controls: LibraryTileEffectControls
): LibraryQueryTileEffect {
  const { sortMode } = controls;
  let reload = false;
  switch (change.kind) {
    case "favorite":
      reload = flagChangeReloads(change, filter);
      break;
    case "playback":
      // A first play takes an item out of Only never played. A loaded tile was never played, and an item that is not
      // loaded was when the play brought its count to 1.
      reload =
        sortMode === "LastPlayed" || sortMode === "PlayCount" || (filter.onlyNeverPlayed && (change.loaded || change.playCount === 1));
      break;
    case "tags":
      reload = tagChangeReloads(change, filter);
      break;
    case "rating":
      reload = sortMode === "Rating" || ratingChangeReloads(change, filter);
      break;
    case "metadata":
      reload = metadataChangeReloads(change, filter, controls);
      break;
  }
  return reload ? "reload" : "patch";
}

/**
 * A tag save made here can add or remove, on items not loaded, a tag the filter holds, or a tag's merge or delete can
 * change it, so it reloads under any tag filter.
 */
export function libraryQueryTagSaveEffect(filter: LibraryTileEffectFilter): LibraryQueryTileEffect {
  return filter.includedTagIds.length > 0 || filter.excludedTagIds.length > 0 ? "reload" : "patch";
}

/** Off allows any value, only requires the flag, and excluded requires it clear. */
function modeAllows(mode: FlagFilterMode, flag: boolean): boolean {
  return mode === "off" || (mode === "only" ? flag : !flag);
}

/**
 * Reloads when the item matched the flag filters before the change and doesn't after it, or the reverse. Without the
 * values before it, the item may have entered or left, so it reloads.
 */
function flagChangeReloads(change: LibraryTileChange, filter: LibraryTileEffectFilter): boolean {
  const { favoritesMode, blacklistedMode } = filter;
  if (favoritesMode === "off" && blacklistedMode === "off") {
    return false;
  }
  const { before, after } = change;
  if (!before || !after) {
    return true;
  }
  const matches = (flags: LibraryTileFlags) =>
    modeAllows(favoritesMode, flags.isFavorite) && modeAllows(blacklistedMode, flags.isBlacklisted);
  return matches(before) !== matches(after);
}

/**
 * Removing an included tag or adding an excluded one can take a loaded tile out, and adding an included tag keeps it
 * in. An item that is not loaded can enter or leave with any change to a filtered tag.
 */
function tagChangeReloads(change: LibraryTileChange, filter: LibraryTileEffectFilter): boolean {
  const included = new Set(filter.includedTagIds);
  const excluded = new Set(filter.excludedTagIds);
  if (included.size === 0 && excluded.size === 0) {
    return false;
  }
  const hits = (ids: readonly string[] | null | undefined, set: Set<string>) => (ids ?? []).some((id) => set.has(id));
  if (change.loaded) {
    return hits(change.removedTagIds, included) || hits(change.addedTagIds, excluded);
  }
  const filtered = new Set([...included, ...excluded]);
  return hits(change.addedTagIds, filtered) || hits(change.removedTagIds, filtered);
}

/**
 * Only unrated and a minimum rating reload when the item matched before the change and doesn't after it, or the
 * reverse: a loaded tile matched, and an item that is not loaded matched when its previous rating did.
 */
function ratingChangeReloads(change: LibraryTileChange, filter: LibraryTileEffectFilter): boolean {
  const { onlyUnrated, minRating } = filter;
  if (!onlyUnrated && minRating === null) {
    return false;
  }
  const matches = (rating: number | null) => (!onlyUnrated || rating === null) && (minRating === null || (rating ?? 0) >= minRating);
  const matchedBefore = change.loaded || matches(change.previousRating ?? null);
  return matchedBefore !== matches(change.rating ?? null);
}

/**
 * A title can move an item under every sort, since the others break their ties by the title or else the file's name,
 * and can bring it into a search's results or take it out, since search matches titles. A release date moves an item
 * under the release date sort and can bring it into a released range or take it out.
 */
function metadataChangeReloads(change: LibraryTileChange, filter: LibraryTileEffectFilter, controls: LibraryTileEffectControls): boolean {
  const releaseDateCounts = controls.sortMode === "ReleaseDate" || filter.releasedRange !== null;
  return change.titleChanged === true || (releaseDateCounts && change.releaseDateChanged === true);
}

/** An in-flight reset stays a reset. Any other open query, or a reload effect, reads the loaded window again. */
export function libraryQueryReplayKind(
  inFlight: LibraryQueryKind | null,
  effect: LibraryQueryTileEffect
): LibraryQueryKind | null {
  if (inFlight === "reset") {
    return "reset";
  }
  if (inFlight != null || effect === "reload") {
    return "reload";
  }
  return null;
}

/** An item's tag ids with `added` after them and `removed` left out, each id once, in the order it first comes. */
export function mergeLibraryItemTags(tagIds: readonly string[], added: readonly string[], removed: readonly string[]): string[] {
  const left = new Set(removed);
  return [...new Set([...tagIds, ...added.map((id) => id.trim()).filter(Boolean)])].filter((id) => !left.has(id));
}

/** The HTTP status a failed query's error carries, as `api.getJson`'s errors do, or null. */
function errorHttpStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * The Library tab's query and the window of items it has loaded. `profileId` reads the device's active profile, which
 * each query keeps to, as it stood when the query was set.
 */
export function createLibraryQuerySession(query: LibraryQueryFn, profileId: () => string | null = () => null): LibraryQuerySession {
  let items: LibraryProjectionItem[] = [];
  let totalCount = 0;
  let searchBaselineCount = 0;
  let hasResult = false;
  let failureText: string | null = null;
  let errorStatus: number | null = null;
  let overlayVisible = false;
  let scrollTop = 0;
  let generation = 0;
  let inFlight: LibraryQueryKind | null = null;
  let appendFailed = false;
  let exhausted = false;
  let filterState: FilterState = createDefaultFilterState();
  let controls: LibraryBrowseControls = createDefaultBrowseControls();
  let profile: string | null = null;
  let abort: AbortController | null = null;
  let listener: (event: LibraryQuerySessionEvent) => void = () => {};

  function snapshot(): LibraryQuerySessionSnapshot {
    const phase = derivePhase();
    return {
      items,
      totalCount,
      searchBaselineCount,
      hasResult,
      phase,
      failureText,
      errorStatus,
      summary: phase === "ready" ? formatBrowseResultSummary(totalCount, searchBaselineCount) : null,
      searchQuery: controls.searchQuery,
      overlayVisible,
      scrollTop,
      inFlight: inFlight != null
    };
  }

  function derivePhase(): LibraryWindowPhase {
    if (!hasResult) {
      if (inFlight) {
        return "loading";
      }
      if (failureText) {
        return "error";
      }
      return "idle";
    }
    if (isEmptyLibraryResult(totalCount, searchBaselineCount, controls.searchQuery)) {
      return "empty";
    }
    return "ready";
  }

  function notify(event: LibraryQuerySessionEvent): void {
    listener(event);
  }

  /** One event's changes reload the window, once, when any of them would alone. */
  function batchEffect(changes: readonly LibraryTileChange[]): LibraryQueryTileEffect {
    return changes.some((change) => libraryQueryTileEffect(change, filterState, controls) === "reload")
      ? "reload"
      : "patch";
  }

  function storeQuery(filter: FilterState, nextControls: LibraryBrowseControls): void {
    filterState = cloneFilterState(filter);
    profile = profileId();
    controls = {
      sortMode: nextControls.sortMode,
      sortDescending: nextControls.sortDescending,
      searchQuery: nextControls.searchQuery
    };
  }

  function matchQueryFor(filter: FilterState, searchQuery: string, profileIdNow: string | null): LibraryMatchQuery {
    const match: LibraryMatchQuery = { filterState: serializeFilterStateForApi(filter), search: searchQuery };
    if (profileIdNow !== null) {
      match.profileId = profileIdNow;
    }
    return match;
  }

  function matchQuery(): LibraryMatchQuery {
    return matchQueryFor(filterState, controls.searchQuery, profile);
  }

  function requestFor(offset: number, limit: number): LibraryQueryRequest {
    return {
      ...matchQuery(),
      sortMode: controls.sortMode,
      sortDescending: controls.sortDescending,
      offset,
      limit
    };
  }

  async function run(kind: LibraryQueryKind): Promise<void> {
    const gen = ++generation;
    inFlight = kind;
    if (abort) {
      abort.abort();
    }
    const controller = new AbortController();
    abort = controller;
    const windows = kind === "reload" ? libraryQueryReloadWindows(items.length) : kind === "append"
      ? [libraryQueryNextWindow(items.length)]
      : [{ offset: 0, limit: LIBRARY_QUERY_WINDOW_SIZE }];
    if (!hasResult) {
      notify({ scroll: "keep", statusMessage: null });
    }

    try {
      const collected: LibraryProjectionItem[] = [];
      let pageTotal = 0;
      let pageBaseline = 0;
      let lastLimit = LIBRARY_QUERY_WINDOW_SIZE;
      let lastReturned = 0;
      for (const window of windows) {
        const page = await query(requestFor(window.offset, window.limit), controller.signal);
        if (gen !== generation || controller.signal.aborted) {
          return;
        }
        collected.push(...page.items);
        pageTotal = page.totalCount;
        pageBaseline = page.searchBaselineCount;
        lastLimit = window.limit;
        lastReturned = page.items.length;
        if (collected.length >= pageTotal || page.items.length < window.limit) {
          break;
        }
      }
      if (gen !== generation || controller.signal.aborted) {
        return;
      }
      if (kind === "append") {
        items = items.concat(collected);
      } else {
        items = collected;
      }
      totalCount = pageTotal;
      searchBaselineCount = pageBaseline;
      hasResult = true;
      failureText = null;
      errorStatus = null;
      appendFailed = false;
      exhausted = items.length >= pageTotal || lastReturned < lastLimit;
      const scroll = kind === "reset" ? "top" : "keep";
      if (scroll === "top") {
        scrollTop = 0;
      }
      if (gen === generation) {
        inFlight = null;
        notify({ scroll, statusMessage: null, reloaded: kind !== "append" });
      }
    } catch (error) {
      if (gen !== generation || controller.signal.aborted) {
        return;
      }
      if (kind === "reset" || !hasResult) {
        const failure = requestFailure("Library load failed", error);
        items = [];
        totalCount = 0;
        searchBaselineCount = 0;
        hasResult = false;
        failureText = failure.text;
        errorStatus = errorHttpStatus(error);
        exhausted = false;
        if (gen === generation) {
          inFlight = null;
          notify({ scroll: "keep", statusMessage: failure.logText, failure: "load", failureStatus: errorStatus });
        }
        return;
      }
      if (kind === "append") {
        appendFailed = true;
      }
      if (gen === generation) {
        inFlight = null;
        const failure = requestFailure("Library browse failed", error);
        notify({
          scroll: "keep",
          statusMessage: `${failure.text} Showing the tiles already loaded.`,
          logText: `${failure.logText} Showing the tiles already loaded.`,
          failure: "browse",
          failureStatus: errorHttpStatus(error)
        });
      }
    }
  }

  return {
    snapshot,
    matchQuery,
    // The requests compare as they would be sent. A switch of profile ends a selection itself, since the first profile
    // list gives a device the default profile's id after its first query, which isn't another profile.
    changesMatch(filter, nextControls) {
      return JSON.stringify(matchQueryFor(filter, nextControls.searchQuery, profile)) !== JSON.stringify(matchQuery());
    },
    setListener(next) {
      listener = next;
    },
    async ensureLoaded(filter, nextControls) {
      if (hasResult || inFlight) {
        return;
      }
      storeQuery(filter, nextControls);
      await run("reset");
    },
    async resetQuery(filter, nextControls) {
      storeQuery(filter, nextControls);
      appendFailed = false;
      await run("reset");
    },
    setOverlayVisible(visible) {
      overlayVisible = visible;
    },
    noteScroll(next) {
      const clamped = Math.max(0, next);
      if (appendFailed && Math.abs(clamped - scrollTop) > 0.5) {
        appendFailed = false;
      }
      scrollTop = clamped;
    },
    async considerFill(extentHeight, viewportBottom, lastPageHeight) {
      if (!overlayVisible || !hasResult || inFlight || appendFailed || exhausted) {
        return;
      }
      if (!libraryQueryShouldFill(items.length, totalCount, extentHeight, viewportBottom, lastPageHeight)) {
        return;
      }
      await run("append");
    },
    async applyFavorites(changes) {
      if (changes.length === 0 || (!hasResult && !inFlight)) {
        return;
      }
      const index = indexProjectionItems(items);
      const effect = batchEffect(
        changes.map((payload): LibraryTileChange => {
          const loaded = findProjectionItem(index, payload.itemId);
          return {
            kind: "favorite",
            loaded: loaded != null,
            before: loaded
              ? { isFavorite: loaded.isFavorite, isBlacklisted: loaded.isBlacklisted }
              : { isFavorite: payload.previousIsFavorite, isBlacklisted: payload.previousIsBlacklisted },
            after: { isFavorite: payload.isFavorite, isBlacklisted: payload.isBlacklisted }
          };
        })
      );
      const replay = libraryQueryReplayKind(inFlight, effect);
      if (replay) {
        await run(replay);
        return;
      }
      let changed = false;
      for (const payload of changes) {
        changed = applyItemStateChanged(index, payload) || changed;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async applyPlayback(payload) {
      if (!hasResult && !inFlight) {
        return;
      }
      const index = indexProjectionItems(items);
      const change: LibraryTileChange = {
        kind: "playback",
        loaded: findProjectionItem(index, payload.itemId) != null,
        playCount: payload.playCount
      };
      const replay = libraryQueryReplayKind(inFlight, libraryQueryTileEffect(change, filterState, controls));
      if (replay) {
        await run(replay);
        return;
      }
      if (applyPlaybackRecorded(index, payload)) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async applyResumePositions(changes) {
      if (!hasResult && !inFlight) {
        return;
      }
      const replay = libraryQueryReplayKind(inFlight, "patch");
      if (replay) {
        await run(replay);
        return;
      }
      const index = indexProjectionItems(items);
      let changed = false;
      for (const change of changes) {
        changed = applyResumePositionChanged(index, change) || changed;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    reviseStoredFilter(change) {
      const revised = reviseFilter(filterState, change);
      if (revised === filterState) {
        return false;
      }
      filterState = revised;
      return true;
    },
    applyTagMerges(merges) {
      if (merges.size === 0) {
        return;
      }
      let changed = false;
      for (const item of items) {
        const tagIds = mergeTagIds(item.tagIds, merges);
        if (tagIds !== item.tagIds) {
          item.tagIds = [...tagIds];
          changed = true;
        }
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    writeTags(updates) {
      const index = indexProjectionItems(items);
      let changed = false;
      for (const update of updates) {
        const item = findProjectionItem(index, update.itemId);
        if (!item) {
          continue;
        }
        item.tagIds = update.tagIds.slice();
        changed = true;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async reloadLoaded() {
      if (!hasResult && !inFlight) {
        return;
      }
      await run(inFlight === "reset" ? "reset" : "reload");
    },
    async applyTags(payload) {
      const ids = payload.resolvedItemIds;
      if (ids.length === 0 || (!hasResult && !inFlight)) {
        return;
      }
      const added = payload.addedTagIds;
      const removed = payload.removedTagIds;
      const index = indexProjectionItems(items);
      const effect = batchEffect(
        ids.map((id): LibraryTileChange => ({
          kind: "tags",
          loaded: findProjectionItem(index, id) != null,
          addedTagIds: added,
          removedTagIds: removed
        }))
      );
      const replay = libraryQueryReplayKind(inFlight, effect);
      if (replay) {
        await run(replay);
        return;
      }
      let changed = false;
      for (const id of ids) {
        const item = findProjectionItem(index, id);
        if (!item) {
          continue;
        }
        item.tagIds = mergeLibraryItemTags(item.tagIds, added, removed);
        changed = true;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async applyRatings(changes) {
      if (changes.length === 0 || (!hasResult && !inFlight)) {
        return;
      }
      const index = indexProjectionItems(items);
      const effect = batchEffect(
        changes.map((payload): LibraryTileChange => ({
          kind: "rating",
          loaded: findProjectionItem(index, payload.itemId) != null,
          rating: payload.rating,
          previousRating: payload.previousRating
        }))
      );
      const replay = libraryQueryReplayKind(inFlight, effect);
      if (replay) {
        await run(replay);
        return;
      }
      let changed = false;
      for (const payload of changes) {
        changed = applyItemRatingChanged(index, payload) || changed;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async applyMetadata(changes) {
      if (changes.length === 0 || (!hasResult && !inFlight)) {
        return;
      }
      const index = indexProjectionItems(items);
      const effect = batchEffect(
        changes.map((payload): LibraryTileChange => {
          const loaded = findProjectionItem(index, payload.itemId);
          return {
            kind: "metadata",
            loaded: loaded != null,
            titleChanged: !loaded || loaded.metadata.title !== payload.metadata.title,
            releaseDateChanged: !loaded || loaded.metadata.releaseDate !== payload.metadata.releaseDate
          };
        })
      );
      const replay = libraryQueryReplayKind(inFlight, effect);
      if (replay) {
        await run(replay);
        return;
      }
      let changed = false;
      for (const payload of changes) {
        changed = applyItemMetadataChanged(index, payload) || changed;
      }
      if (changed) {
        notify({ scroll: "keep", statusMessage: null });
      }
    },
    async resync() {
      if (!hasResult && !inFlight) {
        await run("reset");
        return;
      }
      if (inFlight === "reset") {
        await run("reset");
        return;
      }
      await run("reload");
    }
  };
}

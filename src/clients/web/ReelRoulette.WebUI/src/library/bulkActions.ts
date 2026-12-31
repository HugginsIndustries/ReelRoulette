import { signal, type ReadonlySignal } from "@preact/signals";
import type { ControlAccess } from "../api/controlAccess";
import type { JsonRoute, RouteOptionsArg, RouteResponse } from "../api/routes";
import { readWithNotice } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { mutateItemState } from "../logging/itemStateLog";
import { ITEMS_POPUP_KEY, type Notifications } from "../notifications/notifications";
import type { Player } from "../playback/player";
import { queueActionItems } from "../queue/queueActions";
import type { QueueAdds } from "../queue/queueAdds";
import { ratingText } from "../rating/rating";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { queuedFromLibrary, type QueuePlace } from "../state/playQueue";
import { countText } from "../text/countText";
import type { components } from "../types/openapi.generated";
import type { MenuGroups, MenuItem } from "../ui/menuModel";
import type { FileLocation } from "./fileLocation";
import { shownName } from "./itemMetadata";
import { readLibraryItems, type LibraryItemsSort } from "./libraryItemRead";
import type { LibraryProjectionItem } from "./libraryProjectionModel";
import type { LibrarySelection } from "./librarySelection";
import { FETCH_FROM_TMDB, fetchingFromTmdbText, tmdbFetchMessage } from "./tmdbFetch";

type BulkFlag = components["schemas"]["BulkItemStateRequest"]["flag"];

/** Rate's tooltip while no rating is chosen. */
export const CHOOSE_RATING_REASON = "Choose a rating first";

/**
 * A clear action of the library's menus, which the player's menu shares: what it clears, which names it in its label,
 * question, popup, and failure, its icon, its tooltip while none of the items has anything for it to clear, how many of
 * them `count` says have something, and its route.
 */
export interface ClearAction {
  label: string;
  what: string;
  icon: string;
  nothingReason: string;
  count: (summary: BulkSummary) => number;
  route: "/api/playback/clear-stats" | "/api/resume/clear";
}

/** Clear playback stats…: the items' play counts and last played times. */
export const CLEAR_PLAYBACK_STATS: ClearAction = {
  label: "Clear playback stats…",
  what: "playback stats",
  icon: "delete_history",
  nothingReason: "No playback stats to clear",
  count: (summary) => summary.playedCount,
  route: "/api/playback/clear-stats"
};

/** Clear resume points…: where the items were left, apart from their playback stats. */
export const CLEAR_RESUME_POINTS: ClearAction = {
  label: "Clear resume points…",
  what: "resume points",
  icon: "replay",
  nothingReason: "No resume points to clear",
  count: (summary) => summary.resumeCount,
  route: "/api/resume/clear"
};

/** A clear action's question before it clears `count` items. */
export function clearQuestion(action: ClearAction, count: number): string {
  return `Clear ${action.what} for ${countText(count, "item")}?`;
}

/** A clear action's popup once the server says it cleared `count` items. */
export function clearedText(action: ClearAction, count: number): string {
  return `Cleared ${action.what} for ${countText(count, "item")}.`;
}

/** What a queue action's failed read says, before the server's reason. */
export const QUEUE_FAILED = "Adding to the queue failed";

/** Show info, as the library's menus and the menus on the playing item show it. */
export const SHOW_INFO = { label: "Show info", icon: "info" };

/** Edit metadata…, as the library's menus and the player's menu show it. */
export const EDIT_METADATA = { label: "Edit metadata…", icon: "edit_note" };

/** What a menu's actions act on: every selected item, read when an action is picked, or one item alone. */
export type BulkTarget = { kind: "selection" } | { kind: "item"; itemId: string };

/** What Show info shows and Edit metadata… edits: every selected item, or one item as the menu read it. */
export type InfoTarget = { kind: "selection" } | { kind: "item"; item: LibraryProjectionItem };

/**
 * What the items a menu acts on are, as its items need: how many are in the library, and how many of them are
 * favorites, are blacklisted, have playback stats to clear, have a resume point to clear, or are in enabled sources of
 * movies.
 */
export interface BulkSummary {
  count: number;
  favoriteCount: number;
  blacklistedCount: number;
  playedCount: number;
  resumeCount: number;
  /** Null while the sources of movies aren't known, as when the source list couldn't load. */
  inMovieSourceCount: number | null;
}

/** A favorite or blacklist action of the library's menus. */
export interface BulkFlagAction {
  /** The menu's label, which its failure names. */
  label: string;
  icon: string;
  flag: BulkFlag;
  value: boolean;
  /** Whether it would change any of the items `summary` describes, which a menu shows it only while it would. */
  applies: (summary: BulkSummary) => boolean;
  /** Its popup, for the items the server counted. */
  done: (items: string) => string;
}

export const BULK_FLAG_ACTIONS: readonly BulkFlagAction[] = [
  {
    label: "Add to favorites",
    icon: "heart_plus",
    flag: "favorite",
    value: true,
    applies: (summary) => summary.favoriteCount < summary.count,
    done: (items) => `Added ${items} to favorites.`
  },
  {
    label: "Remove from favorites",
    icon: "heart_minus",
    flag: "favorite",
    value: false,
    applies: (summary) => summary.favoriteCount > 0,
    done: (items) => `Removed ${items} from favorites.`
  },
  {
    label: "Add to blacklist",
    icon: "thumb_down",
    flag: "blacklist",
    value: true,
    applies: (summary) => summary.blacklistedCount < summary.count,
    done: (items) => `Blacklisted ${items}.`
  },
  {
    label: "Remove from blacklist",
    icon: "thumb_up",
    flag: "blacklist",
    value: false,
    applies: (summary) => summary.blacklistedCount > 0,
    done: (items) => `Removed ${items} from the blacklist.`
  }
];

/**
 * What a menu knows of the items it acts on, read as it opens: their summary, or null when its read failed, and the one
 * item it acts on alone, or null when it acts on several or its read failed.
 */
export interface MenuFacts {
  summary: BulkSummary | null;
  item: LibraryProjectionItem | null;
}

/**
 * The summary of the items `ids` name from the loaded tiles, with `movieSources`, the ids, lower-cased, of the enabled
 * sources of movies, or null when one of them isn't loaded, so only the server can say. Without `movieSources`, its
 * count of items in them is unknown, and the rest stands.
 */
export function summarizeLoaded(
  ids: readonly string[],
  loaded: readonly LibraryProjectionItem[],
  movieSources: ReadonlySet<string> | null
): BulkSummary | null {
  const byId = new Map(loaded.map((item) => [item.id, item]));
  let inMovieSourceCount = 0;
  const summary: BulkSummary = { count: 0, favoriteCount: 0, blacklistedCount: 0, playedCount: 0, resumeCount: 0, inMovieSourceCount: null };
  for (const id of new Set(ids)) {
    const item = byId.get(id);
    if (!item) {
      return null;
    }
    summary.count++;
    summary.favoriteCount += item.isFavorite ? 1 : 0;
    summary.blacklistedCount += item.isBlacklisted ? 1 : 0;
    summary.playedCount += item.playCount > 0 || item.lastPlayedUtcMs !== null ? 1 : 0;
    summary.resumeCount += item.resumePosition ? 1 : 0;
    inMovieSourceCount += movieSources?.has(item.sourceId.toLowerCase()) ? 1 : 0;
  }
  return movieSources ? { ...summary, inMovieSourceCount } : summary;
}

/**
 * Whether Fetch from TMDB applies to the items `summary` describes: while one is in a source of movies, or that can't be
 * told.
 */
function fetchFromTmdbApplies(summary: BulkSummary | null): boolean {
  return summary?.inMovieSourceCount == null || summary.inMovieSourceCount > 0;
}

/** The Rate dialog while it shows: how many items it rates, and the rating chosen, or null while none is. */
export interface RateDialogView {
  count: number;
  rating: number | null;
}

/** The delete action's confirmation and its button, for `count` files. */
export function deleteFilesConfirmation(count: number): { message: string; confirmLabel: string } {
  const one = count === 1;
  return {
    message: `Permanently delete ${countText(count, "file")} from disk and remove ${one ? "it" : "them"} from the library? This can't be undone.`,
    confirmLabel: one ? "Delete 1 File" : `Delete ${count.toLocaleString()} Files`
  };
}

/** The notice for files the delete action couldn't delete, whose items stay. */
export function filesKeptText(count: number): string {
  return count === 1
    ? "1 file couldn't be deleted, so its item stays in the library."
    : `${countText(count, "file")} couldn't be deleted, so their items stay in the library.`;
}

/**
 * The library menus' actions, the Selection actions menu's and a tile's, each on what it acts on, every selected item,
 * loaded or not, or one item, in one request. Each says what it did in a Your actions popup, with the count the server
 * answered, and the tiles and the playing item follow this device's own event. A failure shows in the notice.
 */
export interface BulkActions {
  /** The Rate dialog, or null while it doesn't show. */
  readonly rateDialog: ReadonlySignal<RateDialogView | null>;
  /** The ids `target` names: the selected items' now, or its one item's. */
  targetIds(target: BulkTarget): string[];
  /**
   * A menu's items for `target`, in their groups: Play next and Add to queue; the favorite and blacklist actions that apply to the items the
   * summary describes, or all four while it is null, as when its read failed; Rate…, which starts at the rating of the
   * one item it acts on; Edit tags…; Edit metadata… and Show info, on one item only once its read worked; Fetch from
   * TMDB, while one of the items is in a source of movies, or while that can't be told; Clear playback stats… and Clear
   * resume points…, each disabled with its reason while none has anything for it to clear; Copy title, Copy name, Copy path, and Show in File Manager,
   * only on one item; and Delete files…, which names one file for one item.
   */
  menuGroups(target: BulkTarget, facts: MenuFacts): MenuGroups;
  /** Fetch from TMDB, which the player's menu shares, on `target`, offered while `summary` says it applies. */
  fetchFromTmdbItems(target: BulkTarget, summary: BulkSummary | null): MenuItem[];
  /** Edit tags…, which the player's menu shares, on `target`. */
  editTagsItem(target: BulkTarget): MenuItem;
  /**
   * A clear action on `target`, as Clear playback stats…, which the player's menu shares, and Clear resume points… are:
   * disabled with its reason while none of the items `summary` describes has anything for it to clear, and enabled while
   * it is null, as when its read failed.
   */
  clearItem(action: ClearAction, target: BulkTarget, summary: BulkSummary | null): MenuItem;
  /** Delete files…, which the player's menu shares, on `target`, reading Delete file… for one item. */
  deleteFilesItem(target: BulkTarget): MenuItem;
  setFlag(action: BulkFlagAction, target: BulkTarget): Promise<void>;
  /**
   * Play next, Add to queue, and a tile's drop in the queue: puts `item`, the one item a menu read or a tile loaded, or
   * else the items `target` names, read in the Library's sort, in the queue at `place`, playing nothing, as
   * `QueueAdds.addFiles` does, asking first about files already in the queue, and pops up how many it queued in `done`'s
   * words, unless null, as for a drop in the queue's grid, whose tiles show where they landed. A read that fails shows in the notice.
   */
  queue(place: QueuePlace, target: BulkTarget, item: LibraryProjectionItem | null, done: ((files: string) => string) | null): Promise<void>;
  /**
   * Fetch from TMDB: pops up that it's fetching the `movieCount` movies, or the items when that isn't known, fetches the
   * movies among the items, whatever their fetch state, and pops up how many it fetched, or shows what failed or stopped
   * it in the notice.
   */
  fetchFromTmdb(target: BulkTarget, movieCount: number | null): Promise<void>;
  /** Rate…: opens the Rate dialog at `rating`, the item's own when it rates one, or with none chosen. */
  openRate(target: BulkTarget, rating: number | null): void;
  /** The dialog's stars choose a rating, which sets nothing yet. */
  chooseRating(rating: number | null): void;
  /** Rate: sets the chosen rating on every item the dialog opened for. */
  rate(): Promise<void>;
  /** Clear rating: clears the rating of every item the dialog opened for. */
  clearRating(): Promise<void>;
  cancelRate(): void;
  /** A clear action: asks first, then clears what it clears of every item, and pops up how many the server counted. */
  clear(action: ClearAction, target: BulkTarget): Promise<void>;
  /**
   * Delete files…: asks for the control token when the server wants it, then to confirm, then ends selection when it
   * acts on the selection, and deletes the files and removes their items. When the playing item is one of them, the
   * player moves on, as Next does.
   */
  deleteFiles(target: BulkTarget): Promise<void>;
}

export interface BulkActionsOptions {
  store: Pick<AppStore, "identity" | "current" | "queueRoom">;
  api: Pick<AppApi, "postJson" | "log">;
  dialogs: Pick<Dialogs, "notice" | "confirm">;
  notifications: Pick<Notifications, "notify">;
  controlAccess: Pick<ControlAccess, "ensure">;
  /** Puts the items read in the queue, asking first about files already in it, and checking its room again. */
  queueAdds: Pick<QueueAdds, "addFiles">;
  selection: LibrarySelection;
  /** Copy path and Show in File Manager, for a menu on one item. */
  fileLocation: Pick<FileLocation, "menuItems">;
  /** The Library's sort, which a selection joins the queue in. */
  sort(): LibraryItemsSort;
  /** Next, which a delete that removes the playing item moves on with. */
  player: Pick<Player, "next">;
  /** Edit tags…: points the Tags tab at the items and shows it. */
  editTags(target: BulkTarget): Promise<void>;
  /** Edit metadata…: shows the Info tab with the items as its selected file, ready to edit. */
  editMetadata(target: InfoTarget): Promise<void>;
  /** Show info: shows the Info tab with the items as its selected file. */
  showInfo(target: InfoTarget): Promise<void>;
}

export function createBulkActions(options: BulkActionsOptions): BulkActions {
  const { store, api, dialogs, notifications, controlAccess, queueAdds, selection, fileLocation, player } = options;
  const rateDialog = signal<RateDialogView | null>(null);
  /** The items the Rate dialog rates, as its menu named them when it opened. */
  let rateIds: string[] = [];

  function popup(text: string): void {
    notifications.notify({ kind: "actions", text, key: ITEMS_POPUP_KEY });
  }

  function post<R extends JsonRoute<"post">>(
    failed: string,
    route: R,
    body: unknown,
    ...options: RouteOptionsArg<R, "post">
  ): Promise<RouteResponse<R, "post"> | null> {
    return readWithNotice(dialogs, failed, () => api.postJson(route, body, ...options));
  }

  function targetIds(target: BulkTarget): string[] {
    return target.kind === "selection" ? selection.ids() : [target.itemId];
  }

  async function sendRating(rating: number | null): Promise<void> {
    rateDialog.value = null;
    const answer = await post("Rating update failed", "/api/bulk/rating", {
      itemIds: rateIds,
      rating,
      clientId: store.identity.clientId
    });
    if (answer) {
      const items = countText(answer.count, "item");
      popup(rating === null ? `Cleared the rating on ${items}.` : `Rated ${items} ${ratingText(rating)}.`);
    }
  }

  const actions: BulkActions = {
    rateDialog,
    targetIds,

    menuGroups(target, { summary, item }) {
      const file = item?.fullPath
        ? fileLocation.menuItems({
            itemId: item.id,
            path: item.fullPath,
            name: item.fileName,
            shownName: shownName(item.metadata.title, item.fileName)
          })
        : [];
      const info: InfoTarget | null = target.kind === "selection" ? { kind: "selection" } : item ? { kind: "item", item } : null;
      return [
        // Counted from the ids alone, so a selection too big for the queue reads nothing.
        queueActionItems(targetIds(target).length, store.queueRoom.peek(), (action) => void actions.queue(action.place, target, item, action.done)),
        BULK_FLAG_ACTIONS.filter((action) => !summary || action.applies(summary)).map((action) => ({
          label: action.label,
          icon: action.icon,
          onPick: () => void actions.setFlag(action, target)
        })),
        [
          { label: "Rate…", icon: "star", onPick: () => actions.openRate(target, item?.rating ?? null) },
          actions.editTagsItem(target),
          ...(info
            ? [
                { ...EDIT_METADATA, onPick: () => void options.editMetadata(info) },
                { ...SHOW_INFO, onPick: () => void options.showInfo(info) }
              ]
            : []),
          ...actions.fetchFromTmdbItems(target, summary),
          actions.clearItem(CLEAR_PLAYBACK_STATS, target, summary),
          actions.clearItem(CLEAR_RESUME_POINTS, target, summary)
        ],
        file,
        [actions.deleteFilesItem(target)]
      ];
    },

    editTagsItem: (target) => ({ label: "Edit tags…", icon: "tag", onPick: () => void options.editTags(target) }),

    fetchFromTmdbItems: (target, summary) =>
      fetchFromTmdbApplies(summary)
        ? [{ ...FETCH_FROM_TMDB, onPick: () => void actions.fetchFromTmdb(target, summary?.inMovieSourceCount ?? null) }]
        : [],

    clearItem: (action, target, summary) => ({
      label: action.label,
      icon: action.icon,
      disabledReason: summary && action.count(summary) === 0 ? action.nothingReason : null,
      onPick: () => void actions.clear(action, target)
    }),

    deleteFilesItem: (target) => ({
      label: targetIds(target).length === 1 ? "Delete file…" : "Delete files…",
      icon: "delete_forever",
      danger: true,
      onPick: () => void actions.deleteFiles(target)
    }),


    async setFlag(action, target) {
      const body = { itemIds: targetIds(target), flag: action.flag, value: action.value, clientId: store.identity.clientId };
      const answer = await readWithNotice(dialogs, `${action.label} failed`, () =>
        mutateItemState(
          api.log,
          { change: action.flag, on: action.value },
          (trace) => api.postJson("/api/bulk/item-state", body, { trace }),
          ({ count }) => count
        )
      );
      if (answer) {
        popup(action.done(countText(answer.count, "item")));
      }
    },

    async queue(place, target, item, done) {
      // One item's menu read it whole, from its loaded tile when it had one, so it needs no other read.
      const items =
        item && target.kind === "item"
          ? [item]
          : await readWithNotice(dialogs, QUEUE_FAILED, () =>
              readLibraryItems(api, targetIds(target), target.kind === "selection" ? options.sort() : null)
            );
      // The queue may have filled while the items were read, which joining checks.
      if (items) {
        await queueAdds.addFiles(items.map(queuedFromLibrary), place, done);
      }
    },

    async fetchFromTmdb(target, movieCount) {
      // A fetch of many movies takes a while, so it says at once that it's under way; its outcome's popup replaces this.
      popup(fetchingFromTmdbText(movieCount));
      const answer = await post("Fetch from TMDB failed", "/api/library/tmdb-fetch", {
        itemIds: targetIds(target),
        clientId: store.identity.clientId
      });
      if (!answer) {
        return;
      }
      const message = tmdbFetchMessage(answer);
      if (message.failed) {
        void dialogs.notice(message.text);
      } else {
        popup(message.text);
      }
    },

    openRate(target, rating) {
      rateIds = targetIds(target);
      rateDialog.value = { count: rateIds.length, rating };
    },

    chooseRating(rating) {
      const view = rateDialog.peek();
      if (view) {
        rateDialog.value = { ...view, rating };
      }
    },

    async rate() {
      const rating = rateDialog.peek()?.rating ?? null;
      if (rating !== null) {
        await sendRating(rating);
      }
    },

    clearRating: () => sendRating(null),

    cancelRate() {
      rateDialog.value = null;
    },

    async clear(action, target) {
      const itemIds = targetIds(target);
      if (!(await dialogs.confirm({ message: clearQuestion(action, itemIds.length), confirmLabel: "Clear", danger: true }))) {
        return;
      }
      const answer = await post(`Clear ${action.what} failed`, action.route, { itemIds });
      if (answer) {
        popup(clearedText(action, answer.count));
      }
    },

    async deleteFiles(target) {
      const failed = "Delete files failed";
      const itemIds = targetIds(target);
      if (!(await controlAccess.ensure(failed))) {
        return;
      }
      if (!(await dialogs.confirm({ ...deleteFilesConfirmation(itemIds.length), danger: true }))) {
        return;
      }
      // Selection ends once a delete of the selection is confirmed, so its answer, however late, never ends a later one;
      // a delete of one item alone leaves the selection as it is. The removed items' event updates the grid.
      if (target.kind === "selection") {
        selection.clear();
      }
      const answer = await post(failed, "/api/library/delete-files", { itemIds });
      if (!answer) {
        return;
      }
      if (answer.deletedCount > 0) {
        popup(`Deleted ${countText(answer.deletedCount, "file")}.`);
      }
      if (answer.failedItemIds.length > 0) {
        void dialogs.notice(filesKeptText(answer.failedItemIds.length));
      }
      const playing = store.current.peek()?.itemId;
      if (playing && itemIds.includes(playing) && !answer.failedItemIds.includes(playing)) {
        player.next();
      }
    }
  };
  return actions;
}

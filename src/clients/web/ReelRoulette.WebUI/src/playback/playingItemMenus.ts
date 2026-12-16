import { BULK_FLAG_ACTIONS, CLEAR_PLAYBACK_STATS, EDIT_METADATA, SHOW_INFO, summarizeLoaded, type BulkTarget } from "../library/bulkActions";
import type { FileLocation } from "../library/fileLocation";
import type { Library } from "../library/library";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import type { PanelHost } from "../panel/panelHost";
import type { PlayerRating } from "../rating/playerRating";
import type { AppStore, PlayingItem } from "../state/appStore";
import type { ContextMenu, ContextMenuView, MenuGroups, MenuItem } from "../ui/menuModel";
import type { WindowPoint } from "../ui/placement";
import { playingFileName, playingName } from "./nowPlaying";
import type { Player } from "./player";
import type { PlayerControls } from "./playerControls";

/** Stop, in the playing item's menus and on Current file's card. */
export const STOP = { label: "Stop", icon: "stop" };
/** Why Current file's Stop is disabled. */
export const NOTHING_PLAYING_REASON = "Nothing playing";

/**
 * The menus on the playing item: the player's picture's and its scrub bar's, the header's now-playing name's, and
 * those on the file's name and path in the Info tab's Current file. Each works as the controls it repeats do, and
 * closes when another item plays, as the rating's stars do, so none acts on an item that has gone.
 */
export interface PlayingItemMenus {
  /**
   * The player's picture's menu, at `point`, once the playing item's playback stats are known: Stop, and on a video Loop,
   * which shows a check while the loop is on and turns it on or off, disabled with its reason while it can't; Add to or
   * Remove from favorites and the blacklist, as the player's buttons do; Rate…, which opens the player's stars, Edit tags…, which
   * shows the Tags tab on the item, Edit metadata…, which shows Current file in the Info tab ready to edit, once the
   * item's read worked, Show info, Fetch from TMDB, while the item is in a source of movies or that can't be told, and
   * Clear playback stats…, disabled with its reason while the item has none to clear;
   * Copy title, Copy name, Copy path, and Show in File Manager; and Delete file…, held over the player as
   * `showOverPlayer` holds it. With nothing playing, nothing opens.
   */
  openPlayerMenu(point: WindowPoint): Promise<void>;
  /**
   * Opens a menu over the player at `point`, as its picture's and its scrub bar's are, which closes when another item
   * plays. The controls stay while it is open, and their countdown starts again as it closes, showing them only when
   * the user closed it.
   */
  showOverPlayer(point: WindowPoint, groups: MenuGroups): void;
  /**
   * The header's now-playing name's menu: Stop, then Show info, then Copy title, Copy name, Copy path, and Show in File
   * Manager, or null while nothing plays.
   */
  nameGroups(): MenuGroups | null;
  /**
   * Opens a menu on the playing item, as the Info tab's Current file does its name's and path's, which closes when
   * another item plays.
   */
  show(view: ContextMenuView): void;
}

export interface PlayingItemMenusOptions {
  store: Pick<AppStore, "current" | "playingItemId">;
  player: Pick<Player, "favorite" | "blacklisted" | "toggleFavorite" | "toggleBlacklist" | "loopMarks" | "setLoop" | "loopReason">;
  playerRating: Pick<PlayerRating, "openPopover">;
  playerControls: Pick<PlayerControls, "hold">;
  panel: Pick<PanelHost, "showTab">;
  /**
   * The playing item's read and the sources of movies, and Edit tags…, Fetch from TMDB, Clear playback stats…, and
   * Delete file…, from the library's menus.
   */
  library: Pick<Library, "bulk" | "readMenuItem" | "readMovieSourceIds">;
  /** Edit metadata…: shows the Info tab with Current file ready to edit, at the playing item as the menu read it. */
  editMetadata: (read: LibraryProjectionItem) => Promise<void>;
  /** Stop: stops playback, after asking to discard the changes Current file's editor holds. */
  stop: () => Promise<void>;
  fileLocation: Pick<FileLocation, "menuItems">;
  contextMenu: ContextMenu;
}

export function createPlayingItemMenus(options: PlayingItemMenusOptions): PlayingItemMenus {
  const { store, player, playerRating, playerControls, panel, library, fileLocation, contextMenu } = options;
  /** The player's menu's read of the playing item, which a newer open, another menu, or another item playing drops. */
  let read: AbortController | null = null;
  /** The menu of these that is open, or null. */
  let shown: ContextMenuView | null = null;

  function dropRead(): void {
    read?.abort();
    read = null;
  }

  function show(view: ContextMenuView): void {
    const opened: ContextMenuView = {
      ...view,
      onClose(byUser) {
        if (shown === opened) {
          shown = null;
        }
        view.onClose?.(byUser);
      }
    };
    contextMenu.open(opened);
    shown = opened;
  }

  function showOverPlayer(point: WindowPoint, groups: MenuGroups): void {
    // A close the user made is activity, which shows the controls; one on its own, as when another item plays, isn't.
    show({ point, groups, onClose: (byUser) => playerControls.hold("menu", false, { quietly: !byUser }) });
    playerControls.hold("menu", true);
  }

  const showInfo: MenuItem = { ...SHOW_INFO, onPick: () => panel.showTab("info") };
  const stop: MenuItem = { ...STOP, onPick: () => void options.stop() };

  function fileItems(item: PlayingItem): MenuItem[] {
    return fileLocation.menuItems({
      itemId: item.itemId,
      path: item.id,
      name: playingFileName(item),
      shownName: playingName(item)
    });
  }

  /** The favorite or blacklist item the player's button would act as: the remove while `on`, the add otherwise. */
  function flagItem(flag: "favorite" | "blacklist", on: boolean, toggle: () => Promise<void>): MenuItem {
    const action = BULK_FLAG_ACTIONS.find((candidate) => candidate.flag === flag && candidate.value === !on)!;
    return { label: action.label, icon: action.icon, onPick: () => void toggle() };
  }

  /** Loop, on a video: turns the loop on, with its markers at the video's start and end, or off, as its check shows. */
  function loopItems(item: PlayingItem): MenuItem[] {
    if (item.mediaType !== "video") {
      return [];
    }
    const on = player.loopMarks.peek() !== null;
    return [{ label: "Loop", icon: "loop", checked: on, onPick: () => player.setLoop(!on), disabledReason: player.loopReason() }];
  }

  /**
   * The player's menu's groups for `item`, whose playback stats and source `known` gives, or none when its read failed,
   * with `movieSources`, the enabled sources of movies, or null when they couldn't be read.
   */
  function playerGroups(item: PlayingItem, known: LibraryProjectionItem | null, movieSources: ReadonlySet<string> | null): MenuGroups {
    const target: BulkTarget = { kind: "item", itemId: item.itemId };
    const { bulk } = library;
    const summary = known && summarizeLoaded([known.id], [known], movieSources);
    return [
      [stop, ...loopItems(item)],
      [
        flagItem("favorite", player.favorite.peek(), player.toggleFavorite),
        flagItem("blacklist", player.blacklisted.peek(), player.toggleBlacklist)
      ],
      [
        { label: "Rate…", icon: "star", onPick: () => playerRating.openPopover() },
        bulk.editTagsItem(target),
        ...(known ? [{ ...EDIT_METADATA, onPick: () => void options.editMetadata(known) }] : []),
        showInfo,
        ...bulk.fetchFromTmdbItems(target, summary),
        bulk.clearItem(CLEAR_PLAYBACK_STATS, target, summary)
      ],
      fileItems(item),
      [bulk.deleteFilesItem(target)]
    ];
  }

  // Another item playing closes a menu on the one before, and drops the player's menu about to open.
  store.playingItemId.subscribe(() => {
    dropRead();
    if (shown) {
      contextMenu.close();
    }
  });
  // Another menu opening drops the player's menu about to open.
  contextMenu.isOpen.subscribe((isOpen) => {
    if (isOpen) {
      dropRead();
    }
  });

  return {
    async openPlayerMenu(point) {
      const item = store.current.peek();
      if (!item?.itemId) {
        return;
      }
      dropRead();
      const request = new AbortController();
      read = request;
      let known: LibraryProjectionItem | null | "unauthorized";
      let movieSources: ReadonlySet<string> | null;
      try {
        [known, movieSources] = await Promise.all([library.readMenuItem(item.itemId, request.signal), library.readMovieSourceIds()]);
      } finally {
        if (read === request) {
          read = null;
        }
      }
      if (request.signal.aborted || known === "unauthorized") {
        return;
      }
      showOverPlayer(point, playerGroups(item, known, movieSources));
    },

    showOverPlayer,

    nameGroups() {
      const item = store.current.peek();
      return item ? [[stop], [showInfo], fileItems(item)] : null;
    },

    show
  };
}

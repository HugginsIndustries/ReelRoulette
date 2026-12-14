import { ADMIN_PAGES, type Admin, type AdminPage } from "../admin/admin";
import type { Player, PlayingPlace } from "../playback/player";
import { browserStorage, isRecord, type DeviceStorage } from "./deviceStore";
import type { ServerConnection } from "./serverConnection";
import { readStoredJson, removeStored, writeStoredJson } from "./storedJson";

/** The `sessionStorage` entry that holds the page's place for a reload, as JSON. */
export const RELOAD_PLACE_KEY = "rr_reload";

/** What a reload picks up: the playing item at its place, and the admin section's page while it showed. */
export interface KeptPlace {
  playing: PlayingPlace | null;
  admin: AdminPage | null;
}

const NOTHING_KEPT: KeptPlace = { playing: null, admin: null };

/**
 * The page's place across a reload, kept in the tab's `sessionStorage`, so a reload in the same browser tab or app
 * window picks up where the page was, while a new tab or a fresh start of the installed app, which has none, starts
 * empty. The page keeps its place as it goes (`pagehide`) and as its tab hides (`visibilitychange`), since a browser
 * may discard a hidden tab without `pagehide` and restore it later. On start it reads the place once, dropping the entry,
 * so a restore never reopens an older place, and reopens the admin section on the page it showed and, once the server
 * is ready, the item it was playing. A reload before that item has reopened keeps it still.
 */
export interface ReloadPlace {
  /** Picks up the kept place and keeps the page's place as it goes, from the page's start. */
  start(): void;
  stop(): void;
  /**
   * Keeps the page's place now, as the page does as it goes, for a reload the page makes itself, and settles the playing
   * video's place on the server, which every device resumes from.
   */
  keep(): void;
}

export interface ReloadPlaceOptions {
  player: Pick<Player, "place" | "reopen" | "settlePlace">;
  /** Auto-Pause wants playback paused now, which a reopened item Auto-Pause held waits for. */
  autoPauseWants: () => boolean;
  admin: Pick<Admin, "open" | "page" | "show" | "showPage">;
  connection: Pick<ServerConnection, "on">;
  /** Defaults to the tab's `sessionStorage`, or none where the browser blocks it, which keeps nothing. */
  storage?: DeviceStorage | null;
  window?: Pick<Window, "addEventListener" | "removeEventListener" | "document">;
}

/** A kept playing place, or null for anything else. */
function readPlaying(value: unknown): PlayingPlace | null {
  if (!isRecord(value)) {
    return null;
  }
  const { itemId, position, playing, autoPaused, counted } = value;
  return typeof itemId === "string" &&
    itemId &&
    typeof position === "number" &&
    position >= 0 &&
    typeof playing === "boolean" &&
    typeof autoPaused === "boolean" &&
    typeof counted === "boolean"
    ? { itemId, position, playing, autoPaused, counted }
    : null;
}

export function createReloadPlace(options: ReloadPlaceOptions): ReloadPlace {
  const { player, admin, connection } = options;
  const storage = options.storage !== undefined ? options.storage : browserStorage("sessionStorage");
  const pageWindow = options.window ?? (typeof window === "undefined" ? undefined : window);
  /** The kept item this page started with, until it has reopened or come to nothing. */
  let pending: PlayingPlace | null = null;
  let started = false;
  /** The kept item has been asked to reopen, which happens once, the first time the server is ready. */
  let reopenAsked = false;

  /** Reads the kept place and drops it, so the place counts for one load. */
  function take(): KeptPlace {
    const value = readStoredJson(storage, RELOAD_PLACE_KEY, null, isRecord);
    removeStored(storage, RELOAD_PLACE_KEY);
    if (!value) {
      return NOTHING_KEPT;
    }
    return { playing: readPlaying(value.playing), admin: ADMIN_PAGES.find((page) => page === value.admin) ?? null };
  }

  function keep(): void {
    player.settlePlace();
    const place: KeptPlace = {
      playing: player.place() ?? pending,
      admin: admin.open.peek() ? admin.page.peek() : null
    };
    // A browser that refuses to store it starts the next load empty.
    writeStoredJson(storage, RELOAD_PLACE_KEY, place);
  }

  function keepAsHidden(): void {
    if (pageWindow?.document.hidden) {
      keep();
    }
  }

  // The first time the server is ready, the page holds the profile's values or is loading them, which the reopen waits
  // for, and a play can be asked for.
  connection.on("serverReady", () => {
    const place = pending;
    if (!started || !place || reopenAsked) {
      return;
    }
    reopenAsked = true;
    void player.reopen(place, options.autoPauseWants).finally(() => {
      if (pending === place) {
        pending = null;
      }
    });
  });

  return {
    start() {
      const kept = take();
      pending = kept.playing;
      started = true;
      pageWindow?.addEventListener("pagehide", keep);
      pageWindow?.document.addEventListener("visibilitychange", keepAsHidden);
      // Admin opens on its page, as opening it does, asking for the control token where the server needs one.
      if (kept.admin) {
        admin.showPage(kept.admin);
        void admin.show();
      }
    },

    stop() {
      started = false;
      pageWindow?.removeEventListener("pagehide", keep);
      pageWindow?.document.removeEventListener("visibilitychange", keepAsHidden);
    },

    keep
  };
}

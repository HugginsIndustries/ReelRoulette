import { signal, type ReadonlySignal } from "@preact/signals";
import { readWithNotice } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { mutateItemState } from "../logging/itemStateLog";
import type { Notifications } from "../notifications/notifications";
import { changedItemName, playingName } from "../playback/nowPlaying";
import { showsSource, shownChangeCount } from "../profiles/profileModel";
import type { AppApi } from "../state/appApi";
import type { AppStore, PlayingItem } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import { countText } from "../text/countText";
import type { ServerEventPayloads } from "../types/serverContracts";

type Flags = Pick<PlayingItem, "isFavorite" | "isBlacklisted">;

/**
 * The playing item's favorite and blacklist, as the player shows and sets them. The server's answer to a change made
 * here pops up as Your actions, and one it doesn't take shows in a notice. Another device's change, from
 * `itemStateChanged` or `bulkItemStateChanged`, pops up as Other devices.
 */
export interface ItemFlags {
  readonly favorite: ReadonlySignal<boolean>;
  readonly blacklisted: ReadonlySignal<boolean>;
  toggleFavorite(): Promise<void>;
  toggleBlacklist(): Promise<void>;
  /** Takes an item's favorite and blacklist as the server gives them, and shows them while that item plays. */
  take(itemId: string, flags: Flags): void;
}

export interface ItemFlagsOptions {
  store: Pick<AppStore, "identity" | "current" | "profileSourceIds">;
  api: Pick<AppApi, "postJson" | "log">;
  connection: Pick<ServerConnection, "on">;
  dialogs: Pick<Dialogs, "notice">;
  notifications: Pick<Notifications, "notify">;
}

/** The Other devices popup for a favorite or blacklist set or cleared on `count` items at once. */
function bulkItemStateText(payload: ServerEventPayloads["bulkItemStateChanged"], count: number): string {
  const items = countText(count, "item");
  if (payload.flag === "favorite") {
    return payload.value
      ? `Added ${items} to favorites on another device`
      : `Removed ${items} from favorites on another device`;
  }
  return payload.value
    ? `Blacklisted ${items} on another device`
    : `Removed ${items} from the blacklist on another device`;
}

export function createItemFlags(options: ItemFlagsOptions): ItemFlags {
  const { store, api, connection, dialogs, notifications } = options;
  const favorite = signal(false);
  const blacklisted = signal(false);

  function show(): void {
    const current = store.current.peek();
    favorite.value = current?.isFavorite === true;
    blacklisted.value = current?.isBlacklisted === true;
  }

  function take(itemId: string, flags: Flags): void {
    const current = store.current.peek();
    if (current?.itemId === itemId) {
      current.isFavorite = flags.isFavorite;
      current.isBlacklisted = flags.isBlacklisted;
      show();
    }
  }

  /**
   * Favoriting clears the blacklist, and blacklisting clears the favorite, as the server answers. The answer goes to
   * the item the request was for, which may no longer play by then.
   */
  async function toggleFlag(flag: "isFavorite" | "isBlacklisted"): Promise<void> {
    const isFavorite = flag === "isFavorite";
    const item = store.current.peek();
    if (!item?.itemId) return;
    const nextValue = !item[flag];
    // The item the request acts on, named as the now-playing line names it, though another may play by the answer.
    const name = playingName(item);
    const route = isFavorite ? "/api/favorite" : "/api/blacklist";
    const answer = await readWithNotice(dialogs, `${isFavorite ? "Favorite" : "Blacklist"} update failed`, () =>
      mutateItemState(
        api.log,
        { change: isFavorite ? "favorite" : "blacklist", on: nextValue },
        // The client id comes back on the change's event, so this device can tell its own change from another's.
        (trace) => api.postJson(route, { itemId: item.itemId, [flag]: nextValue, clientId: store.identity.clientId }, { trace }),
        () => 1
      )
    );
    if (!answer) return;
    take(answer.itemId, answer);
    const text = isFavorite
      ? nextValue
        ? "Added to favorites"
        : "Removed from favorites"
      : nextValue
        ? "Blacklisted"
        : "Removed from blacklist";
    notifications.notify({ kind: "actions", text, detail: name, key: "flag" });
  }

  store.current.subscribe(show);

  connection.on("itemStateChanged", (payload) => {
    const itemId = payload.itemId;
    take(itemId, payload);
    // This device's own change already said so, as Your actions. An event without a client id counts as another
    // device's.
    // An item in a source the active profile hides doesn't pop up.
    if ((payload.clientId && payload.clientId === store.identity.clientId) || !showsSource(store.profileSourceIds.peek(), payload.sourceId)) {
      return;
    }
    const text = payload.isBlacklisted
      ? "Blacklisted on another device"
      : payload.isFavorite
        ? "Added to favorites on another device"
        : payload.previousIsBlacklisted
          ? "Removed from blacklist on another device"
          : "Removed from favorites on another device";
    notifications.notify({ kind: "devices", text, detail: changedItemName(payload), key: `sync:${itemId}` });
  });

  connection.on("bulkItemStateChanged", (payload) => {
    for (const item of payload.items) {
      take(item.itemId, item);
    }
    // As for one item's change, this device's own batch already said so, and one without a client id is another's. It
    // counts only the items it changed that the active profile shows, and with none it doesn't pop up.
    const count = shownChangeCount(payload.items, store.profileSourceIds.peek());
    if ((payload.clientId && payload.clientId === store.identity.clientId) || count === 0) {
      return;
    }
    notifications.notify({ kind: "devices", text: bulkItemStateText(payload, count), key: "sync-bulk" });
  });

  return {
    favorite,
    blacklisted,
    toggleFavorite: () => toggleFlag("isFavorite"),
    toggleBlacklist: () => toggleFlag("isBlacklisted"),
    take
  };
}

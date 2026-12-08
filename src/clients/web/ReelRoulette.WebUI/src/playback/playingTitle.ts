import { signal, type ReadonlySignal } from "@preact/signals";
import type { AppStore, PlayingItem } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";

/**
 * Keeps the playing item's title, and each history entry's for the same item, as the latest change or read gives it:
 * `itemMetadataChanged`, a history step's play answer, or the player's read after a resync. It changes them in place,
 * as the favorite and the rating are kept, so nothing else about the playing item changes, and counts each change to
 * the playing item's title, which the views that name it read.
 */
export interface PlayingTitle {
  /** Counts the changes to the playing item's title. */
  readonly changes: ReadonlySignal<number>;
  /** Takes `title`, or null for none, as the title of the item with `itemId`. */
  take(itemId: string, title: string | null): void;
}

export interface PlayingTitleOptions {
  store: Pick<AppStore, "current" | "history">;
  connection: Pick<ServerConnection, "on">;
}

export function createPlayingTitle(options: PlayingTitleOptions): PlayingTitle {
  const { store, connection } = options;
  const changes = signal(0);

  function take(itemId: string, title: string | null): void {
    const playing = store.current.peek();
    let playingChanged = false;
    for (const entry of new Set<PlayingItem>([...store.history.peek(), ...(playing ? [playing] : [])])) {
      if (entry.itemId !== itemId || (entry.title ?? null) === title) {
        continue;
      }
      if (title === null) {
        delete entry.title;
      } else {
        entry.title = title;
      }
      playingChanged ||= entry === playing;
    }
    if (playingChanged) {
      changes.value += 1;
    }
  }

  connection.on("itemMetadataChanged", (payload) => {
    for (const item of payload.items) {
      take(item.itemId, item.metadata.title);
    }
  });

  return { changes, take };
}

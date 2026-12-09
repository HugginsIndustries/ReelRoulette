import { signal, type ReadonlySignal } from "@preact/signals";
import type { AppStore, PlayingItem } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";

/**
 * Keeps the playing item's title and path, and each history entry's for the same item, as the latest change or read
 * gives them: `itemMetadataChanged` the title, and a history step's play answer and the player's read after a resync
 * both, since a source's folder moves with a resync. It changes them in place, as the favorite and the rating are kept,
 * so nothing else about the playing item changes, and counts each change to the playing item's, which the views that
 * name it or show its path read.
 */
export interface PlayingDetails {
  /** Counts the changes to the playing item's title and path. */
  readonly changes: ReadonlySignal<number>;
  /**
   * Takes `title`, or null for none, as the title of the item with `itemId`, and `path`, when given, as its path, the
   * playing item's `id`.
   */
  take(itemId: string, details: { title: string | null; path?: string }): void;
}

export interface PlayingDetailsOptions {
  store: Pick<AppStore, "current" | "history">;
  connection: Pick<ServerConnection, "on">;
}

export function createPlayingDetails(options: PlayingDetailsOptions): PlayingDetails {
  const { store, connection } = options;
  const changes = signal(0);

  function take(itemId: string, { title, path }: { title: string | null; path?: string }): void {
    const playing = store.current.peek();
    let playingChanged = false;
    for (const entry of new Set<PlayingItem>([...store.history.peek(), ...(playing ? [playing] : [])])) {
      if (entry.itemId !== itemId) {
        continue;
      }
      let changed = false;
      if ((entry.title ?? null) !== title) {
        if (title === null) {
          delete entry.title;
        } else {
          entry.title = title;
        }
        changed = true;
      }
      if (path !== undefined && entry.id !== path) {
        entry.id = path;
        changed = true;
      }
      playingChanged ||= changed && entry === playing;
    }
    if (playingChanged) {
      changes.value += 1;
    }
  }

  connection.on("itemMetadataChanged", (payload) => {
    for (const item of payload.items) {
      take(item.itemId, { title: item.metadata.title });
    }
  });

  return { changes, take };
}

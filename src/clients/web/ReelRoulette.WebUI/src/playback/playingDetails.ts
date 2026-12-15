import { signal, type ReadonlySignal } from "@preact/signals";
import type { AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";

/**
 * Keeps the playing item's title and path, and every queue entry's for the same item, as the latest change or read
 * gives them: `itemMetadataChanged` the title, and a queue step's play answer and the player's read after a resync
 * both, since a source's folder moves with a resync. It changes the playing item's in place, as the favorite and the
 * rating are kept, so nothing else about the playing item changes, and counts each change to them, which the views that
 * name it or show its path read. The queue's entries change through `reviseQueued`, which their rows hear.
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
  store: Pick<AppStore, "current" | "reviseQueued">;
  connection: Pick<ServerConnection, "on">;
}

export function createPlayingDetails(options: PlayingDetailsOptions): PlayingDetails {
  const { store, connection } = options;
  const changes = signal(0);

  function take(itemId: string, { title, path }: { title: string | null; path?: string }): void {
    store.reviseQueued(itemId, { title, path });
    const playing = store.current.peek();
    if (playing?.itemId !== itemId) {
      return;
    }
    let changed = false;
    if ((playing.title ?? null) !== title) {
      if (title === null) {
        delete playing.title;
      } else {
        playing.title = title;
      }
      changed = true;
    }
    if (path !== undefined && playing.id !== path) {
      playing.id = path;
      changed = true;
    }
    if (changed) {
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

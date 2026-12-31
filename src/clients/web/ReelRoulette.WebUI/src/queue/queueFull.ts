import { signal, type ReadonlySignal } from "@preact/signals";
import type { Log } from "../logging/log";
import type { AppStore } from "../state/appStore";
import { countText } from "../text/countText";

/** Why nothing more can join the queue: it has no room left, even once its oldest played files drop, where they can. */
export const QUEUE_FULL = "Queue is full";

/** What the Queue is full dialog and Drop oldest files automatically's hint say of the queue's `limit`. */
export function queueHoldsText(limit: number): string {
  return `The queue holds up to ${countText(limit, "file")}.`;
}

/**
 * Why `count` files can't join a queue with room for `room` more, the reason a control adding them shows as it's
 * disabled, or null when they fit.
 */
export function roomReason(count: number, room: number): string | null {
  if (count <= room) {
    return null;
  }
  if (room <= 0) {
    return QUEUE_FULL;
  }
  return `Only ${countText(room, "more file")} ${room === 1 ? "fits" : "fit"}`;
}

/**
 * The queue's limit as the user meets it: what would add files to a full queue opens the Queue is full dialog instead,
 * which says why and offers to clear the queue or open the setting that drops the oldest files.
 */
export interface QueueFull {
  /** Whether the Queue is full dialog shows. */
  readonly shown: ReadonlySignal<boolean>;
  /** Whether `count` more files, one unless given, can't join the queue now; the dialog then opens in place of adding. */
  blocks(count?: number): boolean;
  close(): void;
}

export interface QueueFullOptions {
  store: Pick<AppStore, "queueRoom">;
  log: Log;
}

export function createQueueFull({ store, log }: QueueFullOptions): QueueFull {
  const shown = signal(false);
  return {
    shown,

    blocks(count = 1) {
      const room = store.queueRoom.peek();
      if (count <= room) {
        return false;
      }
      void log.info({ comp: "web.player", op: "AddToQueue", cat: "action", msg: "The queue had no room for more files.", data: { count, room: Math.max(0, room) } });
      shown.value = true;
      return true;
    },

    close() {
      shown.value = false;
    }
  };
}

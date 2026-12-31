import type { Dialogs } from "../dialogs/dialogs";
import type { Log } from "../logging/log";
import { ITEMS_POPUP_KEY, type Notifications } from "../notifications/notifications";
import type { AppStore } from "../state/appStore";
import { splitQueued, type QueuedItem, type QueuePlace } from "../state/playQueue";
import { countText, ofText } from "../text/countText";
import type { QueueFull } from "./queueFull";

/** The duplicate question's actions: every file joins, or only those not already in the queue. */
export const ADD_ANYWAY = "Add anyway";
export const ADD_WITHOUT_DUPLICATES = "Add without";
export type DuplicateChoice = typeof ADD_ANYWAY | typeof ADD_WITHOUT_DUPLICATES;

/** The duplicate question, when `count` of the `total` files joining are already in the queue. */
export function duplicatesQuestion(count: number, total: number): string {
  if (total === 1) {
    return "This file is already in the queue.";
  }
  if (count === total) {
    return `All ${countText(total, "file")} are already in the queue.`;
  }
  return `${ofText(count, total, "file")} ${count === 1 ? "is" : "are"} already in the queue.`;
}

/**
 * The duplicate question's actions, after its Cancel: Add anyway, and Add without, offered only while some of the
 * files aren't in the queue, so never for one file.
 */
export function duplicateChoices(count: number, total: number): DuplicateChoice[] {
  return count < total ? [ADD_ANYWAY, ADD_WITHOUT_DUPLICATES] : [ADD_ANYWAY];
}

/** What the log calls each answer to the duplicate question. */
function answerWord(choice: DuplicateChoice | null) {
  return choice === null ? "cancel" : choice === ADD_ANYWAY ? "anyway" : "without";
}

/**
 * Files joining the queue without playing, from the Library, a playlist, and the queue's own menus. Each join that
 * doesn't fit the queue's room opens the Queue is full dialog in place of adding, as `QueueFull.blocks` says, and pops up
 * how many files joined, in its `done`'s words.
 */
export interface QueueAdds {
  /**
   * Puts Library files, `items`, in the queue at `place`, as Play next, Add to queue, a drop of tiles, and a playlist's
   * Add to queue do, popping up unless `done` is null, as for a drop in the queue's grid, whose tiles show where they landed.
   * While any of them are files already in the queue, picks not counted, since a file that joins takes out its own pick,
   * it asks first, with `duplicatesQuestion` and `duplicateChoices`, unless the queue has no room for them all: Cancel
   * adds nothing, and Add without adds only the files not in the queue once it's answered.
   */
  addFiles(items: readonly QueuedItem[], place: QueuePlace, done: ((files: string) => string) | null): Promise<void>;
  /**
   * Puts the queue's own entries with `keys` at `place`, as its Play next and Add to queue do: copies of the ordinary
   * ones, and the picks moved, as the store's `requeueEntries` says. It asks nothing, since each is in the queue already,
   * and checks the room for them all, since a moved pick joins the user's files, whose room leaves picks out.
   */
  requeueEntries(keys: readonly number[], place: "next" | "end", done: (files: string) => string): void;
}

export interface QueueAddsOptions {
  store: Pick<AppStore, "ordinaryEntries" | "addToQueue" | "requeueEntries">;
  /** The queue's limit, checked again as files join, since the room can change while a menu or the question is open. */
  queueFull: Pick<QueueFull, "blocks">;
  dialogs: Pick<Dialogs, "choose">;
  notifications: Pick<Notifications, "notify">;
  log: Log;
}

export function createQueueAdds({ store, queueFull, dialogs, notifications, log }: QueueAddsOptions): QueueAdds {
  /** Pops up how many files joined, in `done`'s words. */
  function popUp(count: number, done: (files: string) => string): void {
    notifications.notify({ kind: "actions", text: done(countText(count, "file")), key: ITEMS_POPUP_KEY });
  }

  /** Puts `items` in the queue at `place`, unless it has no room for them, and pops up how many joined. */
  function add(items: readonly QueuedItem[], place: QueuePlace, done: ((files: string) => string) | null): void {
    if (items.length === 0 || queueFull.blocks(items.length)) {
      return;
    }
    store.addToQueue(items, place);
    if (done) {
      popUp(items.length, done);
    }
  }

  return {
    async addFiles(items, place, done) {
      let joining = items;
      const count = splitQueued(store.ordinaryEntries.peek(), items).queued.length;
      if (count > 0) {
        // A queue without room says so in place of the question.
        if (queueFull.blocks(items.length)) {
          return;
        }
        const choice = await dialogs.choose({ message: duplicatesQuestion(count, items.length), choices: duplicateChoices(count, items.length) });
        void log.info({
          comp: "web.player",
          op: "AddToQueue",
          cat: "action",
          msg: "Asked about files already in the queue.",
          data: { duplicates: count, count: items.length, answer: answerWord(choice) }
        });
        if (choice === null) {
          return;
        }
        // The queue can change while the question shows, so the files left out are those in it now.
        if (choice === ADD_WITHOUT_DUPLICATES) {
          joining = splitQueued(store.ordinaryEntries.peek(), items).unqueued;
        }
      }
      add(joining, place, done);
    },

    requeueEntries(keys, place, done) {
      if (keys.length === 0 || queueFull.blocks(keys.length)) {
        return;
      }
      const count = store.requeueEntries(keys, place);
      if (count > 0) {
        popUp(count, done);
      }
    }
  };
}

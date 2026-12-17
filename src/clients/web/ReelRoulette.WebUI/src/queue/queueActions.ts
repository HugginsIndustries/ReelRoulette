import { countText } from "../text/countText";
import type { MenuItem } from "../ui/menuModel";
import { roomReason } from "./queueFull";

/** Play next and Add to queue: where each puts the files in the queue, its label and icon, and its popup for `files`. */
export interface QueueAction {
  place: "next" | "end";
  label: string;
  icon: string;
  done(files: string): string;
}

/** Play next, right after the playing entry. */
export const PLAY_NEXT: QueueAction = { place: "next", label: "Play next", icon: "queue_play_next", done: (files) => `Queued ${files} to play next.` };

/** Add to queue, at the queue's end, as a playlist's Add to queue and a tile dropped on the Queue tab's icon join too. */
export const ADD_TO_QUEUE: QueueAction = { place: "end", label: "Add to queue", icon: "add_to_queue", done: (files) => `Added ${files} to the queue.` };

/** The menus' queue actions, which play nothing. */
export const QUEUE_ACTIONS: readonly QueueAction[] = [PLAY_NEXT, ADD_TO_QUEUE];

/**
 * Play next's and Add to queue's menu items for `count` files, in the Library's menus and the Queue's, each disabled
 * while they don't fit the queue's `room`, as `roomReason` says, and each calling `onPick` with its action.
 */
export function queueActionItems(count: number, room: number, onPick: (action: QueueAction) => void): MenuItem[] {
  const disabledReason = roomReason(count, room);
  return QUEUE_ACTIONS.map((action) => ({ label: action.label, icon: action.icon, disabledReason, onPick: () => onPick(action) }));
}

/**
 * Remove duplicates…, which Queue actions' menu and a playlist row's menu offer while the queue, or the files the profile
 * shows of the playlist, hold a file twice.
 */
export const REMOVE_DUPLICATES = { label: "Remove duplicates…", icon: "layers_clear" } as const;

/** Remove duplicates' question, when it would remove `count` copies from `from`: "the queue", or a playlist's quoted name. */
export function removeDuplicatesQuestion(count: number, from: string): string {
  return `Remove ${countText(count, "duplicate")} from ${from}?`;
}

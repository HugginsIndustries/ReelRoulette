import type { MenuItem } from "../ui/menuModel";
import { roomReason } from "./queueFull";

/** Play next and Add to queue: where each puts the files in the queue, its label and icon, and its popup for `files`. */
export interface QueueAction {
  where: "next" | "end";
  label: string;
  icon: string;
  done(files: string): string;
}

/** The menus' queue actions, which play nothing: right after the playing entry, and at the queue's end. */
export const QUEUE_ACTIONS: readonly QueueAction[] = [
  { where: "next", label: "Play next", icon: "queue_play_next", done: (files) => `Queued ${files} to play next.` },
  { where: "end", label: "Add to queue", icon: "add_to_queue", done: (files) => `Added ${files} to the queue.` }
];

/**
 * Play next's and Add to queue's menu items for `count` files, in the Library's menus and the Queue's, each disabled
 * while they don't fit the queue's `room`, as `roomReason` says, and each calling `onPick` with its action.
 */
export function queueActionItems(count: number, room: number, onPick: (action: QueueAction) => void): MenuItem[] {
  const disabledReason = roomReason(count, room);
  return QUEUE_ACTIONS.map((action) => ({ label: action.label, icon: action.icon, disabledReason, onPick: () => onPick(action) }));
}

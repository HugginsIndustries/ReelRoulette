import { ADD_TO_QUEUE } from "../queue/queueActions";
import { roomReason } from "../queue/queueFull";
import { QUEUE_PICTURE_WIDTH } from "../queue/queueTab";
import type { QueuePlace } from "../state/playQueue";
import { trackDrag, type DragPointer, type DragTracking } from "./drag";
import { tabIconAt } from "./panelDrag";

/** A list a dragged Library tile can drop into, as the Queue tab's. */
export interface DropTarget {
  /** The list's element, under the pointer while it shows and the pointer is over it. */
  element: HTMLElement;
  /** The tile comes over the list at `pointer`, carrying files whose row would be `height` tall. */
  enter(height: number, pointer: DragPointer): void;
  /** Each move while the tile is over the list. */
  move(pointer: DragPointer): void;
  /** Each frame while the tile is over the list, as for scrolling under the pointer. */
  frame(): void;
  /** The tile left the list, or its drag ended away from it. */
  leave(): void;
  /** The tile dropped in the list: answers where its files join the queue. */
  drop(): QueuePlace;
}

/**
 * The lists a dragged Library tile can drop into, each added by the screen that shows it, as a menu surface is, so the
 * Library and the Queue tab don't know each other.
 */
export interface DropTargets {
  /** Adds `target`. Returns a function that removes it. */
  add(target: DropTarget): () => void;
  /** The target under `pointer`, whose element shows, or null. */
  at(pointer: DragPointer): DropTarget | null;
}

export function createDropTargets(): DropTargets {
  const targets: DropTarget[] = [];
  return {
    add(target) {
      targets.push(target);
      return () => {
        const index = targets.indexOf(target);
        if (index >= 0) {
          targets.splice(index, 1);
        }
      };
    },
    at(pointer) {
      return (
        targets.find((target) => {
          if (!target.element.isConnected || target.element.closest("[hidden]")) {
            return false;
          }
          const box = target.element.getBoundingClientRect();
          return pointer.x >= box.left && pointer.x < box.right && pointer.y >= box.top && pointer.y < box.bottom;
        }) ?? null
      );
    }
  };
}

/**
 * How long a dragged tile rests over the Queue tab's icon before the Queue tab shows, by mouse or by touch, as
 * `docs/design.md`'s The Queue tab opens under a held tile says: its own time, not a long press's.
 */
export const QUEUE_ICON_HOLD_MS = 500;

export interface TileDragOptions {
  /** The tile pressed, which stays where it is while its copy is dragged. */
  tile: HTMLElement;
  /** How many files the drag carries: the selection's, when the tile is selected, and otherwise one. */
  count: number;
  /** How tall the tile's file's row would be in the queue, which a gap in the list opens to. */
  rowHeight: number;
  /** How many more files the queue has room for now, as it can change mid-drag. */
  room(): number;
  /** How long a finger or a pen rests on the tile before moving on drags it, in ms: the Touch section's Drag hold. */
  dragHold: number;
  targets: DropTargets;
  /** Shows the Queue tab, on its Queue subtab, in the panel that holds it, for the tile held over its icon. */
  showQueue(): void;
  /** The tile lifted: a menu open on it closes, and one still being read doesn't open. */
  onLift(): void;
  /**
   * The tile dropped in the queue: its files join at `place`, with a popup from `done` unless it's null, as a drop on the
   * Queue tab's icon has, while one in the list has none, since its rows show where they landed.
   */
  onDrop(place: QueuePlace, done: ((files: string) => string) | null): void;
}

/** A press on a tile that may become its drag. */
export interface TileDrag {
  /** The press became a long press, which opened the tile's menu, so a finger's or a pen's move on lifts the tile. */
  arm(): void;
  /** Whether a finger's or a pen's press is armed or dragging, so the grid's scroll gives way to it. */
  holdsTouch(): boolean;
}

/**
 * A copy of `tile`'s picture as wide as a queue row's thumbnail, at the tile's shape, lifted as a dragged tab icon's copy
 * is, with `count` on it for more than one file.
 */
function tileCopy(tile: HTMLElement, box: DOMRect, count: number): HTMLElement {
  const copy = document.createElement("div");
  copy.className = "drag-ghost tile-drag-ghost is-lifted";
  const picture = document.createElement("div");
  picture.className = "tile-drag-picture";
  picture.style.height = `${box.width > 0 ? Math.round((QUEUE_PICTURE_WIDTH * box.height) / box.width) : QUEUE_PICTURE_WIDTH}px`;
  const image = tile.querySelector<HTMLImageElement>("img.library-grid-tile-image");
  if (image) {
    const shown = document.createElement("img");
    shown.alt = "";
    shown.setAttribute("draggable", "false");
    shown.src = image.src;
    picture.append(shown);
  }
  copy.append(picture);
  if (count > 1) {
    const badge = document.createElement("span");
    badge.className = "count-badge tile-drag-count";
    badge.textContent = count.toLocaleString();
    copy.append(badge);
  }
  return copy;
}

/** Shows `reason` under the copy's picture, or takes it away for null. */
function showReason(copy: HTMLElement, reason: string | null): void {
  let line = copy.querySelector<HTMLElement>(".tile-drag-reason");
  if (reason === null) {
    line?.remove();
    return;
  }
  if (!line) {
    line = document.createElement("span");
    line.className = "tile-drag-reason";
    copy.append(line);
  }
  line.textContent = reason;
}

/**
 * Drags a Library tile from a press on it: a mouse's once the pointer moves with its button held, so a click still plays
 * or selects it, and a finger's or a pen's once it moves on after resting for `dragHold`, or after a long press opened
 * the tile's menu (`arm`), whichever comes first, so a swipe still scrolls and a tap still plays. A copy of its picture
 * follows the pointer, above both panels, keeping the point of the picture the
 * pointer took, while the tile stays where it is. Over a drop target, as the Queue list, a gap opens where its files
 * would join, and a drop there adds them. Over the Queue tab's icon, on any tab row, the icon shows it's the target, held
 * there for `QUEUE_ICON_HOLD_MS` the Queue tab shows, on its Queue subtab, and a drop there adds them at the queue's end, as Add
 * to queue does, with its popup. A drop anywhere else changes nothing. While the queue lacks room for them, the copy says
 * why, as `roomReason` words it, and no gap opens, nor does the icon show it's the target or open the tab, and a drop adds
 * nothing. Null for a press that drags nothing, as a second finger's, which pinches.
 */
export function dragTiles(start: PointerEvent, options: TileDragOptions): TileDrag | null {
  const touch = start.pointerType !== "mouse";
  if (start.button !== 0 || (touch && !start.isPrimary)) return null;
  const { tile, count, targets } = options;
  const found = tile.closest<HTMLElement>(".fullscreen-stage");
  if (!found) return null;
  const stage: HTMLElement = found;
  let copy: HTMLElement | null = null;
  let grab = { x: 0, y: 0 };
  /** The target the tile is over, which has its gap open. */
  let over: DropTarget | null = null;
  /** The Queue tab's icon the tile is over, marked as the target, and the hold that shows the Queue tab under it. */
  let icon: HTMLElement | null = null;
  let hold: ReturnType<typeof setTimeout> | null = null;

  /** Whether the queue has room for the files now, the copy saying why not. */
  function fits(): boolean {
    const reason = roomReason(count, options.room());
    if (copy) showReason(copy, reason);
    return reason === null;
  }

  /** Marks `element` as the target, and starts the hold under it, or unmarks the icon for null. */
  function overIcon(element: HTMLElement | null): void {
    if (element === icon) return;
    icon?.classList.remove("is-drop-target");
    if (hold !== null) clearTimeout(hold);
    hold = null;
    icon = element;
    if (element) {
      element.classList.add("is-drop-target");
      hold = setTimeout(() => {
        hold = null;
        options.showQueue();
      }, QUEUE_ICON_HOLD_MS);
    }
  }

  function follow(pointer: DragPointer): void {
    if (copy) {
      copy.style.left = `${pointer.x - grab.x}px`;
      copy.style.top = `${pointer.y - grab.y}px`;
    }
    const fit = fits();
    const tab = fit ? tabIconAt(stage, pointer) : null;
    overIcon(tab?.tab === "queue" ? tab.element : null);
    const target = fit ? targets.at(pointer) : null;
    if (target === over) {
      target?.move(pointer);
      return;
    }
    over?.leave();
    over = target;
    target?.enter(options.rowHeight, pointer);
  }

  function end(): void {
    overIcon(null);
    over?.leave();
    over = null;
    copy?.remove();
    copy = null;
  }

  // The stage takes the pointer, since it never hides, while the Library's page may as the drag goes on.
  const tracking: DragTracking = trackDrag(start, {
    armAfter: touch ? options.dragHold : undefined,
    capture: stage,
    onStart(pointer) {
      options.onLift();
      const box = tile.getBoundingClientRect();
      copy = tileCopy(tile, box, count);
      const scale = box.width > 0 ? QUEUE_PICTURE_WIDTH / box.width : 1;
      grab = { x: (start.clientX - box.left) * scale, y: (start.clientY - box.top) * scale };
      stage.appendChild(copy);
      follow(pointer);
    },
    onMove: follow,
    onFrame: () => over?.frame(),
    onDrop() {
      // A drop where the files fit, on a target, joins them there, and on the Queue tab's icon at the end; anywhere
      // else, the gap closes and nothing joins.
      const fit = fits();
      const onIcon = fit && icon !== null;
      const target = fit ? over : null;
      const place = target ? target.drop() : null;
      if (target) over = null;
      end();
      if (place !== null) {
        options.onDrop(place, null);
      } else if (onIcon) {
        options.onDrop(ADD_TO_QUEUE.place, ADD_TO_QUEUE.done);
      }
    },
    onCancel: end
  });
  return {
    arm: tracking.arm,
    holdsTouch: () => touch && tracking.holds()
  };
}

import { batch, signal, type ReadonlySignal } from "@preact/signals";
import type { Dialogs } from "../dialogs/dialogs";
import { isRecord, type DeviceStore } from "../state/deviceStore";
import { mergeSavedColumns } from "./adminColumns";

/** A step of a list card's own height: it is a whole number of them tall. */
export const HEIGHT_STEP = 20;

/**
 * The Admin tab's cards in their default order, with the default height, in steps, of each card whose list grows. The
 * cards later milestones add take their places in this order, and in a saved layout their default ones.
 */
export const ADMIN_CARDS: ReadonlyArray<{ key: string; height?: number }> = [
  { key: "server" },
  { key: "web" },
  { key: "control" },
  { key: "refresh" },
  { key: "transfer" },
  { key: "backups", height: 31 },
  { key: "sources", height: 25 },
  { key: "duplicates" },
  { key: "testing", height: 17 }
];
export const ADMIN_CARD_ORDER = ADMIN_CARDS.map((card) => card.key);

/** Where each device keeps its layout. Reset this device's settings clears it with the other settings. */
export const ADMIN_LAYOUT_KEY = "admin.layout";
export const RESET_LAYOUT_MESSAGE = "Reset the layout? Your arrangement on this device will be replaced by the default.";
export const DEFAULT_LAYOUT_REASON = "The layout is already the default.";

/**
 * The Admin tab's layout on this device: the user's columns, or null for the default, worked out for the window, and
 * the list cards' heights in steps. Edit Layout changes them, and any change it makes keeps the columns as shown.
 */
export interface AdminLayout {
  readonly columns: ReadonlySignal<string[][] | null>;
  readonly heights: ReadonlySignal<Readonly<Record<string, number>>>;
  readonly editing: ReadonlySignal<boolean>;
  setEditing(on: boolean): void;
  /** Keeps `columns` and the list cards' `heights`, in steps, as this device's layout. */
  save(columns: string[][], heights: Readonly<Record<string, number>>): void;
  /** Reset Layout: asks first, then goes back to the default. */
  reset(): Promise<void>;
}

export interface AdminLayoutOptions {
  device: DeviceStore;
  dialogs: Pick<Dialogs, "confirm">;
}

function isSavedLayout(value: unknown): value is Record<string, unknown> | null {
  return value === null || isRecord(value);
}

/** The list cards' heights kept, each a whole number of steps, or its default. */
function readHeights(value: unknown): Record<string, number> {
  const heights: Record<string, number> = {};
  for (const card of ADMIN_CARDS) {
    if (card.height === undefined) continue;
    const kept = isRecord(value) ? value[card.key] : undefined;
    heights[card.key] = typeof kept === "number" && Number.isInteger(kept) && kept > 0 ? kept : card.height;
  }
  return heights;
}

export function createAdminLayout({ device, dialogs }: AdminLayoutOptions): AdminLayout {
  const saved = device.read(ADMIN_LAYOUT_KEY, null, isSavedLayout);
  const columns = signal(mergeSavedColumns(saved?.columns, ADMIN_CARD_ORDER));
  const heights = signal<Readonly<Record<string, number>>>(columns.peek() ? readHeights(saved?.heights) : readHeights(null));
  const editing = signal(false);

  return {
    columns,
    heights,
    editing,

    setEditing(on) {
      editing.value = on;
    },

    save(next, nextHeights) {
      batch(() => {
        columns.value = next.map((keys) => [...keys]);
        heights.value = { ...nextHeights };
      });
      device.write(ADMIN_LAYOUT_KEY, { columns: columns.peek(), heights: heights.peek() });
    },

    async reset() {
      if (!(await dialogs.confirm({ message: RESET_LAYOUT_MESSAGE, confirmLabel: "Reset", danger: true }))) return;
      batch(() => {
        columns.value = null;
        heights.value = readHeights(null);
      });
      device.write(ADMIN_LAYOUT_KEY, null);
    }
  };
}

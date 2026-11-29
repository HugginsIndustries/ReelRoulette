/**
 * The Admin tab's cards in columns. The window holds as many columns of at least `COLUMN_MIN_WIDTH` as fit, stretched
 * equally to fill it with `COLUMN_GAP` between them, the first at the left margin and the last at the right; a window
 * narrower than that has one column of its width. Every card fills its column's width and takes its content's height.
 * Until the user arranges them, the cards go in their default order, each into the shortest column; once arranged, the
 * user's columns are kept, and in a window too narrow for them, whole columns wrap to a new row.
 */

export const COLUMN_MIN_WIDTH = 360;
export const COLUMN_GAP = 12;
/** How near a column's side, in pixels, a dragged card makes a new column there rather than landing in it. */
export const NEW_COLUMN_EDGE = 48;

export interface Slots {
  /** Each column's width. */
  width: number;
  /** Each column's left edge. */
  lefts: number[];
}

/** The columns at this width: as many of at least the least width as fit, sharing the width equally. */
export function slotsFor(width: number): Slots {
  const count = Math.max(1, Math.floor((width + COLUMN_GAP) / (COLUMN_MIN_WIDTH + COLUMN_GAP)));
  const columnWidth = Math.max(0, (width - (count - 1) * COLUMN_GAP) / count);
  return { width: columnWidth, lefts: Array.from({ length: count }, (_, i) => i * (columnWidth + COLUMN_GAP)) };
}

/**
 * The default columns for `count` columns: the cards in `order`, each into the shortest column so far, the leftmost of
 * equals, by the card heights `heightOf` gives. There are never more columns than cards.
 */
export function defaultColumns(order: readonly string[], count: number, heightOf: (key: string) => number): string[][] {
  const columns = Array.from({ length: Math.max(1, Math.min(count, order.length)) }, () => ({ keys: [] as string[], height: 0 }));
  for (const key of order) {
    const shortest = columns.reduce((best, column) => (column.height < best.height ? column : best));
    shortest.keys.push(key);
    shortest.height += heightOf(key) + COLUMN_GAP;
  }
  return columns.map((column) => column.keys);
}

/**
 * The user's saved columns for the cards in `order`, or null when nothing usable was saved. A card the saved columns
 * don't name, such as one a later version adds, takes its default place: right after the card before it in `order`,
 * or at the top of the first column. Cards `order` doesn't have, and the columns they leave empty, go.
 */
export function mergeSavedColumns(saved: unknown, order: readonly string[]): string[][] | null {
  if (!Array.isArray(saved) || !saved.every(Array.isArray)) return null;
  const seen = new Set<string>();
  const columns = (saved as unknown[][])
    .map((column) =>
      column.filter((key): key is string => {
        if (typeof key !== "string" || !order.includes(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
    )
    .filter((column) => column.length > 0);
  if (columns.length === 0) return null;
  order.forEach((key, i) => {
    if (seen.has(key)) return;
    const before = order.slice(0, i).reverse().find((other) => seen.has(other));
    const column = before ? columns.find((keys) => keys.includes(before))! : columns[0]!;
    column.splice(before ? column.indexOf(before) + 1 : 0, 0, key);
    seen.add(key);
  });
  return columns;
}

export interface CardSpot {
  left: number;
  top: number;
  width: number;
}

/** A space left in a column for a dragged card, at `index` among its cards. */
export interface ColumnSpace {
  column: number;
  index: number;
  height: number;
}

export interface PlacedColumn {
  /** Its index among all the columns. */
  index: number;
  left: number;
  cards: Array<{ key: string; top: number; height: number }>;
  /** Where a dragged card would land in it. */
  space?: { left: number; top: number; height: number };
}

export interface PlacedRow {
  top: number;
  bottom: number;
  columns: PlacedColumn[];
}

export interface PlacedColumns {
  spots: Map<string, CardSpot>;
  rows: PlacedRow[];
  /** The height the cards take, to the bottom of the lowest. */
  height: number;
}

/**
 * Places the columns in the slots in order, each card under the one before it with a gap. A column that doesn't fit
 * the window's columns wraps, whole, to a new row under the tallest column above. `space` leaves room in one column
 * for a card being dragged there.
 */
export function placeColumns(
  columns: readonly (readonly string[])[],
  slots: Slots,
  heightOf: (key: string) => number,
  space: ColumnSpace | null = null
): PlacedColumns {
  const spots = new Map<string, CardSpot>();
  const rows: PlacedRow[] = [];
  let top = 0;
  for (let first = 0; first < columns.length; first += slots.lefts.length) {
    const row: PlacedRow = { top, bottom: top, columns: [] };
    columns.slice(first, first + slots.lefts.length).forEach((keys, j) => {
      const column: PlacedColumn = { index: first + j, left: slots.lefts[j]!, cards: [] };
      let y = top;
      const leaveSpace = (at: number) => {
        if (space?.column !== column.index || space.index !== at) return;
        column.space = { left: column.left, top: y, height: space.height };
        y += space.height + COLUMN_GAP;
      };
      keys.forEach((key, at) => {
        leaveSpace(at);
        spots.set(key, { left: column.left, top: y, width: slots.width });
        column.cards.push({ key, top: y, height: heightOf(key) });
        y += heightOf(key) + COLUMN_GAP;
      });
      leaveSpace(keys.length);
      row.bottom = Math.max(row.bottom, y > top ? y - COLUMN_GAP : top);
      row.columns.push(column);
    });
    rows.push(row);
    top = row.bottom + COLUMN_GAP;
  }
  return { spots, rows, height: rows.length ? rows[rows.length - 1]!.bottom : 0 };
}

/**
 * Where a dragged card lands: `into` a column, at `index` among its cards, or a `new` column at index `at` among the
 * columns, in `row` at `slot`, beside the column there or in that empty slot.
 */
export type DropTarget = { kind: "into"; column: number; index: number } | { kind: "new"; at: number; row: number; slot: number };

/**
 * Where a card dragged to `x`, `y` lands, among the columns as placed without it: into the column under the pointer,
 * above the first card whose middle is below the pointer, or, within `NEW_COLUMN_EDGE` of a column's side or past the
 * last column, into a new column there. A single column has no sides to drop beside, so a phone's stacked columns
 * take the card into whichever the pointer is over.
 */
export function dropTarget(placed: PlacedColumns, slots: Slots, x: number, y: number): DropTarget | null {
  if (placed.rows.length === 0) return null;
  const row = placed.rows.find((candidate) => y < candidate.bottom + COLUMN_GAP) ?? placed.rows[placed.rows.length - 1]!;
  const at = placed.rows.indexOf(row);
  const into = (column: PlacedColumn): DropTarget => ({
    kind: "into",
    column: column.index,
    index: column.cards.filter((card) => card.top + card.height / 2 < y).length
  });
  if (slots.lefts.length === 1) return into(row.columns[0]!);
  const edge = Math.min(NEW_COLUMN_EDGE, slots.width / 4);
  for (const [slot, column] of row.columns.entries()) {
    if (x < column.left + edge) return { kind: "new", at: column.index, row: at, slot };
    if (x <= column.left + slots.width - edge) return into(column);
  }
  const last = row.columns[row.columns.length - 1]!;
  return { kind: "new", at: last.index + 1, row: at, slot: row.columns.length };
}

/** The columns once `key`, taken out of `columns`, lands at `target`, without the columns that are left empty. */
export function dropInto(columns: readonly (readonly string[])[], key: string, target: DropTarget): string[][] {
  const next = columns.map((keys) => [...keys]);
  if (target.kind === "into") next[target.column]!.splice(target.index, 0, key);
  else next.splice(target.at, 0, [key]);
  return next.filter((keys) => keys.length > 0);
}

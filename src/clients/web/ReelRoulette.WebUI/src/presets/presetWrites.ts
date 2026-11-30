import { namesEqualIgnoringCase } from "../text/names";
import type { PresetBase } from "./presetNames";

/** What a kind's presets hold: how two compare, and what the messages call it. */
export interface PresetHolding<R extends PresetBase> {
  /** What the presets hold, as a message names it. */
  readonly called: "filters" | "values";
  /** Whether two presets hold the same, as the active profile sees them. */
  same(a: R, b: R): boolean;
  /** `preset` holding what `from` holds. */
  withHeld(preset: R, from: R): R;
}

/** One preset write Apply sends, by id. A new preset's id is its temporary one until the server gives it its own. */
export type PresetWrite<R extends PresetBase = PresetBase> =
  | { kind: "delete"; id: string }
  | { kind: "rename"; id: string; name: string }
  /** Saves what the tab's version of the preset holds. */
  | { kind: "update"; id: string; preset: R }
  | { kind: "create"; id: string; name: string; preset: R }
  /** Sends the tab's order, with the ids the server gave its new presets. */
  | { kind: "reorder" };

/** Presets whose changes would have them take each other's names, or what they hold, by id, in the tab's order. */
export interface PresetLoop {
  kind: "names" | PresetHolding<PresetBase>["called"];
  ids: string[];
}

/** The writes that make the server's list the tab's, in order, or the loop that keeps any order from doing it. */
export type PresetWritePlan<R extends PresetBase = PresetBase> = { writes: PresetWrite<R>[]; loop: null } | { writes: null; loop: PresetLoop };

/**
 * Orders `changes` so each goes after every change that frees what it takes, or returns a loop of changes that wait on
 * each other, of any size, which no order can send. `frees(other, change)` says whether `other` gives up what `change`
 * takes.
 */
function orderAfterFreers<T>(changes: readonly T[], frees: (other: T, change: T) => boolean): { order: T[] } | { loop: T[] } {
  const order: T[] = [];
  const done = new Set<T>();
  const path: T[] = [];
  function visit(change: T): T[] | null {
    if (done.has(change)) {
      return null;
    }
    const at = path.indexOf(change);
    if (at >= 0) {
      return path.slice(at);
    }
    path.push(change);
    for (const other of changes) {
      if (other !== change && frees(other, change)) {
        const loop = visit(other);
        if (loop) {
          return loop;
        }
      }
    }
    path.pop();
    done.add(change);
    order.push(change);
    return null;
  }
  for (const change of changes) {
    const loop = visit(change);
    if (loop) {
      return { loop };
    }
  }
  return { order };
}

/**
 * Whether the tab reordered its presets: its order differs from the saved one with the tab's deletes taken out and its
 * new presets at the end, as the server would have them once Apply deletes and creates them.
 */
export function presetsReordered(saved: readonly PresetBase[], tab: readonly PresetBase[]): boolean {
  const savedIds = new Set(saved.map((row) => row.id));
  const tabIds = new Set(tab.map((row) => row.id));
  const expected = [...saved.filter((row) => tabIds.has(row.id)), ...tab.filter((row) => !savedIds.has(row.id))];
  return tab.some((row, index) => row.id !== expected[index]!.id);
}

/**
 * The writes that make the server's list, `saved` as the tab last took it, the tab's: deletes, then renames, then
 * updates, then new presets, in the tab's order, then one reorder while the order still differs. A rename goes after
 * the rename that gives up its name, ignoring case, and an update after the update that gives up what it holds, as the
 * server refuses a name another preset of the kind has, or a filter another has. Presets hold what `holding` sees, so in
 * a profile a filter preset that differs only in the conditions the profile hides isn't updated. Presets that would take
 * each other's names, or what they hold, in a loop can't be sent in any order: the walk that orders them finds the loop,
 * whatever its size, names first.
 */
export function planWrites<R extends PresetBase>(saved: readonly R[], tab: readonly R[], holding: PresetHolding<R>): PresetWritePlan<R> {
  const tabById = new Map(tab.map((row) => [row.id, row]));
  const savedById = new Map(saved.map((row) => [row.id, row]));
  const kept = tab.filter((row) => savedById.has(row.id));
  const inTabOrder = (rows: readonly R[]) => tab.filter((row) => rows.includes(row)).map((row) => row.id);

  const renames = kept.filter((row) => row.name !== savedById.get(row.id)!.name);
  const renameOrder = orderAfterFreers(renames, (other, rename) =>
    namesEqualIgnoringCase(savedById.get(other.id)!.name, rename.name)
  );
  if ("loop" in renameOrder) {
    return { writes: null, loop: { kind: "names", ids: inTabOrder(renameOrder.loop) } };
  }
  const updates = kept.filter((row) => !holding.same(row, savedById.get(row.id)!));
  const updateOrder = orderAfterFreers(updates, (other, update) => holding.same(savedById.get(other.id)!, update));
  if ("loop" in updateOrder) {
    return { writes: null, loop: { kind: holding.called, ids: inTabOrder(updateOrder.loop) } };
  }

  const writes: PresetWrite<R>[] = [
    ...saved.filter((row) => !tabById.has(row.id)).map((row): PresetWrite<R> => ({ kind: "delete", id: row.id })),
    ...renameOrder.order.map((row): PresetWrite<R> => ({ kind: "rename", id: row.id, name: row.name })),
    ...updateOrder.order.map((row): PresetWrite<R> => ({ kind: "update", id: row.id, preset: row })),
    ...tab
      .filter((row) => !savedById.has(row.id))
      .map((row): PresetWrite<R> => ({ kind: "create", id: row.id, name: row.name, preset: row }))
  ];
  if (presetsReordered(saved, tab)) {
    writes.push({ kind: "reorder" });
  }
  return { writes, loop: null };
}

/**
 * The tab's list once it takes `server`, a freshly loaded list, while it holds `tab` against `saved`, the list it last
 * took. Each preset the tab kept takes the server's name and what the server's holds, except a name, or what it holds,
 * that the tab changed, as `holding` sees it. The tab's deletes and new presets stay, and a preset another device
 * deleted leaves, with any change the tab made to it. The order is the server's, with the tab's new presets at the end,
 * unless the tab reordered, which keeps the tab's order, with the server's new presets at the end. With no changes in
 * the tab, it is the server's list.
 */
export function mergeLists<R extends PresetBase>(
  tab: readonly R[],
  saved: readonly R[],
  server: readonly R[],
  holding: PresetHolding<R>
): R[] {
  const savedById = new Map(saved.map((row) => [row.id, row]));
  const tabById = new Map(tab.map((row) => [row.id, row]));
  const serverById = new Map(server.map((row) => [row.id, row]));
  const merged = (row: R): R => {
    const mine = tabById.get(row.id);
    const was = savedById.get(row.id);
    if (!mine || !was) {
      return row;
    }
    const held = holding.same(mine, was) ? row : holding.withHeld(row, mine);
    return mine.name !== was.name ? { ...held, name: mine.name } : held;
  };
  const added = tab.filter((row) => !savedById.has(row.id));
  if (!presetsReordered(saved, tab)) {
    const deletedHere = (row: R) => savedById.has(row.id) && !tabById.has(row.id);
    return [...server.filter((row) => !deletedHere(row)).map(merged), ...added];
  }
  const ordered = tab
    .filter((row) => !savedById.has(row.id) || serverById.has(row.id))
    .map((row) => (savedById.has(row.id) ? merged(serverById.get(row.id)!) : row));
  const serverNew = server.filter((row) => !savedById.has(row.id) && !tabById.has(row.id));
  return [...ordered, ...serverNew];
}

/** Whether two preset lists are the same: in the same order, each with the same id and name, case counting, holding the same. */
export function sameLists<R extends PresetBase>(a: readonly R[], b: readonly R[], same: PresetHolding<R>["same"]): boolean {
  return (
    a.length === b.length &&
    a.every((row, index) => {
      const other = b[index]!;
      return row.id === other.id && row.name === other.name && same(row, other);
    })
  );
}

/** Names in quotes, as `"A" and "B"` or `"A", "B", and "C"`. */
function quotedNames(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length <= 2 ? quoted.join(" and ") : `${quoted.slice(0, -1).join(", ")}, and ${quoted.at(-1)}`;
}

/**
 * Why a loop of presets blocks Apply, naming each preset in it, in the tab's order, and its log line, which leaves
 * their names out.
 */
export function presetLoopReason(loop: PresetLoop, presets: readonly PresetBase[]): { text: string; logText: string } {
  const names = loop.ids.map((id) => presets.find((row) => row.id === id)?.name ?? id);
  const other = { names: "another name", filters: "another filter", values: "other values" }[loop.kind];
  const finish = loop.kind === "names" ? "rename it" : "update it";
  return {
    text: `Presets ${quotedNames(names)} would take each other's ${loop.kind}. Apply in two steps: give one of them ${other}, apply, then ${finish}.`,
    logText: `Presets would take each other's ${loop.kind}. Apply in two steps.`
  };
}

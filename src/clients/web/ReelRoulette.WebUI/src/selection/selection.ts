import { computed, signal, type ReadonlySignal } from "@preact/signals";

/**
 * A selection of what a list shows, by id, such as the Library tab's items or the Tags tab's tags, with the one
 * Shift+click adds a range from. Selection is on while anything is picked, so taking out the last one ends it.
 */
export interface Selection {
  /** Selection is on. */
  readonly active: ReadonlySignal<boolean>;
  /** How many are picked. */
  readonly count: ReadonlySignal<number>;
  /** Changes with every change to what is picked, for what shows it. */
  readonly version: ReadonlySignal<number>;
  has(id: string): boolean;
  /** The ids picked. */
  ids(): string[];
  /** Picks `id`, or takes it out when it is picked, and starts a range from it. */
  toggle(id: string): void;
  /**
   * Picks only `id`, taking out every other one in the same change, so what follows the selection never sees it end,
   * and starts a range from it.
   */
  only(id: string): void;
  /**
   * Picks every one of `order` from where the last range started to `id`, or only `id` when that one isn't in `order`
   * or there is none, and starts the next range from `id`.
   */
  addRange(id: string, order: readonly string[]): void;
  /** Picks every one of `ids`, leaving where a range starts. */
  addAll(ids: readonly string[]): void;
  /** Takes out every one of `ids`, as when they are deleted. */
  remove(ids: readonly string[]): void;
  /** Ends selection, taking out every one. */
  clear(): void;
}

export function createSelection(): Selection {
  const picked = new Set<string>();
  const version = signal(0);
  const active = signal(false);
  const count = computed(() => {
    version.value;
    return picked.size;
  });
  let anchor: string | null = null;

  function changed(): void {
    if (picked.size === 0) {
      anchor = null;
    }
    active.value = picked.size > 0;
    version.value++;
  }

  return {
    active,
    count,
    version,
    has: (id) => picked.has(id),
    ids: () => [...picked],

    toggle(id) {
      if (!picked.delete(id)) {
        picked.add(id);
      }
      anchor = id;
      changed();
    },

    only(id) {
      picked.clear();
      picked.add(id);
      anchor = id;
      changed();
    },

    addRange(id, order) {
      const from = anchor === null ? -1 : order.indexOf(anchor);
      const to = order.indexOf(id);
      if (from >= 0 && to >= 0) {
        for (let index = Math.min(from, to); index <= Math.max(from, to); index++) {
          picked.add(order[index]!);
        }
      } else {
        picked.add(id);
      }
      anchor = id;
      changed();
    },

    addAll(ids) {
      for (const id of ids) {
        picked.add(id);
      }
      changed();
    },

    remove(ids) {
      const before = picked.size;
      for (const id of ids) {
        picked.delete(id);
      }
      if (picked.size !== before) {
        changed();
      }
    },

    clear() {
      if (picked.size > 0) {
        picked.clear();
        changed();
      }
    }
  };
}

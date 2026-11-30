import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { requestFailure, requestWithNotice, UnauthorizedError } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import { currentRandomPickRequest } from "../playback/randomPick";
import { createCoalescedRefresh } from "../stats/coalescedRefresh";
import type { StatsCard } from "../stats/statsModel";
import type { AppApi } from "../state/appApi";
import type { AppStore, RandomCycle } from "../state/appStore";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { heldBackText } from "../state/lastingStates";
import type { ServerConnection } from "../state/serverConnection";
import type { TagCatalog } from "../tags/tagCatalog";
import type { components } from "../types/openapi.generated";
import type { FieldProblem } from "../validation/fieldValidation";
import { byCategoryProblem, spreadCategories, type RandomOptions } from "./randomOptions";

/** What the cycle card shows: nothing, a message in place of its cards, or its cards. */
export type CycleCardView =
  | { kind: "none" }
  | { kind: "message"; text: string }
  | { kind: "cards"; cards: StatsCard[] };

/** What By category lists: nothing before the catalog loads, why it couldn't load, or the categories with tags. */
export type CategoryListView =
  | { kind: "none" }
  | { kind: "failed"; text: string }
  | { kind: "list"; categories: { id: string; name: string; chosen: boolean }[] };

export interface RandomizationTabView {
  cycle: CycleCardView;
  categories: CategoryListView;
  /** By category's problem: on with no category chosen. */
  byCategoryProblem: FieldProblem | null;
  /** Why Reset now is disabled, its tooltip, or null while it can reset. */
  resetBlockedReason: string | null;
}

/**
 * The panel's Randomization tab's options, which wait for its Apply, and its cycle card, which shows the profile's
 * Shuffle cycle from each pick's answer, with the options as the profile keeps them. Showing the tab reads the cycle
 * once, and so do Reset now, Apply, the profile's values arriving, the server becoming ready or asking for a resync, and
 * a pick or a reset on any device on the profile, while it shows. It loads the tag catalog for By
 * category's list when none has loaded, as it shows and when the server becomes ready or asks for a resync. Nothing
 * loads before the page holds the profile's values, while the server fails the compatibility check, runs without a
 * library, or asks for pairing, nor once the connection stops, as when the page closes. The cycle card's open state is
 * kept on this device, open until it is closed.
 */
export interface RandomizationTab {
  readonly view: ReadonlySignal<RandomizationTabView>;
  readonly cycleOpen: ReadonlySignal<boolean>;
  /** The tab shows: it reads the cycle and loads the tag catalog when none has loaded. */
  open(): void;
  /** The tab hides. */
  close(): void;
  /** Changes some of the options, until Apply. */
  setOptions(change: Partial<RandomOptions>): void;
  /** Chooses or unchooses a category for By category, by its id. */
  setCategoryChosen(categoryId: string, chosen: boolean): void;
  /** Opens or closes the cycle card, which this device remembers. */
  setCycleOpen(open: boolean): void;
  /** Starts the profile's shuffle cycle over on the server, then reads it again. */
  reset(): Promise<void>;
  /** Reads the cycle again while the tab shows, as once Apply has saved the options. */
  readCycle(): void;
}

export interface RandomizationTabOptions {
  store: AppStore;
  api: Pick<AppApi, "post" | "postJson">;
  connection: Pick<ServerConnection, "on">;
  /** The tag catalog the tabs share, whose categories By category lists. */
  tagCatalog: TagCatalog;
  /** The notice a failed reset shows. */
  dialogs: Pick<Dialogs, "notice">;
  /** The popup that says Reset now cleared the memory. */
  notifications: Pick<Notifications, "notify">;
  /** Where this device remembers whether the cycle card is open. */
  device: DeviceStore;
}

const CYCLE_OPEN_KEY = "randomization.cycleOpen";

/** By category's element, which an action its problem holds moves to. */
export const BY_CATEGORY_ID = "randomization-by-category";

/** Reset now's tooltip while the server fails the compatibility check. */
export const RESET_INCOMPATIBLE_REASON = "Cannot reset: server compatibility check failed.";
/** Reset now's tooltip while the server runs without a library. */
export const RESET_NO_LIBRARY_REASON = "Cannot reset: the server is running without a library.";
/** Reset now's tooltip while the server asks for pairing. */
export const RESET_PAIRING_REASON = "Cannot reset: this device isn't paired.";

/** The cycle card's cards: Picked this cycle, Eligible now, and Remaining. */
export function cycleCards(cycle: RandomCycle): StatsCard[] {
  return [
    { label: "Picked this cycle", value: cycle.picked.toLocaleString() },
    { label: "Eligible now", value: cycle.eligible.toLocaleString() },
    { label: "Remaining", value: cycle.remaining.toLocaleString() }
  ];
}

export function createRandomizationTab(options: RandomizationTabOptions): RandomizationTab {
  const { store, api, connection, tagCatalog, dialogs, notifications, device } = options;
  const isOpen = signal(false);
  const cycleOpen = signal(device.read(CYCLE_OPEN_KEY, true, isBoolean));
  /** Why the last cycle read failed, until new numbers come. */
  const cycleFailure = signal<string | null>(null);
  /** Why the tag catalog couldn't load, until it loads. */
  const catalogFailure = signal<string | null>(null);
  /** The connection has stopped, as when the page closes, so nothing loads. */
  let stopped = false;
  /** Counts the reads sent and the profile switches, so an answer that comes after another of either is dropped. */
  let cycleReads = 0;

  const view = computed<RandomizationTabView>(() => {
    const randomOptions = store.randomOptionsHeld.value;
    const held = heldBackText(store);
    const pairing = store.pairingRequired.value;
    const cycle = store.randomCycle.value;
    let cycleView: CycleCardView = { kind: "none" };
    if (pairing) {
      cycleView = { kind: "none" };
    } else if (held !== null) {
      cycleView = { kind: "message", text: held };
    } else if (cycleFailure.value !== null) {
      cycleView = { kind: "message", text: cycleFailure.value };
    } else if (cycle) {
      cycleView = { kind: "cards", cards: cycleCards(cycle) };
    }

    const listed = spreadCategories(tagCatalog.catalog.value, store.profileHidden.value);
    const categories: CategoryListView = listed
      ? { kind: "list", categories: listed.map((category) => ({ ...category, chosen: randomOptions.spreadCategoryIds.includes(category.id) })) }
      : catalogFailure.value !== null
        ? { kind: "failed", text: catalogFailure.value }
        : { kind: "none" };

    const resetBlockedReason = store.compatibilityBlocked.value
      ? RESET_INCOMPATIBLE_REASON
      : store.noLibrary.value
        ? RESET_NO_LIBRARY_REASON
        : pairing
          ? RESET_PAIRING_REASON
          : null;

    return { cycle: cycleView, categories, byCategoryProblem: byCategoryProblem(randomOptions, listed), resetBlockedReason };
  });

  function canLoad(): boolean {
    return !stopped && isOpen.peek() && store.profileReady.peek() && !store.heldBack.peek() && !store.pairingRequired.peek();
  }

  async function loadCycle(): Promise<void> {
    if (!canLoad()) {
      return;
    }
    const read = ++cycleReads;
    try {
      const cycle = (await api.postJson("/api/random/cycle", currentRandomPickRequest(store))) as RandomCycle;
      if (read === cycleReads) {
        store.randomCycle.value = cycle;
      }
    } catch (error) {
      // A 401's pairing prompt is the only thing to act on.
      if (error instanceof UnauthorizedError || read !== cycleReads) {
        return;
      }
      const { text, logText } = requestFailure("Shuffle cycle load failed", error);
      cycleFailure.value = text;
      store.relayStatus(logText);
    }
  }

  async function loadCatalog(): Promise<void> {
    if (!canLoad() || tagCatalog.catalog.peek()) {
      return;
    }
    try {
      await tagCatalog.ensureLoaded();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return;
      }
      const { text, logText } = requestFailure("Tag load failed", error);
      catalogFailure.value = text;
      store.relayStatus(logText);
    }
  }

  // New numbers, from a pick's answer or a cycle read, replace a failed read's message.
  store.randomCycle.subscribe(() => {
    cycleFailure.value = null;
  });
  tagCatalog.catalog.subscribe((catalog) => {
    if (catalog) {
      catalogFailure.value = null;
    }
  });
  /** Reads the cycle and loads the tag catalog again, which comes to nothing while the tab is hidden. */
  function reload(): void {
    void loadCycle();
    void loadCatalog();
  }
  store.pairingRequired.subscribe((required) => {
    if (!required) {
      reload();
    }
  });
  // Once the server becomes ready, or asks for a resync, as after it restarts, this page may have missed picks and
  // resets on other devices, and it has dropped the tag catalog, so a tab that shows needs new numbers and tags.
  connection.on("serverReady", reload);
  connection.on("resyncRequired", reload);
  store.on("profileRead", reload);
  // The cycle is the active profile's, and counts its eligible files, so another profile has its own, and a change to
  // what it shows, its sources or the tags and categories it hides, has new numbers. A switch can also be the first time
  // the page holds a profile's values, so the tags may not have loaded.
  store.on("profileSwitched", () => {
    cycleReads += 1;
    store.randomCycle.value = null;
    reload();
  });
  store.on("profileViewChanged", () => void loadCycle());
  // Every pick and reset on the profile, this page's too, since tabs in one browser share its client id. The numbers
  // depend on this page's own filter and options, so it reads its own, a burst of events sharing one read.
  const cycleEvents = createCoalescedRefresh(loadCycle);
  connection.on("randomCycleChanged", (payload) => {
    if (canLoad() && payload?.profileId === store.activeProfileId.peek()) {
      void cycleEvents.request();
    }
  });
  connection.on("stopped", () => {
    stopped = true;
  });

  return {
    view,
    cycleOpen,
    open() {
      isOpen.value = true;
      void loadCycle();
      void loadCatalog();
    },
    close() {
      isOpen.value = false;
    },
    setOptions(change) {
      store.setRandomOptions({ ...store.randomOptionsHeld.peek(), ...change });
    },
    setCategoryChosen(categoryId, chosen) {
      const ids = store.randomOptionsHeld.peek().spreadCategoryIds.filter((id) => id !== categoryId);
      // One order however they were chosen, so the same choice compares as the same.
      store.setRandomOptions({ ...store.randomOptionsHeld.peek(), spreadCategoryIds: (chosen ? [...ids, categoryId] : ids).sort() });
    },
    setCycleOpen(open) {
      if (open === cycleOpen.peek()) {
        return;
      }
      cycleOpen.value = open;
      device.write(CYCLE_OPEN_KEY, open);
    },
    async reset() {
      if (view.peek().resetBlockedReason !== null) {
        return;
      }
      const reset = await requestWithNotice(dialogs, "Shuffle reset failed", () =>
        api.post("/api/random/reset", { profileId: store.activeProfileId.peek() } satisfies components["schemas"]["RandomResetRequest"])
      );
      if (reset) {
        notifications.notify({ kind: "actions", text: "Shuffle memory cleared.", key: "shuffle" });
        void loadCycle();
      }
    },
    readCycle: () => void loadCycle()
  };
}

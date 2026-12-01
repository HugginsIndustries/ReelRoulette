import { UnauthorizedError } from "../api/serverRequest";
import type { FilterSource } from "../filter/filterDialogModel";
import { failureLine } from "../logging/relayLogLines";
import type { AppApi } from "./appApi";
import type { AppStore } from "./appStore";
import { createCoalescedRefresh } from "./coalescedRefresh";
import type { ServerConnection } from "./serverConnection";

/**
 * The media sources, every one the server lists, those turned off included, which the Filter tab, the Library tab's
 * Filters line, the kept-source notice, and Add Profile and Edit Profile's Sources read from the store.
 */
export interface SourceList {
  /**
   * Loads `GET /api/sources` into `store.sources` and answers the list. A load under way is shared rather than sent
   * again. A failure throws, as the request's failures do, so each caller says so its own way.
   */
  load(): Promise<FilterSource[]>;
  /** Whether a load is under way. */
  loading(): boolean;
}

export function createSourceList({
  store,
  api,
  connection
}: {
  store: Pick<AppStore, "sources">;
  api: Pick<AppApi, "getJson" | "relayLog">;
  connection: Pick<ServerConnection, "on">;
}): SourceList {
  let load: Promise<FilterSource[]> | null = null;
  const list: SourceList = {
    load() {
      load ??= (async () => {
        try {
          const sources = await api.getJson("/api/sources");
          const listed: FilterSource[] = Array.isArray(sources) ? sources : [];
          store.sources.value = listed;
          return listed;
        } finally {
          load = null;
        }
      })();
      return load;
    },
    loading() {
      return load !== null;
    }
  };

  /** Loads the list again for a burst of events, once it has loaded or while it loads; until then a reader loads it. */
  async function loadForEvents(): Promise<void> {
    if (store.sources.peek() === null && load === null) {
      return;
    }
    try {
      await list.load();
    } catch (error) {
      // The store keeps the list it had; a 401's pairing prompt is its only signal.
      if (!(error instanceof UnauthorizedError)) {
        void api.relayLog("warn", failureLine("sources=event-load-failed", error));
      }
    }
  }
  const eventLoads = createCoalescedRefresh(connection, loadForEvents);
  const requestEventLoad = () => void eventLoads.request();
  // A source added, updated, removed, enabled, or disabled, or a resync, which may have missed one, changes the list, so
  // whatever reads it, such as an open Edit Profile's Sources, follows.
  connection.on("sourceAdded", requestEventLoad);
  connection.on("sourceUpdated", requestEventLoad);
  connection.on("sourceRemoved", requestEventLoad);
  connection.on("sourceStateChanged", requestEventLoad);
  connection.on("resyncRequired", requestEventLoad);

  return list;
}

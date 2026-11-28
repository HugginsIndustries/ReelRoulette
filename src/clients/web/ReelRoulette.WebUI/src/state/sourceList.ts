import type { FilterSource } from "../filter/filterDialogModel";
import type { AppApi } from "./appApi";
import type { AppStore } from "./appStore";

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

export function createSourceList({ store, api }: { store: Pick<AppStore, "sources">; api: Pick<AppApi, "getJson"> }): SourceList {
  let load: Promise<FilterSource[]> | null = null;
  return {
    load() {
      load ??= (async () => {
        try {
          const sources = await api.getJson("/api/sources");
          const list: FilterSource[] = Array.isArray(sources) ? sources : [];
          store.sources.value = list;
          return list;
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
}

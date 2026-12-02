import { effect, signal, type ReadonlySignal, type Signal } from "@preact/signals";
import type { AppApi } from "../state/appApi";
import type { ServerConnection } from "../state/serverConnection";
import type { TagEditorModel } from "./tagEditorModel";

/**
 * The tag catalog: its categories and its tags, each with the id of its category, empty for none, as
 * `POST /api/tag-editor/model` answers it and `tagCatalogChanged` sends it.
 */
export type TagCatalogSnapshot = Pick<TagEditorModel, "categories" | "tags">;

/**
 * The tag catalog as the server last gave it, shared by the tabs that show it: the Tags and Filter tabs give it each
 * catalog they load, and a catalog change from any client brings the new one, so the Info tab orders a file's tags
 * without loading the catalog again. A resync drops it, since a change may have been missed.
 */
export interface TagCatalog {
  /** The catalog, or null before one has loaded. */
  readonly catalog: ReadonlySignal<TagCatalogSnapshot | null>;
  /** Takes a catalog a tab loaded, or a catalog change brought. */
  take(model: TagCatalogSnapshot): void;
  /** Loads the catalog when none has loaded since the page started or the last resync. */
  ensureLoaded(): Promise<void>;
  /**
   * Loads the catalog afresh, as a tab that shows it does, sharing a load already on its way, takes it, and answers it as
   * the server gave it.
   */
  load(): Promise<TagEditorModel>;
}

export interface TagCatalogOptions {
  api: Pick<AppApi, "postJson">;
  connection: Pick<ServerConnection, "on">;
  /** Where the catalog is kept: the store's, so what the active profile hides can place tags in their categories. */
  catalog?: Signal<TagCatalogSnapshot | null>;
  /**
   * Whether something needs the catalog now, without a tab asking for it: the active profile hides a category, whose
   * tags only the catalog places. While it does, the catalog loads whenever none has loaded, as after a resync drops it.
   */
  needed?: ReadonlySignal<boolean>;
}

export function createTagCatalog(options: TagCatalogOptions): TagCatalog {
  const { api, connection } = options;
  const catalog = options.catalog ?? signal<TagCatalogSnapshot | null>(null);
  let loading: Promise<TagEditorModel> | null = null;

  function take(model: TagCatalogSnapshot): void {
    catalog.value = { categories: model.categories, tags: model.tags };
  }

  connection.on("tagCatalogChanged", take);
  connection.on("resyncRequired", () => {
    catalog.value = null;
  });

  function load(): Promise<TagEditorModel> {
    loading ??= api
      .postJson("/api/tag-editor/model", { itemIds: [] })
      .then((model) => {
        take(model);
        return model;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  function ensureLoaded(): Promise<void> {
    return catalog.peek() ? Promise.resolve() : load().then(() => undefined);
  }

  // A load that fails leaves the catalog to the next tab that loads it, or the next change that needs it.
  effect(() => {
    if (options.needed?.value && !catalog.value) {
      ensureLoaded().catch(() => undefined);
    }
  });

  return { catalog, take, ensureLoaded, load };
}

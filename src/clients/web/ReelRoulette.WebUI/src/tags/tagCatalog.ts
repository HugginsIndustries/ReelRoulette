import { effect, signal, type ReadonlySignal, type Signal } from "@preact/signals";
import type { AppApi } from "../state/appApi";
import type { ServerConnection } from "../state/serverConnection";
import { UnauthorizedError } from "../api/serverRequest";
import { failureLine } from "../logging/relayLogLines";
import { categoryFold } from "../profiles/profileVisibility";
import { compareTagNames } from "../library/tagNameOrder";
import { bySortOrderThenName, type TagEditorModel } from "./tagEditorModel";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_ID, UNCATEGORIZED_CATEGORY_NAME } from "./uncategorized";

/**
 * The tag catalog: its categories and its tags, each with the id of its category, empty for none, as
 * `POST /api/tag-editor/model` answers it and `tagCatalogChanged` sends it.
 */
export type TagCatalogSnapshot = Pick<TagEditorModel, "categories" | "tags">;

/** A tag of the catalog: its id, its name, and the id of its category. */
export type CatalogTagSnapshot = TagCatalogSnapshot["tags"][number];

/** The catalog's tags by id, none without a catalog. */
export function tagsById(catalog: TagCatalogSnapshot | null | undefined): ReadonlyMap<string, CatalogTagSnapshot> {
  return new Map((catalog?.tags ?? []).map((tag) => [tag.id, tag]));
}

/**
 * The catalog's tags of these ids, in their order, each once, leaving out an id the catalog lacks, such as a tag
 * another device deleted, which has no name to show.
 */
export function catalogTagsOf(ids: readonly string[], byId: ReadonlyMap<string, CatalogTagSnapshot>): CatalogTagSnapshot[] {
  const tags: CatalogTagSnapshot[] = [];
  for (const id of new Set(ids)) {
    const tag = byId.get(id);
    if (tag) {
      tags.push(tag);
    }
  }
  return tags;
}

/** A category's heading in a list grouped by category, and what the list holds of it, in name order. */
export interface CategoryGroup<T> {
  category: { id: string; name: string };
  items: T[];
}

/**
 * `items` under the catalog's categories, `categories`, as the Tags tab shows tags, which every list of tags by
 * category follows: each item under the category `placeOf` gives it, ignoring case, and in name order there; the
 * categories by saved sort order, then name, with Uncategorized always last, whatever sort order the server gives it.
 * An item without a category, or with one `categories` lacks, goes under Uncategorized. A category without items is
 * left out, unless `withEmpty`, which lists every category, Uncategorized included.
 */
export function groupByCategory<T>(
  categories: readonly { id: string; name: string; sortOrder?: number | null }[],
  items: readonly T[],
  placeOf: (item: T) => { categoryId: string; name: string },
  options: { withEmpty?: boolean } = {}
): CategoryGroup<T>[] {
  const ordered = categories.filter((category) => !isUncategorizedCategoryId(category.id)).sort(bySortOrderThenName);
  const known = new Set(ordered.map((category) => categoryFold(category.id)));
  const held = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => compareTagNames(placeOf(a).name, placeOf(b).name))) {
    const fold = categoryFold(placeOf(item).categoryId);
    const key = known.has(fold) ? fold : UNCATEGORIZED_CATEGORY_ID;
    const group = held.get(key);
    if (group) {
      group.push(item);
    } else {
      held.set(key, [item]);
    }
  }
  return [...ordered, { id: UNCATEGORIZED_CATEGORY_ID, name: UNCATEGORIZED_CATEGORY_NAME }].flatMap((category) => {
    const placed = held.get(categoryFold(category.id)) ?? [];
    return placed.length > 0 || options.withEmpty ? [{ category: { id: category.id, name: category.name }, items: placed }] : [];
  });
}

/**
 * The tag catalog as the server last gave it, shared by the tabs that show it: the Tags and Filter tabs give it each
 * catalog they load, and a catalog change from any client brings the new one, so the Info tab, Auto Tag, and duplicate
 * review name the tags items hold by id without loading it again. A resync drops it, since a change may have been
 * missed, and the next that needs it loads it again.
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
  /**
   * Gives `listener` the catalog the server has after each resync, which may have missed a tag's or category's delete
   * or merge, so what holds their ids can drop those the catalog lacks. It comes once the presets reload the resync
   * asked for has ended, loaded or not, so the applied preset follows a missed merge first, and it takes a catalog
   * loaded since the resync, or loads one.
   */
  onResynced(listener: (catalog: TagCatalogSnapshot) => void): void;
}

export interface TagCatalogOptions {
  api: Pick<AppApi, "postJson" | "relayLog">;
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
  const resyncListeners: ((catalog: TagCatalogSnapshot) => void)[] = [];
  connection.on("resyncRequired", () => {
    catalog.value = null;
  });
  // The presets reload after a resync, and the active preset follows its new filter only while the applied filter is
  // its old one, so what drops a missed delete's or merge's ids waits for that reload to end. A catalog load that fails
  // sends nothing; a 401 has sent its own line.
  connection.on("resyncPresetsEnded", () => {
    const current = catalog.peek();
    (current ? Promise.resolve(current) : load()).then(
      (loaded) => resyncListeners.forEach((listener) => listener({ categories: loaded.categories, tags: loaded.tags })),
      (error: unknown) => {
        if (!(error instanceof UnauthorizedError)) {
          void api.relayLog("warn", failureLine("tags=resync-load-failed", error));
        }
      }
    );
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

  return {
    catalog,
    take,
    ensureLoaded,
    load,
    onResynced(listener) {
      resyncListeners.push(listener);
    }
  };
}

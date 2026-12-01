import type { FilterState } from "../filter/filterStateModel";
import { moveEntry } from "../reorder/reorder";
import { UNCATEGORIZED_CATEGORY_ID } from "../tags/uncategorized";
import type { components } from "../types/openapi.generated";
import type { Profile } from "./profileModel";

/** What a profile added later would hide, as `GET /api/profiles` and `profilesChanged` give it. */
export type NewProfiles = components["schemas"]["NewProfilesResponse"];

/** `POST /api/profiles/visibility`: the changes to make, in one write. */
export type SetVisibilityRequest = components["schemas"]["SetVisibilityRequest"];

/** One of its changes: whether new profiles show a tag, category, or preset, and which profiles do. */
export type VisibilityChange = components["schemas"]["VisibilityChange"];

/** What Show in and the creation question choose for: a tag, by name, or a category or preset, by id. */
export type VisibilityKind = VisibilityChange["kind"];

/** A tag in the catalog, with the id of its category, empty for none. */
interface CatalogTagLike {
  name: string;
  categoryId: string;
}

/**
 * What the active profile hides, as its own visibility lists say and the tag catalog places its tags. A tag hides with
 * its category. The default profile, and a profile that hides nothing, read as null: they show everything.
 */
export interface ProfileHidden {
  /** The tags hidden by their own visibility, by their name trimmed and lower-cased. */
  readonly ownTags: ReadonlySet<string>;
  /** Every tag the profile hides: its own hidden tags and the catalog's tags in a hidden category, keyed the same way. */
  readonly tags: ReadonlySet<string>;
  /** The categories it hides, by id lower-cased, Uncategorized as "uncategorized". */
  readonly categories: ReadonlySet<string>;
  readonly presets: ReadonlySet<string>;
}

/** A tag's name as visibility compares it: trimmed, ignoring case, as the server folds it. */
export function tagFold(name: unknown): string {
  return String(name ?? "").trim().toLowerCase();
}

/** A category's id as visibility compares it: ignoring case, with no id read as Uncategorized's. */
export function categoryFold(id: unknown): string {
  const key = String(id ?? "").trim().toLowerCase();
  return key === "" ? UNCATEGORIZED_CATEGORY_ID : key;
}

/**
 * The catalog's tags, each once, by its first entry, which places it in its category, as the server reads the catalog.
 */
export function placedTags<T extends CatalogTagLike>(catalogTags: readonly T[]): T[] {
  const placed = new Map<string, T>();
  for (const tag of catalogTags) {
    if (!placed.has(tagFold(tag.name))) {
      placed.set(tagFold(tag.name), tag);
    }
  }
  return [...placed.values()];
}

/**
 * What `profile` hides, given the catalog's tags, which place each tag in its category: a tag's category is its first
 * catalog entry's, as the server reads it. Null for the default profile and for one that hides nothing.
 */
export function hiddenInProfile(profile: Profile | null, catalogTags: readonly CatalogTagLike[] | null | undefined): ProfileHidden | null {
  if (!profile || profile.isDefault) {
    return null;
  }
  if (profile.hiddenTags.length === 0 && profile.hiddenCategoryIds.length === 0 && profile.hiddenPresetIds.length === 0) {
    return null;
  }
  const ownTags = new Set(profile.hiddenTags.map(tagFold));
  const categories = new Set(profile.hiddenCategoryIds.map(categoryFold));
  const tags = new Set(ownTags);
  for (const tag of placedTags(catalogTags ?? [])) {
    if (categories.has(categoryFold(tag.categoryId))) {
      tags.add(tagFold(tag.name));
    }
  }
  return { ownTags, tags, categories, presets: new Set(profile.hiddenPresetIds) };
}

/** Whether a profile hiding `hidden` shows the category with `id`. */
export function showsCategory(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.categories.has(categoryFold(id));
}

/**
 * Whether a profile hiding `hidden` shows the tag `name` in the category with `categoryId`: neither the tag itself nor
 * its category is hidden. For a list whose tags carry their category, such as the Tags tab's.
 */
export function showsTagIn(hidden: ProfileHidden | null, name: string, categoryId: string): boolean {
  return !hidden || (!hidden.ownTags.has(tagFold(name)) && !hidden.categories.has(categoryFold(categoryId)));
}

/** Whether a profile hiding `hidden` shows the tag `name`, placed in its category by the catalog, as an item's tags are. */
export function showsTag(hidden: ProfileHidden | null, name: string): boolean {
  return !hidden || !hidden.tags.has(tagFold(name));
}

export function showsPreset(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.presets.has(id);
}

/** The catalog a profile hiding `hidden` shows: its shown categories, each with only the tags it shows. */
export function shownCatalog<C extends { id: string }, T extends CatalogTagLike>(
  catalog: { categories: readonly C[]; tags: readonly T[] },
  hidden: ProfileHidden | null
): { categories: C[]; tags: T[] } {
  if (!hidden) {
    return { categories: [...catalog.categories], tags: [...catalog.tags] };
  }
  return {
    categories: catalog.categories.filter((category) => showsCategory(hidden, category.id)),
    tags: catalog.tags.filter((tag) => showsTagIn(hidden, tag.name, tag.categoryId))
  };
}

/**
 * A filter as a profile hiding `hidden` reads it: without its selected and excluded tags that the profile hides,
 * itself or through their category, and without the match modes of the categories it hides. A tag the catalog doesn't
 * have stays, and so do the global match mode and the sources, since dropping a hidden source's id would turn a list
 * of only hidden sources into every source. Gives back the same filter when the profile hides no tag. Locked to
 * shared/fixtures/profile-filter-projection.json, as Core's ProfileFilterProjection is.
 */
export function projectFilter(filter: FilterState, hidden: ProfileHidden | null): FilterState {
  if (!hidden || (hidden.tags.size === 0 && hidden.categories.size === 0)) {
    return filter;
  }
  const shown = (tag: string) => !tag.trim() || !hidden.tags.has(tagFold(tag));
  const modes = filter.categoryLocalMatchModes;
  const keptModes = modes ? Object.entries(modes).filter(([id]) => !hidden.categories.has(id.trim().toLowerCase())) : [];
  return {
    ...filter,
    selectedTags: filter.selectedTags.filter(shown),
    excludedTags: filter.excludedTags.filter(shown),
    categoryLocalMatchModes: keptModes.length > 0 ? Object.fromEntries(keptModes) : null
  };
}

/** Stands for a source list that names none of the profile's sources, which matches nothing, unlike every source. */
const NO_SHOWN_SOURCE = "\u0000none";

/**
 * A filter as a profile compares it, for the "modified" marker and the preset matches: projected as `projectFilter`
 * says, and with its sources cut to the profile's own, `shownSources`, a list naming all of them reading as every
 * source. Never applied: the server keeps the sources it hides as their own condition.
 */
export function filterAsSeen(filter: FilterState, hidden: ProfileHidden | null, shownSources: ReadonlySet<string> | null): FilterState {
  const projected = projectFilter(filter, hidden);
  if (shownSources === null || projected.includedSourceIds.length === 0) {
    return projected;
  }
  const named = [...new Set(projected.includedSourceIds.map((id) => id.toLowerCase()).filter((id) => shownSources.has(id)))];
  const includedSourceIds = named.length === 0 ? [NO_SHOWN_SOURCE] : named.length === shownSources.size ? [] : named;
  return { ...projected, includedSourceIds };
}

/**
 * The full order once the visible entry at `from` is dragged to `to`, both counted among `visible`: only the dragged
 * entry moves, right before the visible entry it was dropped in front of, or right after the last visible entry when
 * dropped at the end, and every other entry, hidden ones included, keeps its order.
 */
export function moveInFullOrder(full: readonly string[], visible: readonly string[], from: number, to: number): string[] {
  const dragged = visible[from];
  if (dragged === undefined || to < 0 || to >= visible.length || to === from) {
    return [...full];
  }
  const moved = moveEntry(visible, from, to);
  const rest = full.filter((key) => key !== dragged);
  const next = moved[to + 1];
  const at = next === undefined ? rest.indexOf(moved[to - 1]!) + 1 : rest.indexOf(next);
  rest.splice(at, 0, dragged);
  return rest;
}

/**
 * Show in's choice for a tag, category, or preset: whether profiles added later show it, and which profiles besides
 * the default one show it.
 */
export interface ShowInChoice {
  showsInNewProfiles: boolean;
  /** The profiles besides the default one that show it, by id. */
  profileIds: string[];
}

/** What a press on one of Show in's checkboxes changes in a choice. */
export type ShowInPress = (choice: ShowInChoice) => ShowInChoice;

function hiddenList(kind: VisibilityKind, lists: { hiddenTags: string[]; hiddenCategoryIds: string[]; hiddenPresetIds: string[] }, id: string): boolean {
  if (kind === "tag") {
    return lists.hiddenTags.some((name) => tagFold(name) === tagFold(id));
  }
  if (kind === "category") {
    return lists.hiddenCategoryIds.some((each) => categoryFold(each) === categoryFold(id));
  }
  return lists.hiddenPresetIds.includes(id);
}

/**
 * Show in's choice as the profile list has it: each profile besides the default one that doesn't hide it by its own
 * visibility, and profiles added later unless they would hide it.
 */
export function showInChoiceOf(kind: VisibilityKind, id: string, profiles: readonly Profile[], newProfiles: NewProfiles | null): ShowInChoice {
  return {
    showsInNewProfiles: !newProfiles || !hiddenList(kind, newProfiles, id),
    profileIds: profiles.filter((profile) => !profile.isDefault && !hiddenList(kind, profile, id)).map((profile) => profile.id)
  };
}

/**
 * Show in's choice for one created with the creation question's answer: "Only this profile", `onlyProfileId`, shows it
 * in that profile, besides the default one, and "All profiles", null, in every profile, those added later included.
 */
export function creationShowIn(onlyProfileId: string | null, profiles: readonly Profile[]): ShowInChoice {
  const others = profiles.filter((profile) => !profile.isDefault).map((profile) => profile.id);
  return onlyProfileId === null
    ? { showsInNewProfiles: true, profileIds: others }
    : { showsInNewProfiles: false, profileIds: others.filter((id) => id === onlyProfileId) };
}

/**
 * Whether a Show in choice shows it in `profile`, the active one: the default profile shows everything, and so does no
 * profile before the list has loaded.
 */
export function showInIncludes(choice: ShowInChoice, profile: Profile | null): boolean {
  return !profile || profile.isDefault || choice.profileIds.includes(profile.id);
}

/**
 * Whether a tag, category, or preset shows in `profile`, the active one: as its Show in held for Save says, while one
 * is held, and otherwise as what the profile hides says, `shownByProfile`.
 */
export function shownWithHeld(held: ShowInChoice | undefined, profile: Profile | null, shownByProfile: boolean): boolean {
  return held ? showInIncludes(held, profile) : shownByProfile;
}

/**
 * The Show in choice a tag, category, or preset has without one held for it: a saved one's, as the profile list has
 * it, or for one not saved yet, the one its creation question's answer, `onlyProfileId`, gives.
 */
export function startingShowIn(
  kind: VisibilityKind,
  saved: { id: string } | null,
  onlyProfileId: string | null,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  return saved ? showInChoiceOf(kind, saved.id, profiles, newProfiles) : creationShowIn(onlyProfileId, profiles);
}

/** Whether two Show in choices are the same, the profiles in any order. */
export function sameShowIn(a: ShowInChoice, b: ShowInChoice): boolean {
  return a.showsInNewProfiles === b.showsInNewProfiles && a.profileIds.length === b.profileIds.length && a.profileIds.every((id) => b.profileIds.includes(id));
}

/** The change that saves a Show in choice for the tag named `id`, or the category or preset with that id. */
export function visibilityChange(kind: VisibilityKind, id: string, choice: ShowInChoice): VisibilityChange {
  return { kind, id, showsInNewProfiles: choice.showsInNewProfiles, profileIds: [...choice.profileIds] };
}

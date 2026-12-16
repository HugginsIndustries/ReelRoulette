import type { FilterState } from "../filter/filterStateModel";
import { moveEntry } from "../reorder/reorder";
import { UNCATEGORIZED_CATEGORY_ID } from "../tags/uncategorized";
import type { components } from "../types/openapi.generated";
import type { Profile } from "./profileModel";

/** What a profile added later would hide, as `GET /api/profiles` and `profilesChanged` give it. */
export type NewProfiles = components["schemas"]["NewProfilesResponse"];

/** `POST /api/profiles/visibility`: the changes to make, in one write. */
export type SetVisibilityRequest = components["schemas"]["SetVisibilityRequest"];

/** One of its changes: whether new profiles show a tag, category, preset, or playlist, and which profiles do. */
export type VisibilityChange = components["schemas"]["VisibilityChange"];

/** What Show in chooses for: a tag, a category, a preset, or a playlist, each by its id. */
export type VisibilityKind = VisibilityChange["kind"];

/** A tag in the catalog: its id, and the id of its category, empty for none. */
interface CatalogTagLike {
  id: string;
  categoryId: string;
}

/**
 * What the active profile hides, as its own visibility lists say and the tag catalog places its tags. A tag hides with
 * its category. The default profile, and a profile that hides nothing, read as null: they show everything.
 */
export interface ProfileHidden {
  /** The ids of the tags hidden by their own visibility. */
  readonly ownTags: ReadonlySet<string>;
  /** The ids of every tag the profile hides: its own hidden tags and the catalog's tags in a hidden category. */
  readonly tags: ReadonlySet<string>;
  /** The categories it hides, by id lower-cased, Uncategorized as "uncategorized". */
  readonly categories: ReadonlySet<string>;
  readonly presets: ReadonlySet<string>;
  readonly playlists: ReadonlySet<string>;
}

/** A category's id as visibility compares it: ignoring case, with no id read as Uncategorized's. */
export function categoryFold(id: unknown): string {
  const key = String(id ?? "").trim().toLowerCase();
  return key === "" ? UNCATEGORIZED_CATEGORY_ID : key;
}

/**
 * What `profile` hides, given the catalog's tags, which place each tag in its category. Null for the default profile
 * and for one that hides nothing.
 */
export function hiddenInProfile(profile: Profile | null, catalogTags: readonly CatalogTagLike[] | null | undefined): ProfileHidden | null {
  if (!profile || profile.isDefault) {
    return null;
  }
  if (
    profile.hiddenTagIds.length === 0 &&
    profile.hiddenCategoryIds.length === 0 &&
    profile.hiddenPresetIds.length === 0 &&
    profile.hiddenPlaylistIds.length === 0
  ) {
    return null;
  }
  const ownTags = new Set(profile.hiddenTagIds);
  const categories = new Set(profile.hiddenCategoryIds.map(categoryFold));
  const tags = new Set(ownTags);
  for (const tag of catalogTags ?? []) {
    if (categories.has(categoryFold(tag.categoryId))) {
      tags.add(tag.id);
    }
  }
  return { ownTags, tags, categories, presets: new Set(profile.hiddenPresetIds), playlists: new Set(profile.hiddenPlaylistIds) };
}

/** Whether a profile hiding `hidden` shows the category with `id`. */
export function showsCategory(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.categories.has(categoryFold(id));
}

/**
 * Whether a profile hiding `hidden` shows `tag` in the category it names: neither the tag itself nor that category is
 * hidden. For a list whose tags carry their category, such as the Tags tab's, which may place a tag in another
 * category than the catalog does.
 */
export function showsTagIn(hidden: ProfileHidden | null, tag: CatalogTagLike): boolean {
  return !hidden || (!hidden.ownTags.has(tag.id) && !hidden.categories.has(categoryFold(tag.categoryId)));
}

/** Whether a profile hiding `hidden` shows the tag of `id`, placed in its category by the catalog, as an item's tags are. */
export function showsTag(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.tags.has(id);
}

export function showsPreset(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.presets.has(id);
}

export function showsPlaylist(hidden: ProfileHidden | null, id: string): boolean {
  return !hidden || !hidden.playlists.has(id);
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
    tags: catalog.tags.filter((tag) => showsTagIn(hidden, tag))
  };
}

/**
 * A filter as a profile hiding `hidden` reads it: without its included and excluded tags that the profile hides,
 * itself or through their category, and without the match modes of the categories it hides. A tag the catalog doesn't
 * have stays, and so do the global match mode and the sources, since dropping a hidden source's id would turn a list
 * of only hidden sources into every source. Gives back the same filter when the profile hides no tag. Locked to
 * shared/fixtures/profile-filter-projection.json, as Core's ProfileFilterProjection is.
 */
export function projectFilter(filter: FilterState, hidden: ProfileHidden | null): FilterState {
  if (!hidden || (hidden.tags.size === 0 && hidden.categories.size === 0)) {
    return filter;
  }
  const shown = (id: string) => !id.trim() || !hidden.tags.has(id);
  const modes = filter.categoryLocalMatchModes;
  const keptModes = modes ? Object.entries(modes).filter(([id]) => !hidden.categories.has(id.trim().toLowerCase())) : [];
  return {
    ...filter,
    includedTagIds: filter.includedTagIds.filter(shown),
    excludedTagIds: filter.excludedTagIds.filter(shown),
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
 * Show in's choice for a tag, category, preset, or playlist: whether profiles added later show it, and which profiles
 * besides the default one show it.
 */
export interface ShowInChoice {
  showsInNewProfiles: boolean;
  /** The profiles besides the default one that show it, by id. */
  profileIds: string[];
}

/** What a press on one of Show in's checkboxes changes in a choice. */
export type ShowInPress = (choice: ShowInChoice) => ShowInChoice;

function hiddenList(kind: VisibilityKind, lists: NewProfiles, id: string): boolean {
  switch (kind) {
    case "tag":
      return lists.hiddenTagIds.includes(id);
    case "category":
      return lists.hiddenCategoryIds.some((each) => categoryFold(each) === categoryFold(id));
    case "preset":
      return lists.hiddenPresetIds.includes(id);
    case "playlist":
      return lists.hiddenPlaylistIds.includes(id);
  }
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
 * it, or for one not saved yet, every profile, those added later included, since something new shows everywhere.
 */
export function startingShowIn(
  kind: VisibilityKind,
  saved: { id: string } | null,
  profiles: readonly Profile[],
  newProfiles: NewProfiles | null
): ShowInChoice {
  if (saved) {
    return showInChoiceOf(kind, saved.id, profiles, newProfiles);
  }
  return { showsInNewProfiles: true, profileIds: profiles.filter((profile) => !profile.isDefault).map((profile) => profile.id) };
}

/** Whether two Show in choices are the same, the profiles in any order. */
export function sameShowIn(a: ShowInChoice, b: ShowInChoice): boolean {
  return a.showsInNewProfiles === b.showsInNewProfiles && a.profileIds.length === b.profileIds.length && a.profileIds.every((id) => b.profileIds.includes(id));
}

/** The change that saves a Show in choice for the tag, category, or preset with `id`. */
export function visibilityChange(kind: VisibilityKind, id: string, choice: ShowInChoice): VisibilityChange {
  return { kind, id, showsInNewProfiles: choice.showsInNewProfiles, profileIds: [...choice.profileIds] };
}

import type { FilterSource } from "../filter/filterDialogModel";
import type { components } from "../types/openapi.generated";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";

/**
 * A profile as the server lists it: a named view of the library with its color, every source, following newly added
 * ones, or a chosen list, and its own default filter, null for the built-in one.
 */
export type Profile = components["schemas"]["ProfileResponse"];

/** What a profile keeps for its devices: its settings, its randomization options, and its current filter. */
export type ProfileState = components["schemas"]["ProfileStateResponse"];

/** `GET /api/profiles`: every profile, the default first, and what a profile added later would hide. */
export type ProfileListResponse = components["schemas"]["ProfileListResponse"];

export const PROFILE_NAME_PROBLEM = "Use a name no other profile has.";

/** Why a default profile's Delete… is disabled. */
export const DEFAULT_PROFILE_KEPT_REASON = "The default profile can't be deleted";

/** What the default profile's Edit Profile says in place of the other profiles' pages. */
export const DEFAULT_PROFILE_SHOWS_ALL = "The default profile always shows every source, tag, preset, and playlist.";

/** The profile that always shows everything: the list's first, as the server gives it, or null in an empty list. */
export function defaultProfileOf(profiles: readonly Profile[]): Profile | null {
  return profiles.find((profile) => profile.isDefault) ?? null;
}

/** The picker's order: the default profile first, then the others alphabetically, ignoring case. */
export function profilesInPickerOrder(profiles: readonly Profile[]): Profile[] {
  const others = profiles.filter((profile) => !profile.isDefault);
  others.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const first = defaultProfileOf(profiles);
  return first ? [first, ...others] : others;
}

/** The letter a profile's circle shows: its name's first character, upper-cased. */
export function profileInitial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? "";
}

/**
 * The name field's problem: empty, which disables Save, or another profile's name, ignoring case. `ownId` is the
 * profile being edited, whose own name in another case is taken, as the server takes it.
 */
export function profileNameProblem(text: string, profiles: readonly Profile[], ownId: string | null): FieldProblem | null {
  const name = text.trim();
  if (!name) {
    return EMPTY_FIELD;
  }
  const lower = name.toLowerCase();
  return profiles.some((profile) => profile.id !== ownId && profile.name.trim().toLowerCase() === lower) ? { message: PROFILE_NAME_PROBLEM } : null;
}

/**
 * The sources a profile shows, by id lower-cased, as the server compares them, or null while it shows every source:
 * the default profile and any that follows all sources, those added later included.
 */
export function shownSourceIds(profile: Profile | null): ReadonlySet<string> | null {
  if (!profile || profile.isDefault || profile.followsAllSources) {
    return null;
  }
  return new Set(profile.sourceIds.map((id) => id.toLowerCase()));
}

/** Whether a profile showing `shown` shows the source with `sourceId`. An item without a source id shows. */
export function showsSource(shown: ReadonlySet<string> | null, sourceId: string | null | undefined): boolean {
  return shown === null || !sourceId || shown.has(sourceId.toLowerCase());
}

/** The sources a profile showing `shown` lists, in the order the server lists them. */
export function profileSources(sources: readonly FilterSource[], shown: ReadonlySet<string> | null): FilterSource[] {
  return shown === null ? [...sources] : sources.filter((source) => shown.has(source.id.toLowerCase()));
}

/**
 * How many items a bulk change's popup counts in a profile showing `shown`: the items it changed in the profile's
 * sources, since the server's count also covers the items that already had the state, which carry no source.
 */
export function shownChangeCount(items: readonly { sourceId?: string | null }[], shown: ReadonlySet<string> | null): number {
  return items.filter((item) => showsSource(shown, item.sourceId)).length;
}

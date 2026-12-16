import type { ProfileLoader } from "../profiles/profileLoader";
import type { Profile, ProfileListResponse, ProfileState } from "../profiles/profileModel";
import type { AppStore } from "../state/appStore";
import { changedParts, createProfileValues, mergeValues, type KeptValues, type ProfileValuesKind } from "../state/profileValues";

/** The default profile as a new library has it, which shows every source. */
export const MAIN_PROFILE: Profile = {
  id: "default",
  name: "Main",
  color: "#ef7f22",
  isDefault: true,
  followsAllSources: true,
  sourceIds: [],
  defaultFilter: null,
  hiddenTagIds: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: [],
  hiddenPlaylistIds: []
};

/** A profile that shows only the source with the id "videos". */
export const KIDS_PROFILE: Profile = {
  id: "kids",
  name: "Kids",
  color: "#3e7bfa",
  isDefault: false,
  followsAllSources: false,
  sourceIds: ["videos"],
  defaultFilter: null,
  hiddenTagIds: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: [],
  hiddenPlaylistIds: []
};

/** A profile that shows every source, those added later included. */
export const TRAVEL_PROFILE: Profile = {
  id: "travel",
  name: "Travel",
  color: "#f5c518",
  isDefault: false,
  followsAllSources: true,
  sourceIds: [],
  defaultFilter: null,
  hiddenTagIds: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: [],
  hiddenPlaylistIds: []
};

/** Nothing hidden from a profile added later. */
export const NOTHING_HIDDEN: ProfileListResponse["newProfiles"] = { hiddenTagIds: [], hiddenCategoryIds: [], hiddenPresetIds: [], hiddenPlaylistIds: [] };

/** `GET /api/profiles`'s answer for `profiles`, with what a profile added later would hide, nothing unless given. */
export function profileList(profiles: Profile[], newProfiles: ProfileListResponse["newProfiles"] = NOTHING_HIDDEN): ProfileListResponse {
  return { profiles, newProfiles };
}

/** One kind's values as the server answers them, Default's unless there are any. */
function keptValues(values: KeptValues = {}): ProfileState["settings"] {
  return { presetId: null, values, unchanged: Object.keys(values).length === 0 };
}

/** What a profile keeps, as the server answers it: the defaults and no current filter, unless given. */
export function profileState(kept: { settings?: KeptValues; randomization?: KeptValues; filter?: ProfileState["filter"] } = {}): ProfileState {
  return {
    settings: keptValues(kept.settings),
    randomization: keptValues(kept.randomization),
    filter: kept.filter ?? null
  };
}

/** Takes `profiles`, the default profile alone unless given, and enters `active`, the first unless given, as a page load does. */
export function enterProfile(store: AppStore, profiles: Profile[] = [MAIN_PROFILE], active: Profile = profiles[0]!, state = profileState()): void {
  store.takeProfiles(profiles);
  store.enterProfile(active.id, state);
}

/** A profile loader for a page that already holds the profile's values. */
export const LOADED_PROFILE: Pick<ProfileLoader, "ensureLoaded"> = { ensureLoaded: async () => ({ loaded: true }) };

/**
 * The profile values of a page whose profile keeps `settings` and `randomization`. `kept` has them with each change the
 * user makes, as Apply would save them. What the test creates with `values` takes them once the test calls `take`.
 */
export function profileValues(settings: KeptValues = {}, randomization: KeptValues = {}) {
  const values = createProfileValues();
  const changed = (kind: ProfileValuesKind, from: KeptValues) => {
    const { saved, held } = values.kinds[kind];
    return mergeValues(from, changedParts(saved.peek(), held.peek()) as KeptValues);
  };
  const kept = {
    get settings() {
      return changed("settings", settings);
    },
    get randomization() {
      return changed("randomization", randomization);
    }
  };
  return { values, kept, take: () => values.take(profileState({ settings, randomization })) };
}

import type { Profile, ProfileListResponse } from "../profiles/profileModel";

/** The default profile as a new library has it, which shows every source. */
export const MAIN_PROFILE: Profile = {
  id: "default",
  name: "Main",
  color: "#ef7f22",
  isDefault: true,
  followsAllSources: true,
  sourceIds: [],
  defaultFilter: null,
  hiddenTags: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: []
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
  hiddenTags: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: []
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
  hiddenTags: [],
  hiddenCategoryIds: [],
  hiddenPresetIds: []
};

/** Nothing hidden from a profile added later. */
export const NOTHING_HIDDEN: ProfileListResponse["newProfiles"] = { hiddenTags: [], hiddenCategoryIds: [], hiddenPresetIds: [] };

/** `GET /api/profiles`'s answer for `profiles`, with what a profile added later would hide, nothing unless given. */
export function profileList(profiles: Profile[], newProfiles: ProfileListResponse["newProfiles"] = NOTHING_HIDDEN): ProfileListResponse {
  return { profiles, newProfiles };
}

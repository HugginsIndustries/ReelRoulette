import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDefaultFilterState, filterStateFromApiObject, filterStatesEqualForPresetMatch, type ApiFilterState } from "../filter/filterStateModel";
import type { Profile } from "../profiles/profileModel";
import {
  filterAsSeen,
  hiddenInProfile,
  moveInFullOrder,
  projectFilter,
  sameShowIn,
  showInChoiceOf,
  showInIncludes,
  showsCategory,
  showsPlaylist,
  showsPreset,
  showsTag,
  showsTagIn,
  startingShowIn,
  visibilityChange
} from "../profiles/profileVisibility";
import { KIDS_PROFILE, MAIN_PROFILE, TRAVEL_PROFILE } from "./profileFixtures";

interface ProjectionCase {
  name: string;
  tags: { id: string; categoryId: string }[];
  hiddenTagIds: string[];
  hiddenCategoryIds: string[];
  filter: ApiFilterState;
  expected: ApiFilterState;
}

// Core reads the same fixture.
const cases: ProjectionCase[] = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/profile-filter-projection.json", import.meta.url), "utf8")
);

describe("projectFilter fixture", () => {
  it.each(cases)("$name", ({ tags, hiddenTagIds, hiddenCategoryIds, filter, expected }) => {
    const hidden = hiddenInProfile({ ...KIDS_PROFILE, hiddenTagIds, hiddenCategoryIds }, tags);
    const projected = projectFilter(filterStateFromApiObject(filter), hidden);
    const wanted = filterStateFromApiObject(expected);
    expect(projected.includedTagIds).toEqual(wanted.includedTagIds);
    expect(projected.excludedTagIds).toEqual(wanted.excludedTagIds);
    expect(projected.categoryLocalMatchModes).toEqual(wanted.categoryLocalMatchModes);
    expect(projected.includedSourceIds).toEqual(wanted.includedSourceIds);
    expect(filterStatesEqualForPresetMatch(projected, wanted)).toBe(true);
  });
});

describe("what a profile hides", () => {
  const catalog = [
    { id: "t-ann", name: "Ann", categoryId: "people" },
    { id: "t-paris", name: "Paris", categoryId: "places" },
    { id: "t-loose", name: "Loose", categoryId: "" }
  ];

  it("hides nothing in the default profile or a profile that hides nothing", () => {
    expect(hiddenInProfile({ ...MAIN_PROFILE, hiddenTagIds: ["t-ann"] }, catalog)).toBeNull();
    expect(hiddenInProfile(TRAVEL_PROFILE, catalog)).toBeNull();
    expect(hiddenInProfile(null, catalog)).toBeNull();
    expect(showsTag(null, "t-ann")).toBe(true);
  });

  it("hides a hidden category's tags with it, an uncategorized tag with Uncategorized, and compares category ids ignoring case", () => {
    const hidden = hiddenInProfile({ ...KIDS_PROFILE, hiddenTagIds: ["t-ann"], hiddenCategoryIds: ["Places", "uncategorized"], hiddenPresetIds: ["p1"] }, catalog);
    expect(showsTag(hidden, "t-ann")).toBe(false);
    expect(showsTag(hidden, "t-paris")).toBe(false);
    expect(showsTag(hidden, "t-loose")).toBe(false);
    expect(showsCategory(hidden, "places")).toBe(false);
    expect(showsCategory(hidden, "people")).toBe(true);
    expect(showsPreset(hidden, "p1")).toBe(false);
    expect(showsPreset(hidden, "p2")).toBe(true);
  });

  it("hides the playlists it hides, a profile that hides only playlists included", () => {
    const hidden = hiddenInProfile({ ...KIDS_PROFILE, hiddenPlaylistIds: ["road"] }, catalog);
    expect(showsPlaylist(hidden, "road")).toBe(false);
    expect(showsPlaylist(hidden, "trip")).toBe(true);
    expect(showsPreset(hidden, "road")).toBe(true);
    expect(showsPlaylist(null, "road")).toBe(true);
  });

  it("places a tag by its own category where a list gives it one", () => {
    const hidden = hiddenInProfile({ ...KIDS_PROFILE, hiddenCategoryIds: ["places"] }, catalog);
    expect(showsTagIn(hidden, { id: "t-paris", categoryId: "people" })).toBe(true);
    expect(showsTagIn(hidden, { id: "t-ann", categoryId: "places" })).toBe(false);
  });
});

describe("filterAsSeen", () => {
  const filter = (sources: string[]) => ({ ...createDefaultFilterState(), includedSourceIds: sources });
  const shown = new Set(["videos", "photos"]);

  it("reads a list naming every source the profile shows as every source", () => {
    expect(filterAsSeen(filter(["Videos", "photos", "archive"]), null, shown).includedSourceIds).toEqual([]);
  });

  it("keeps the sources the profile shows from a list naming some of them", () => {
    expect(filterAsSeen(filter(["videos", "archive"]), null, shown).includedSourceIds).toEqual(["videos"]);
  });

  it("tells a list naming none of the profile's sources from every source", () => {
    const none = filterAsSeen(filter(["archive"]), null, shown);
    expect(filterStatesEqualForPresetMatch(none, filter([]))).toBe(false);
  });

  it("leaves the sources as they are in a profile that shows every source", () => {
    expect(filterAsSeen(filter(["archive"]), null, null).includedSourceIds).toEqual(["archive"]);
  });
});

describe("moveInFullOrder", () => {
  // A, B, C, D in full, where the profile hides B, so it shows A, C, D.
  const full = ["A", "B", "C", "D"];
  const visible = ["A", "C", "D"];

  it("puts the dragged one right before the shown one it was dropped in front of", () => {
    expect(moveInFullOrder(full, visible, 2, 0)).toEqual(["D", "A", "B", "C"]);
  });

  it("puts one dropped at the end right after the last shown one", () => {
    expect(moveInFullOrder(full, visible, 0, 2)).toEqual(["B", "C", "D", "A"]);
  });

  it("applies several drags in turn", () => {
    const first = moveInFullOrder(full, visible, 2, 0);
    expect(moveInFullOrder(first, ["D", "A", "C"], 2, 1)).toEqual(["D", "C", "A", "B"]);
  });

  it("changes nothing for a drop where it started", () => {
    expect(moveInFullOrder(full, visible, 1, 1)).toEqual(full);
  });
});

describe("Show in", () => {
  const profiles: Profile[] = [MAIN_PROFILE, { ...KIDS_PROFILE, hiddenTagIds: ["t-beach"] }, TRAVEL_PROFILE];

  it("starts from the profiles that don't hide it and whether profiles added later would", () => {
    expect(showInChoiceOf("tag", "t-beach", profiles, { hiddenTagIds: ["t-beach"], hiddenCategoryIds: [], hiddenPresetIds: [], hiddenPlaylistIds: [] })).toEqual({
      showsInNewProfiles: false,
      profileIds: ["travel"]
    });
    expect(showInChoiceOf("preset", "p1", profiles, null)).toEqual({ showsInNewProfiles: true, profileIds: ["kids", "travel"] });
  });

  it("starts a saved one from the profile list, and one not saved yet in every profile, those added later included", () => {
    const newProfiles = { hiddenTagIds: ["t-beach"], hiddenCategoryIds: [], hiddenPresetIds: [], hiddenPlaylistIds: [] };
    expect(startingShowIn("tag", { id: "t-beach" }, profiles, newProfiles)).toEqual({ showsInNewProfiles: false, profileIds: ["travel"] });
    expect(startingShowIn("tag", null, profiles, newProfiles)).toEqual({ showsInNewProfiles: true, profileIds: ["kids", "travel"] });
  });

  it("shows a choice in the profiles it names and always in the default profile", () => {
    const choice = { showsInNewProfiles: false, profileIds: ["travel"] };
    expect(showInIncludes(choice, KIDS_PROFILE)).toBe(false);
    expect(showInIncludes(choice, TRAVEL_PROFILE)).toBe(true);
    expect(showInIncludes(choice, MAIN_PROFILE)).toBe(true);
  });

  it("compares choices with their profiles in any order and writes the change", () => {
    expect(sameShowIn({ showsInNewProfiles: true, profileIds: ["a", "b"] }, { showsInNewProfiles: true, profileIds: ["b", "a"] })).toBe(true);
    expect(sameShowIn({ showsInNewProfiles: true, profileIds: ["a"] }, { showsInNewProfiles: false, profileIds: ["a"] })).toBe(false);
    expect(visibilityChange("category", "people", { showsInNewProfiles: false, profileIds: ["kids"] })).toEqual({
      kind: "category",
      id: "people",
      showsInNewProfiles: false,
      profileIds: ["kids"]
    });
  });
});

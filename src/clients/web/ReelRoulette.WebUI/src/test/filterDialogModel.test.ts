import { describe, expect, it } from "vitest";
import {
  UNCATEGORIZED_COLLAPSE_KEY,
  filterTagCategories,
  DATE_END_PROBLEM,
  DATE_FILTERS,
  DATE_ORDER_PROBLEM,
  DATE_RANGE_CHOICES,
  DATE_START_PROBLEM,
  DATE_YEARS_PROBLEM,
  DURATION_ORDER_PROBLEM,
  DURATION_PROBLEM,
  FILTER_ACTION_BESIDE,
  FILTER_ACTION_FIELDS,
  FLAG_MODES_PROBLEM,
  MIN_RATING_LABEL,
  ONLY_UNRATED_LABEL,
  RATING_FILTERS_PROBLEM,
  SOURCES_PROBLEM,
  YEAR_ORDER_PROBLEM,
  filterFieldProblems,
  filterAsFieldsRead,
  filterHeldReason,
  filterWithGeneralDraft,
  generalDraftAfterApply,
  generalDraftFromFilter,
  sourceChecksForLoaded,
  sourceLabel,
  sourceName,
  toggleFilterTag,
  type DateRangeDraft,
  type FilterAction,
  type FilterSource,
  type GeneralDraft,
  type GeneralField
} from "../filter/filterDialogModel";
import { YEAR_PROBLEM } from "../library/itemMetadata";
import { HIDDEN_PRESET_NAME_PROBLEM, PRESET_NAME_PROBLEM, editPresetNameProblem } from "../presets/presetNames";
import { TAG_MATCH_MODE, createDefaultFilterState, type FilterState, type FlagFilterMode } from "../filter/filterStateModel";
import type { ProfileHidden } from "../profiles/profileVisibility";
import { EMPTY_FIELD, isFlagged } from "../validation/fieldValidation";
import { testSource } from "./contractFixtures";

const SOURCES: FilterSource[] = [
  testSource({ id: "Source-1", displayName: "Movies", rootPath: "C:\\movies" }),
  testSource({ id: "source-2", displayName: null, rootPath: "C:\\photos" }),
  testSource({ id: "source-3", isEnabled: false })
];

const FLAG_MODES: readonly FlagFilterMode[] = ["off", "only", "excluded"];
const FLAG_MODE_PAIRS = FLAG_MODES.flatMap((favorites) => FLAG_MODES.map((blacklisted) => [favorites, blacklisted] as const));

function filter(change: Partial<FilterState> = {}): FilterState {
  return { ...createDefaultFilterState(), ...change };
}

function draft(change: Partial<GeneralDraft> = {}): GeneralDraft {
  return { ...generalDraftFromFilter(filter(), SOURCES), ...change };
}

function custom(fromText: string, toText: string): DateRangeDraft {
  return { choice: "custom", fromText, toText };
}

describe("generalDraftFromFilter", () => {
  it("shows durations as text, none as an empty field with its box checked, and every source checked when none is stored", () => {
    const shown = generalDraftFromFilter(filter({ minDurationSeconds: 90, maxDurationSeconds: 3700 }), SOURCES);
    expect(shown).toMatchObject({ minText: "01:30", maxText: "01:01:40" });
    expect(shown.sourceChecked).toEqual([true, true, true]);

    const none = generalDraftFromFilter(filter(), SOURCES);
    expect(none).toMatchObject({ minText: "", maxText: "" });
  });

  it("shows each flag mode as its checkbox and choice, with the default choice for a filter that is off", () => {
    const shown = (favoritesMode: FlagFilterMode, blacklistedMode: FlagFilterMode) => {
      const { favoritesOn, favoritesChoice, blacklistedOn, blacklistedChoice } = generalDraftFromFilter(
        filter({ favoritesMode, blacklistedMode }),
        SOURCES
      );
      return { favoritesOn, favoritesChoice, blacklistedOn, blacklistedChoice };
    };
    expect(generalDraftFromFilter(filter(), SOURCES)).toMatchObject({
      favoritesOn: false,
      favoritesChoice: "only",
      blacklistedOn: true,
      blacklistedChoice: "excluded"
    });
    expect(shown("off", "off")).toEqual({ favoritesOn: false, favoritesChoice: "only", blacklistedOn: false, blacklistedChoice: "excluded" });
    expect(shown("only", "only")).toEqual({ favoritesOn: true, favoritesChoice: "only", blacklistedOn: true, blacklistedChoice: "only" });
    expect(shown("excluded", "excluded")).toEqual({
      favoritesOn: true,
      favoritesChoice: "excluded",
      blacklistedOn: true,
      blacklistedChoice: "excluded"
    });
  });

  it("checks the stored sources, ignoring case", () => {
    expect(generalDraftFromFilter(filter({ includedSourceIds: ["source-1"] }), SOURCES).sourceChecked).toEqual([true, false, false]);
  });

  it("shows each date range as its choice, with a custom range's dates and no dates otherwise", () => {
    const shown = generalDraftFromFilter(filter({ addedRange: "last30Days", createdRange: { from: "2026-01-03", to: "2026-03-31" } }), SOURCES);
    expect(shown.added).toEqual({ choice: "last30Days", fromText: "", toText: "" });
    expect(shown.created).toEqual(custom("2026-01-03", "2026-03-31"));
    expect(generalDraftFromFilter(filter(), SOURCES)).toMatchObject({
      added: { choice: null, fromText: "", toText: "" },
      created: { choice: null, fromText: "", toText: "" }
    });
  });

  it("shows the year range's ends as years, and an open end as an empty field", () => {
    const years = (yearRange: FilterState["yearRange"]) => {
      const { yearFromText, yearToText } = generalDraftFromFilter(filter({ yearRange }), SOURCES);
      return [yearFromText, yearToText];
    };
    expect(years({ from: 1990, to: 1999 })).toEqual(["1990", "1999"]);
    expect(years({ from: 2010, to: null })).toEqual(["2010", ""]);
    expect(years({ from: null, to: 1979 })).toEqual(["", "1979"]);
    expect(years(null)).toEqual(["", ""]);
  });
});

describe("filterWithGeneralDraft", () => {
  it("reads the fields into the filter and keeps the rest of it", () => {
    const working = filter({ selectedTags: ["Beach"], globalMatchMode: false });
    const read = filterWithGeneralDraft(
      working,
      draft({ favoritesOn: true, mediaTypeFilter: 2, audioFilter: 1, minText: "1:00:00" }),
      SOURCES
    );
    expect(read).toMatchObject({
      favoritesMode: "only",
      mediaTypeFilter: 2,
      audioFilter: 1,
      minDurationSeconds: 3600,
      maxDurationSeconds: null,
      selectedTags: ["Beach"],
      globalMatchMode: false
    });
    expect(working.favoritesMode).toBe("off");
  });

  it.each(FLAG_MODE_PAIRS)("keeps Favorites %s and Blacklisted %s through the draft", (favoritesMode, blacklistedMode) => {
    const working = filter({ favoritesMode, blacklistedMode });
    const read = filterWithGeneralDraft(working, generalDraftFromFilter(working, SOURCES), SOURCES);
    expect(read).toMatchObject({ favoritesMode, blacklistedMode });
  });

  it("keeps Only unrated and the minimum rating through the draft", () => {
    for (const change of [{ onlyUnrated: true, minRating: null }, { onlyUnrated: false, minRating: 3.5 }, { onlyUnrated: false, minRating: null }]) {
      const working = filter(change);
      const shown = generalDraftFromFilter(working, SOURCES);
      expect(shown, JSON.stringify(change)).toMatchObject(change);
      expect(filterWithGeneralDraft(filter(), shown, SOURCES), JSON.stringify(change)).toMatchObject(change);
    }
  });

  it("reads a checked filter as its choice and an unchecked one as off, whatever its choice", () => {
    const read = (change: Partial<GeneralDraft>) => {
      const { favoritesMode, blacklistedMode } = filterWithGeneralDraft(filter(), draft(change), SOURCES);
      return { favoritesMode, blacklistedMode };
    };
    expect(read({ favoritesOn: true, favoritesChoice: "excluded", blacklistedOn: true, blacklistedChoice: "only" })).toEqual({
      favoritesMode: "excluded",
      blacklistedMode: "only"
    });
    expect(read({ favoritesOn: false, favoritesChoice: "excluded", blacklistedOn: false, blacklistedChoice: "only" })).toEqual({
      favoritesMode: "off",
      blacklistedMode: "off"
    });
  });

  it("keeps a choice while its filter is unchecked, and the filter takes it again once checked", () => {
    const sources: FilterSource[] = [];
    let current = filter({ favoritesMode: "excluded", blacklistedMode: "only" });
    let shown = generalDraftFromFilter(current, sources);
    shown = { ...shown, favoritesOn: false, blacklistedOn: false };
    current = filterWithGeneralDraft(current, shown, sources);
    expect(current).toMatchObject({ favoritesMode: "off", blacklistedMode: "off" });
    expect(shown).toMatchObject({ favoritesChoice: "excluded", blacklistedChoice: "only" });

    shown = { ...shown, favoritesOn: true, blacklistedOn: true };
    expect(filterWithGeneralDraft(current, shown, sources)).toMatchObject({ favoritesMode: "excluded", blacklistedMode: "only" });
  });

  it("stores no duration for an empty field, and keeps the filter's duration while the text is not valid", () => {
    expect(filterWithGeneralDraft(filter(), draft({ maxText: "abc" }), SOURCES).maxDurationSeconds).toBeNull();
    expect(filterWithGeneralDraft(filter(), draft({ maxText: "12abc" }), SOURCES).maxDurationSeconds).toBeNull();
    expect(filterWithGeneralDraft(filter({ maxDurationSeconds: 60 }), draft({ maxText: "abc" }), SOURCES).maxDurationSeconds).toBe(60);
    expect(filterWithGeneralDraft(filter({ minDurationSeconds: 30 }), draft({ minText: "1:2:3:4" }), SOURCES).minDurationSeconds).toBe(30);
    expect(filterWithGeneralDraft(filter({ maxDurationSeconds: 60 }), draft({ maxText: "" }), SOURCES).maxDurationSeconds).toBeNull();
    expect(filterWithGeneralDraft(filter(), draft({ maxText: "1:00" }), SOURCES).maxDurationSeconds).toBe(60);
  });

  it("stores each date range's choice and a custom range as its dates, and keeps the filter's range while a custom range has a problem", () => {
    const read = (added: DateRangeDraft, created: DateRangeDraft, from = filter()) => {
      const { addedRange, createdRange } = filterWithGeneralDraft(from, draft({ added, created }), SOURCES);
      return { addedRange, createdRange };
    };
    expect(read({ choice: "thisYear", fromText: "2026-01-03", toText: "2026-03-31" }, custom("2026-01-03", "2026-03-31"))).toEqual({
      addedRange: "thisYear",
      createdRange: { from: "2026-01-03", to: "2026-03-31" }
    });
    expect(read({ choice: null, fromText: "2026-01-03", toText: "2026-03-31" }, custom("2026-03-31", "2026-01-03"))).toEqual({
      addedRange: null,
      createdRange: null
    });
    expect(read(custom("", "2026-03-31"), custom("1969-12-31", "2026-03-31"))).toEqual({ addedRange: null, createdRange: null });
    const ranged = filter({ addedRange: { from: "2026-01-03", to: "2026-03-31" }, createdRange: "last7Days" });
    expect(read(custom("", "2026-03-31"), custom("2026-03-31", "2026-01-03"), ranged)).toEqual({
      addedRange: { from: "2026-01-03", to: "2026-03-31" },
      createdRange: "last7Days"
    });
    expect(read({ choice: null, fromText: "", toText: "2026-03-31" }, custom("2026-01-03", "2026-03-31"), ranged)).toEqual({
      addedRange: null,
      createdRange: { from: "2026-01-03", to: "2026-03-31" }
    });
  });

  it("stores the year range as its fields read, an empty field as an open end, and keeps the filter's range while a year has a problem", () => {
    const read = (yearFromText: string, yearToText: string, from = filter()) =>
      filterWithGeneralDraft(from, draft({ yearFromText, yearToText }), SOURCES).yearRange;
    expect(read("1990", "1999")).toEqual({ from: 1990, to: 1999 });
    expect(read(" 2001 ", "2001")).toEqual({ from: 2001, to: 2001 });
    expect(read("2010", "")).toEqual({ from: 2010, to: null });
    expect(read("", "1979")).toEqual({ from: null, to: 1979 });
    expect(read("", "")).toBeNull();
    expect(read("1", "9999")).toEqual({ from: 1, to: 9999 });
    const ranged = filter({ yearRange: { from: 1990, to: 1999 } });
    expect(read("", "", ranged)).toBeNull();
    for (const [from, to] of [["19x0", "1999"], ["1990", "0"], ["10000", ""], ["1990.5", ""], ["1999", "1990"]]) {
      expect(read(from!, to!), `${from} to ${to}`).toBeNull();
      expect(read(from!, to!, ranged), `${from} to ${to}`).toEqual({ from: 1990, to: 1999 });
    }
  });

  it("stores the checked sources, and none once all are checked", () => {
    expect(filterWithGeneralDraft(filter(), draft({ sourceChecked: [true, false, true] }), SOURCES).includedSourceIds).toEqual([
      "Source-1",
      "source-3"
    ]);
    expect(filterWithGeneralDraft(filter({ includedSourceIds: ["x"] }), draft({ sourceChecked: [true, true, true] }), SOURCES).includedSourceIds).toEqual([]);
  });

  it("keeps the source list it was filled from while the same sources are checked again, as after any General change", () => {
    const every = filter({ includedSourceIds: ["source-3", "Source-1", "source-2", "gone"] });
    const shown = generalDraftFromFilter(every, SOURCES);
    expect(shown.sourceChecked).toEqual([true, true, true]);
    expect(filterWithGeneralDraft(every, { ...shown, onlyNeverPlayed: true }, SOURCES).includedSourceIds).toEqual([
      "source-3",
      "Source-1",
      "source-2",
      "gone"
    ]);
    const unchecked = filterWithGeneralDraft(every, { ...shown, sourceChecked: [false, true, true] }, SOURCES);
    expect(unchecked.includedSourceIds).toEqual(["source-2", "source-3"]);
    const checkedAgain = filterWithGeneralDraft(unchecked, { ...shown, sourceChecked: [true, true, true] }, SOURCES);
    expect(checkedAgain.includedSourceIds).toEqual(["source-3", "Source-1", "source-2", "gone"]);

    const partial = filter({ includedSourceIds: ["source-2"] });
    const partialShown = generalDraftFromFilter(partial, SOURCES);
    expect(filterWithGeneralDraft(partial, partialShown, SOURCES).includedSourceIds).toEqual(["source-2"]);
    expect(filterWithGeneralDraft(partial, { ...partialShown, sourceChecked: [true, true, true] }, SOURCES).includedSourceIds).toEqual([]);
  });

  it("keeps the working filter's sources while no enabled source is checked, a disabled one checked or not", () => {
    for (const sourceChecked of [[false, false, true], [false, false, false]]) {
      const working = filter({ includedSourceIds: ["source-2"] });
      expect(filterWithGeneralDraft(working, draft({ sourceChecked }), SOURCES).includedSourceIds, String(sourceChecked)).toEqual(["source-2"]);
      expect(filterWithGeneralDraft(filter(), draft({ sourceChecked }), SOURCES).includedSourceIds, String(sourceChecked)).toEqual([]);
    }
  });
});

describe("sourceChecksForLoaded", () => {
  const A = testSource({ id: "source-a", displayName: "A" });
  const B = testSource({ id: "source-b", displayName: "B" });
  const C = testSource({ id: "source-c", displayName: "C" });
  const D = testSource({ id: "source-d", displayName: "D" });

  it("carries each shown source's check over by id, through a reorder and a source removed, and checks a new one as the filter includes it", () => {
    const shown = draft({ sourceChecked: [true, false, false] });
    expect(sourceChecksForLoaded(shown, [A, B, C], [C, D, A], filter({ includedSourceIds: ["source-a"] }))).toEqual([false, false, true]);
    expect(sourceChecksForLoaded(shown, [A, B, C], [C, D, A], filter({ includedSourceIds: ["source-a", "source-d"] }))).toEqual([false, true, true]);
  });

  it("keeps every shown source unchecked, though the filter it keeps meanwhile includes every source", () => {
    const shown = draft({ sourceChecked: [false, false] });
    expect(sourceChecksForLoaded(shown, [A, B], [B, A, D], filter({ includedSourceIds: [] }))).toEqual([false, false, true]);
  });
});

describe("filterAsFieldsRead", () => {
  it("reads each duration as its field's text, empty as no limit, and nothing while either text isn't valid", () => {
    const applied = filter({ minDurationSeconds: 90, maxDurationSeconds: 600 });
    expect(filterAsFieldsRead(applied, draft({ minText: "", maxText: "" }), SOURCES)).toMatchObject({
      minDurationSeconds: null,
      maxDurationSeconds: null
    });
    expect(filterAsFieldsRead(filter(), draft({ minText: "90", maxText: "10:00" }), SOURCES)).toMatchObject({
      minDurationSeconds: 90,
      maxDurationSeconds: 600
    });
    expect(filterAsFieldsRead(filter(), draft({ minText: "abc" }), SOURCES)).toBeNull();
    expect(filterAsFieldsRead(filter(), draft({ maxText: "1:75" }), SOURCES)).toBeNull();
    expect(applied).toMatchObject({ minDurationSeconds: 90, maxDurationSeconds: 600 });
  });

  it("reads each date range as its fields, and nothing while a custom range has a problem", () => {
    const applied = filter({ addedRange: "last7Days", createdRange: "thisYear" });
    expect(filterAsFieldsRead(applied, draft({ added: custom("2026-01-03", "2026-01-03") }), SOURCES)).toMatchObject({
      addedRange: { from: "2026-01-03", to: "2026-01-03" },
      createdRange: null
    });
    expect(filterAsFieldsRead(applied, draft({ added: custom("", "2026-01-03") }), SOURCES)).toBeNull();
    expect(filterAsFieldsRead(applied, draft({ created: custom("2026-01-03", "2100-01-01") }), SOURCES)).toBeNull();
    expect(filterAsFieldsRead(applied, draft({ created: custom("2026-03-31", "2026-01-03") }), SOURCES)).toBeNull();
    // Dates kept for another choice aren't read.
    expect(filterAsFieldsRead(applied, draft({ added: { choice: "last90Days", fromText: "", toText: "2026-01-03" } }), SOURCES)).toMatchObject({
      addedRange: "last90Days"
    });
  });

  it("reads the year range as its fields, and nothing while a year has a problem", () => {
    const applied = filter({ yearRange: { from: 1990, to: 1999 } });
    expect(filterAsFieldsRead(applied, draft({ yearFromText: "2010", yearToText: "" }), SOURCES)).toMatchObject({
      yearRange: { from: 2010, to: null }
    });
    expect(filterAsFieldsRead(applied, draft({ yearFromText: "", yearToText: "" }), SOURCES)).toMatchObject({ yearRange: null });
    expect(filterAsFieldsRead(applied, draft({ yearFromText: "abc" }), SOURCES)).toBeNull();
    expect(filterAsFieldsRead(applied, draft({ yearFromText: "1999", yearToText: "1990" }), SOURCES)).toBeNull();
    expect(applied.yearRange).toEqual({ from: 1990, to: 1999 });
  });

  it("reads nothing while no enabled source is checked", () => {
    expect(filterAsFieldsRead(filter(), draft({ sourceChecked: [false, false, true] }), SOURCES)).toBeNull();
    expect(filterAsFieldsRead(filter(), draft({ sourceChecked: [false, true, false] }), SOURCES)).not.toBeNull();
  });
});

describe("generalDraftAfterApply", () => {
  it("drops the dates a date filter not on Custom range kept, and keeps a custom range's", () => {
    const after = generalDraftAfterApply(
      draft({ added: { choice: "last7Days", fromText: "2026-01-03", toText: "2026-03-31" }, created: custom("2026-01-03", "2026-03-31") })
    );
    expect(after.added).toEqual({ choice: "last7Days", fromText: "", toText: "" });
    expect(after.created).toEqual(custom("2026-01-03", "2026-03-31"));
  });
});

describe("DATE_RANGE_CHOICES", () => {
  it("offers Any time, the presets, and Custom range, in that order", () => {
    expect(DATE_RANGE_CHOICES).toEqual([
      { value: null, label: "Any time" },
      { value: "last7Days", label: "Last 7 days" },
      { value: "last30Days", label: "Last 30 days" },
      { value: "last90Days", label: "Last 90 days" },
      { value: "thisYear", label: "This year" },
      { value: "custom", label: "Custom range" }
    ]);
  });
});

describe("filterFieldProblems", () => {
  const PRESETS = [{ id: "fav", name: "Favorites", filterState: filter() }];

  it("flags a duration that is not valid, read strictly, and not an empty one", () => {
    expect(filterFieldProblems(draft(), SOURCES, "Mine", PRESETS)).toEqual({
      flagModes: null,
      ratingFilters: null,
      sources: null,
      minDuration: null,
      maxDuration: null,
      addedFrom: null,
      addedTo: null,
      createdFrom: null,
      createdTo: null,
      yearFrom: null,
      yearTo: null,
      newPresetName: null
    });
    for (const text of ["1:7x", "12abc", "1:75"]) {
      expect(filterFieldProblems(draft({ minText: text }), SOURCES, "Mine", PRESETS).minDuration, text).toEqual({ message: DURATION_PROBLEM });
      expect(filterFieldProblems(draft({ maxText: text }), SOURCES, "Mine", PRESETS).maxDuration, text).toEqual({ message: DURATION_PROBLEM });
    }
    expect(filterFieldProblems(draft({ minText: "" }), SOURCES, "Mine", PRESETS).minDuration).toBeNull();
    expect(filterFieldProblems(draft({ minText: "  " }), SOURCES, "Mine", PRESETS).minDuration).toBeNull();
    expect(filterFieldProblems(draft({ minText: "90:00" }), SOURCES, "Mine", PRESETS).minDuration).toBeNull();
  });

  it("flags a maximum duration below the minimum on Max, after a Max that isn't valid, and not an equal one or an empty side", () => {
    const problems = (minText: string, maxText: string) => {
      const { minDuration, maxDuration } = filterFieldProblems(draft({ minText, maxText }), SOURCES, "Mine", PRESETS);
      return { minDuration, maxDuration };
    };
    expect(problems("10:00", "1:00")).toEqual({ minDuration: null, maxDuration: { message: DURATION_ORDER_PROBLEM } });
    expect(problems("600", "1:00")).toEqual({ minDuration: null, maxDuration: { message: DURATION_ORDER_PROBLEM } });
    expect(problems("10:00", "600")).toEqual({ minDuration: null, maxDuration: null });
    expect(problems("10:00", "1:75")).toEqual({ minDuration: null, maxDuration: { message: DURATION_PROBLEM } });
    expect(problems("abc", "1:00")).toEqual({ minDuration: { message: DURATION_PROBLEM }, maxDuration: null });
    expect(problems("10:00", "")).toEqual({ minDuration: null, maxDuration: null });
    expect(problems("", "1:00")).toEqual({ minDuration: null, maxDuration: null });
    expect(DURATION_ORDER_PROBLEM).toBe("Use a maximum at or above the minimum.");
  });

  it("flags the sources while no enabled source is checked, and not with no sources or only disabled ones", () => {
    const problem = (sourceChecked: boolean[], sources: readonly FilterSource[] = SOURCES) =>
      filterFieldProblems(draft({ sourceChecked }), sources, "Mine", PRESETS).sources;
    expect(problem([false, false, false])).toEqual({ message: SOURCES_PROBLEM });
    // A disabled source still checked doesn't count.
    expect(problem([false, false, true])).toEqual({ message: SOURCES_PROBLEM });
    expect(isFlagged(problem([false, false, true]))).toBe(true);
    expect(problem([true, false, false])).toBeNull();
    expect(problem([false, true, false])).toBeNull();
    expect(problem([], [])).toBeNull();
    expect(problem([false], [testSource({ id: "off", isEnabled: false })])).toBeNull();
    expect(SOURCES_PROBLEM).toBe("Check at least one source.");
  });

  it("flags a custom range's empty date, a date outside 1970 to 2099, and a To before its From", () => {
    const problems = (added: DateRangeDraft) => {
      const { addedFrom, addedTo } = filterFieldProblems(draft({ added }), SOURCES, "Mine", PRESETS);
      return { addedFrom, addedTo };
    };
    expect(problems(custom("2026-01-03", "2026-03-31"))).toEqual({ addedFrom: null, addedTo: null });
    expect(problems(custom("2026-01-03", "2026-01-03"))).toEqual({ addedFrom: null, addedTo: null });
    expect(problems(custom("", ""))).toEqual({ addedFrom: { message: DATE_START_PROBLEM }, addedTo: { message: DATE_END_PROBLEM } });
    expect(problems(custom("1969-12-31", "2100-01-01"))).toEqual({
      addedFrom: { message: DATE_YEARS_PROBLEM },
      addedTo: { message: DATE_YEARS_PROBLEM }
    });
    expect(problems(custom("1970-01-01", "2099-12-31"))).toEqual({ addedFrom: null, addedTo: null });
    expect(problems(custom("2026-03-31", "2026-01-03"))).toEqual({ addedFrom: null, addedTo: { message: DATE_ORDER_PROBLEM } });
    expect(problems(custom("", "2026-01-03"))).toEqual({ addedFrom: { message: DATE_START_PROBLEM }, addedTo: null });
    expect(isFlagged(problems(custom("", "")).addedFrom)).toBe(true);
    expect(DATE_YEARS_PROBLEM).toBe("Choose a date from 1970 to 2099.");
    const created = filterFieldProblems(draft({ created: custom("2026-03-31", "") }), SOURCES, "Mine", PRESETS);
    expect(created).toMatchObject({ createdFrom: null, createdTo: { message: DATE_END_PROBLEM }, addedFrom: null, addedTo: null });
  });

  it("finds no date problem unless the choice is Custom range, whatever dates its fields kept", () => {
    for (const choice of [null, "last7Days", "thisYear"] as const) {
      const { addedFrom, addedTo } = filterFieldProblems(draft({ added: { choice, fromText: "", toText: "" } }), SOURCES, "Mine", PRESETS);
      expect({ addedFrom, addedTo }, String(choice)).toEqual({ addedFrom: null, addedTo: null });
    }
  });

  it("flags a year that isn't a whole number from 1 to 9999, and a To before its From on To, and not an empty end or the same year in both", () => {
    const problems = (yearFromText: string, yearToText: string) => {
      const { yearFrom, yearTo } = filterFieldProblems(draft({ yearFromText, yearToText }), SOURCES, "Mine", PRESETS);
      return { yearFrom, yearTo };
    };
    const none = { yearFrom: null, yearTo: null };
    for (const [from, to] of [["1990", "1999"], ["2001", "2001"], ["2010", ""], ["", "1979"], ["", ""], ["  ", ""], ["1", "9999"], ["0990", ""]]) {
      expect(problems(from!, to!), `${from} to ${to}`).toEqual(none);
    }
    for (const text of ["0", "10000", "1990.5", "-5", "19x0", "1,990", "1e3"]) {
      expect(problems(text, ""), text).toEqual({ yearFrom: { message: YEAR_PROBLEM }, yearTo: null });
      expect(problems("", text), text).toEqual({ yearFrom: null, yearTo: { message: YEAR_PROBLEM } });
    }
    expect(problems("1999", "1990")).toEqual({ yearFrom: null, yearTo: { message: YEAR_ORDER_PROBLEM } });
    // A To that isn't a year says so before the order.
    expect(problems("1999", "abc")).toEqual({ yearFrom: null, yearTo: { message: YEAR_PROBLEM } });
    expect(problems("abc", "1990")).toEqual({ yearFrom: { message: YEAR_PROBLEM }, yearTo: null });
    expect(isFlagged(problems("abc", "").yearFrom)).toBe(true);
  });

  it("finds an empty new preset name required, without a flag, and flags a saved preset's name ignoring case", () => {
    expect(filterFieldProblems(draft(), SOURCES, "  ", PRESETS).newPresetName).toBe(EMPTY_FIELD);
    expect(isFlagged(filterFieldProblems(draft(), SOURCES, "  ", PRESETS).newPresetName)).toBe(false);
    expect(filterFieldProblems(draft(), SOURCES, " FAVORITES ", PRESETS).newPresetName).toEqual({ message: "Use a name no other preset has." });
    expect(filterFieldProblems(draft(), SOURCES, "Favorites 2", PRESETS).newPresetName).toBeNull();
  });

  it("flags Default, in any case, which the presets call the default filter, for a new preset and a renamed one", () => {
    for (const text of ["Default", " default", "DEFAULT "]) {
      const problem = { message: "Use a name no other preset has." };
      expect([filterFieldProblems(draft(), SOURCES, text, PRESETS).newPresetName, editPresetNameProblem(text, PRESETS, PRESETS[0]!.id)]).toEqual([problem, problem]);
    }
    expect(filterFieldProblems(draft(), SOURCES, "Default 2", PRESETS).newPresetName).toBeNull();
  });

  it("flags a name only a preset the profile hides has, saying so, and a name a shown one has as before", () => {
    const shown = (id: string) => id !== PRESETS[0]!.id;
    expect(filterFieldProblems(draft(), SOURCES, " favorites", PRESETS, shown).newPresetName).toEqual({ message: HIDDEN_PRESET_NAME_PROBLEM });
    expect(filterFieldProblems(draft(), SOURCES, "Favorites", PRESETS, () => true).newPresetName).toEqual({ message: PRESET_NAME_PROBLEM });
    expect(HIDDEN_PRESET_NAME_PROBLEM).toBe("Use a name no other preset has. A preset this profile hides has it.");
  });

  it.each(FLAG_MODE_PAIRS)("flags only Favorites only with Blacklisted only: Favorites %s with Blacklisted %s", (favorites, blacklisted) => {
    const shown = generalDraftFromFilter(filter({ favoritesMode: favorites, blacklistedMode: blacklisted }), SOURCES);
    const expected = favorites === "only" && blacklisted === "only" ? { message: FLAG_MODES_PROBLEM } : null;
    expect(filterFieldProblems(shown, SOURCES, "Mine", PRESETS).flagModes).toEqual(expected);
  });

  it("does not flag Favorites only with a Blacklisted only choice whose box is off", () => {
    expect(filterFieldProblems(draft({ favoritesOn: true, favoritesChoice: "only", blacklistedOn: false, blacklistedChoice: "only" }), SOURCES, "Mine", PRESETS).flagModes).toBeNull();
  });

  it("flags Only unrated with a minimum rating, and either one alone not at all", () => {
    const problem = (onlyUnrated: boolean, minRating: number | null) =>
      filterFieldProblems(draft({ onlyUnrated, minRating }), SOURCES, "Mine", PRESETS).ratingFilters;
    expect(problem(true, 0.5)).toEqual({ message: RATING_FILTERS_PROBLEM });
    expect(problem(true, 5)).toEqual({ message: RATING_FILTERS_PROBLEM });
    expect(isFlagged(problem(true, 3))).toBe(true);
    expect(problem(true, null)).toBeNull();
    expect(problem(false, 3)).toBeNull();
    expect(problem(false, null)).toBeNull();
    expect(RATING_FILTERS_PROBLEM).toBe("Nothing unrated has a minimum rating. Clear one of them.");
  });
});

describe("editPresetNameProblem", () => {
  const PRESETS = [
    { id: "fav", name: "Favorites", filterState: filter() },
    { id: "beach", name: "Beach days", filterState: filter() }
  ];

  it("finds an empty name required, without a flag", () => {
    for (const text of ["", "   "]) {
      expect(editPresetNameProblem(text, PRESETS, "beach"), JSON.stringify(text)).toBe(EMPTY_FIELD);
      expect(isFlagged(editPresetNameProblem(text, PRESETS, "beach")), JSON.stringify(text)).toBe(false);
    }
  });

  it("flags another preset's name, ignoring case and surrounding spaces", () => {
    for (const text of ["Favorites", "favorites ", " FAVORITES"]) {
      expect(editPresetNameProblem(text, PRESETS, "beach"), text).toEqual({ message: "Use a name no other preset has." });
      expect(isFlagged(editPresetNameProblem(text, PRESETS, "beach")), text).toBe(true);
    }
  });

  it("accepts the preset's own name in any case, and a name no preset has", () => {
    expect(editPresetNameProblem("Beach days", PRESETS, "beach")).toBeNull();
    expect(editPresetNameProblem(" BEACH DAYS ", PRESETS, "beach")).toBeNull();
    expect(editPresetNameProblem("Sunny days", PRESETS, "beach")).toBeNull();
    expect(editPresetNameProblem("Beach days", PRESETS, "fav")).toEqual({ message: "Use a name no other preset has." });
  });

  it("flags a name only a preset the profile hides has, saying so", () => {
    const shown = (id: string) => id !== "fav";
    expect(editPresetNameProblem("FAVORITES", PRESETS, "beach", shown)).toEqual({ message: HIDDEN_PRESET_NAME_PROBLEM });
    expect(editPresetNameProblem("Beach days", PRESETS, "fav", shown)).toEqual({ message: PRESET_NAME_PROBLEM });
    expect(editPresetNameProblem("Favorites", PRESETS, "fav", shown)).toBeNull();
  });
});

describe("filterHeldReason", () => {
  it("gives each General field its own reason, one for both ends of a range, worded for Apply and for the preset actions", () => {
    const reason = (field: GeneralField, action: FilterAction = "apply") => filterHeldReason(action, field);
    // Both ends of a range share one reason.
    expect(reason("addedTo")).toBe(reason("addedFrom"));
    expect(reason("createdTo")).toBe(reason("createdFrom"));
    expect(reason("yearTo")).toBe(reason("yearFrom"));
    // Every other field has its own.
    const own = ["flagModes", "ratingFilters", "sources", "minDuration", "maxDuration", "addedFrom", "createdFrom", "yearFrom"] as const;
    expect(new Set(own.map((field) => reason(field))).size).toBe(own.length);
    // Add Preset and Update share their wording, and Apply has its own, for every field.
    for (const field of [...own, "addedTo", "createdTo", "yearTo"] as const) {
      expect(reason(field, "updatePreset"), field).toBe(reason(field, "addPreset"));
      expect(reason(field, "addPreset"), field).not.toBe(reason(field));
    }
    // The rating's and the dates' reasons name the controls they hold.
    expect(reason("ratingFilters")).toContain(ONLY_UNRATED_LABEL);
    expect(reason("ratingFilters")).toContain(MIN_RATING_LABEL);
    for (const date of DATE_FILTERS) {
      expect(reason(`${date.range}From`), date.label).toContain(date.label);
    }
  });

  it("checks the General fields for every action and Add Preset's name first, which sits beside it", () => {
    const general = [
      "flagModes",
      "ratingFilters",
      "sources",
      "minDuration",
      "maxDuration",
      "addedFrom",
      "addedTo",
      "createdFrom",
      "createdTo",
      "yearFrom",
      "yearTo"
    ];
    expect(FILTER_ACTION_FIELDS).toEqual({ apply: general, addPreset: ["newPresetName", ...general], updatePreset: general });
    expect(FILTER_ACTION_BESIDE).toEqual({ apply: [], addPreset: ["newPresetName"], updatePreset: [] });
  });
});

describe("toggleFilterTag", () => {
  it("includes, switches to excluded, and clears, ignoring case, without changing the filter it was given", () => {
    const start = filter();
    const included = toggleFilterTag(start, "Beach", "include");
    expect(included).toMatchObject({ selectedTags: ["Beach"], excludedTags: [] });
    const excluded = toggleFilterTag(included, "beach", "exclude");
    expect(excluded).toMatchObject({ selectedTags: [], excludedTags: ["beach"] });
    expect(toggleFilterTag(excluded, "BEACH", "exclude")).toMatchObject({ selectedTags: [], excludedTags: [] });
    expect(start.selectedTags).toEqual([]);
    expect(included.selectedTags).toEqual(["Beach"]);
  });
});

describe("filterTagCategories", () => {
  const model = {
    categories: [
      { id: "people", name: "People", sortOrder: 1 },
      { id: "places", name: "Places", sortOrder: 0 },
      { id: "empty", name: "Empty", sortOrder: 0 },
      { id: "mood", name: "mood", sortOrder: 1 }
    ],
    tags: [
      { name: "Bob", categoryId: "people" },
      { name: "alice", categoryId: "people" },
      { name: "Beach", categoryId: "places" },
      { name: "Calm", categoryId: "mood" }
    ]
  };

  it("orders categories by sort order and name and their tags by name, leaving out categories without tags", () => {
    const blocks = filterTagCategories(model, filter(), new Set());
    expect(blocks.map((block) => block.name)).toEqual(["Places", "mood", "People"]);
    expect(blocks[2]!.chips.map((chip) => chip.name)).toEqual(["alice", "Bob"]);
    // Every category starts collapsed.
    expect(blocks[0]).toMatchObject({ id: "places", collapseKey: "places", collapsed: true, localMode: TAG_MATCH_MODE.And });
  });

  it("marks included and excluded tags, expanded categories, and each category's match mode", () => {
    const blocks = filterTagCategories(
      model,
      filter({ selectedTags: ["beach"], excludedTags: ["BOB"], categoryLocalMatchModes: { people: TAG_MATCH_MODE.Or } }),
      new Set(["people"])
    );
    expect(blocks[0]!.chips).toEqual([{ name: "Beach", included: true, excluded: false }]);
    expect(blocks[0]!.collapsed).toBe(true);
    expect(blocks[2]).toMatchObject({ collapsed: false, localMode: TAG_MATCH_MODE.Or });
    expect(blocks[2]!.chips[1]).toEqual({ name: "Bob", included: false, excluded: true });
  });

  it("counts each category's tags the filter uses, and marks one whose tags differ from the applied filter", () => {
    const applied = filter({ selectedTags: ["beach"], excludedTags: ["bob"] });
    const same = filterTagCategories(model, applied, new Set(), applied);
    expect(same.map((block) => [block.name, block.inUse, block.unsaved])).toEqual([
      ["Places", 1, false],
      ["mood", 0, false],
      ["People", 1, false]
    ]);
    // Bob moves from excluded to included, and Alice is excluded: People changes, and Places stays as applied.
    const working = filter({ selectedTags: ["beach", "Bob"], excludedTags: ["alice"] });
    const changed = filterTagCategories(model, working, new Set(), applied);
    expect(changed.map((block) => [block.name, block.inUse, block.unsaved])).toEqual([
      ["Places", 1, false],
      ["mood", 0, false],
      ["People", 2, true]
    ]);
    // Without an applied filter, the filter is its own.
    expect(filterTagCategories(model, working, new Set()).some((block) => block.unsaved)).toBe(false);
  });

  it("puts filter tags the catalog does not have last, in an Uncategorized row", () => {
    const blocks = filterTagCategories(
      model,
      filter({ selectedTags: ["Ghost", "beach"], excludedTags: ["Ghost", "Alps"], categoryLocalMatchModes: { "": TAG_MATCH_MODE.Or } }),
      new Set([UNCATEGORIZED_COLLAPSE_KEY])
    );
    expect(blocks.at(-1)).toEqual({
      id: null,
      name: "Uncategorized",
      collapseKey: UNCATEGORIZED_COLLAPSE_KEY,
      collapsed: false,
      localMode: TAG_MATCH_MODE.Or,
      chips: [
        { name: "Alps", included: false, excluded: true },
        { name: "Ghost", included: true, excluded: true }
      ],
      inUse: 2,
      unsaved: false
    });
    expect(filterTagCategories(null, filter({ selectedTags: ["Ghost"] }), new Set()).map((block) => block.name)).toEqual([
      "Uncategorized"
    ]);
    expect(filterTagCategories(null, filter(), new Set())).toEqual([]);
  });

  it("leaves out the categories and tags a profile hides, and a filter's hidden tags aren't ones the catalog doesn't have", () => {
    // The profile hides Beach itself, and mood, so Calm with it.
    const hidden: ProfileHidden = { ownTags: new Set(["beach"]), tags: new Set(["beach", "calm"]), categories: new Set(["mood"]), presets: new Set() };
    const working = filter({ selectedTags: ["Beach", "Ghost"], excludedTags: ["calm", "Bob"] });
    const blocks = filterTagCategories(model, working, new Set(), working, hidden);
    expect(blocks.map((block) => [block.name, block.chips.map((chip) => chip.name)])).toEqual([
      ["People", ["alice", "Bob"]],
      ["Uncategorized", ["Ghost"]]
    ]);
    // Places has only Beach, so it is left out, as a category without tags is.
    const onlyHidden = filterTagCategories(model, filter({ selectedTags: ["Beach"] }), new Set(), filter(), hidden);
    expect(onlyHidden.map((block) => block.name)).toEqual(["People"]);
    expect(filterTagCategories(model, filter(), new Set(), filter(), { ...hidden, categories: new Set(["people", "places", "mood"]) })).toEqual([]);
  });
});

describe("sources", () => {
  it("names a source by its display name, or its folder without one", () => {
    expect(sourceName({ displayName: "Videos", rootPath: "/media/videos" })).toBe("Videos");
    expect(sourceName({ displayName: null, rootPath: "/media/videos" })).toBe("/media/videos");
  });

  it("labels a source by its display name and its folder, or whichever it has, then its id", () => {
    expect(SOURCES.map(sourceLabel)).toEqual(["Movies (C:\\movies)", "C:\\photos", "source-3"]);
    expect(sourceLabel(testSource({ id: "s", displayName: "C:\\movies", rootPath: "C:\\movies" }))).toBe("C:\\movies");
    expect(sourceLabel(testSource({ id: "s", displayName: "Movies" }))).toBe("Movies");
  });
});

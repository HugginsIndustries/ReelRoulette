import { compareTagNames } from "../library/tagNameOrder";
import { shownCatalog, type ProfileHidden } from "../profiles/profileVisibility";
import { categoriesWithTags } from "../tags/tagEditorModel";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";
import {
  DATE_RANGE_PRESETS,
  EARLIEST_DAY,
  LATEST_DAY,
  isDayText,
  isDayWithinLimits,
  type FilterDateRange,
  type FilterDateRangePreset
} from "./filterDateRange";
import {
  AUDIO_FILTER,
  MEDIA_TYPE_FILTER,
  TAG_MATCH_MODE,
  cloneFilterState,
  filterStateFromApiObject,
  formatDurationForDisplay,
  parseTypedDuration,
  withoutAndLocalModes,
  type ApiFilterState,
  type AudioFilterMode,
  type FilterState,
  type FlagFilterMode,
  type MediaTypeFilter,
  type PresetRow,
  type TagMatchMode
} from "./filterStateModel";
import type { PresetLoop } from "./presetWrites";

/** The key the Uncategorized row's collapsed state is stored under. */
export const UNCATEGORIZED_COLLAPSE_KEY = "__filter_uncategorized__";

/** The General tab's Basic Filters, each a checkbox, in the order they show. */
export const BASIC_FILTERS: readonly {
  id: string;
  field: "onlyNeverPlayed" | "onlyKnownDuration" | "onlyKnownLoudness" | "onlyBrowserPlayable";
  label: string;
}[] = [
  { id: "filter-never-played", field: "onlyNeverPlayed", label: "Only never played" },
  { id: "filter-known-dur", field: "onlyKnownDuration", label: "Only videos with known duration" },
  { id: "filter-known-loud", field: "onlyKnownLoudness", label: "Only videos with known loudness" },
  { id: "filter-browser-playable", field: "onlyBrowserPlayable", label: "Only files this browser can play" }
];

/** The rating filters' labels, which the Filters line names them by too. */
export const ONLY_UNRATED_LABEL = "Only unrated";
export const MIN_RATING_LABEL = "Min Rating";

/** The General tab's media type choices. The first is no filter. */
export const MEDIA_TYPES = [
  { value: MEDIA_TYPE_FILTER.All, label: "All (Videos and Photos)" },
  { value: MEDIA_TYPE_FILTER.VideosOnly, label: "Videos only" },
  { value: MEDIA_TYPE_FILTER.PhotosOnly, label: "Photos only" }
] as const;

/** The General tab's audio choices. The first is no filter. */
export const AUDIO_FILTERS = [
  { value: AUDIO_FILTER.PlayAll, label: "All videos" },
  { value: AUDIO_FILTER.WithAudioOnly, label: "Only videos with audio" },
  { value: AUDIO_FILTER.WithoutAudioOnly, label: "Only videos without audio" }
] as const;

/** What a date filter's dropdown offers: Any time, which is null, a preset, or Custom range. */
export type DateRangeChoice = FilterDateRangePreset | "custom" | null;

/** A date filter dropdown's choices, in the order it offers them. */
export const DATE_RANGE_CHOICES: readonly { value: DateRangeChoice; label: string }[] = [
  { value: null, label: "Any time" },
  ...DATE_RANGE_PRESETS.map(({ value, label }) => ({ value, label })),
  { value: "custom", label: "Custom range" }
];

/** The General tab's date filters, in the order they show, each with the label the Filters line names it by too. */
export const DATE_FILTERS: readonly { range: "added" | "created"; field: "addedRange" | "createdRange"; label: string }[] = [
  { range: "added", field: "addedRange", label: "Added" },
  { range: "created", field: "createdRange", label: "Created" }
];

/**
 * A date filter's fields: its choice, and the From and To dates of a custom range, each YYYY-MM-DD or empty. The dates
 * stay while another choice is made, so choosing Custom range again brings them back, until Apply clears them.
 */
export interface DateRangeDraft {
  choice: DateRangeChoice;
  fromText: string;
  toText: string;
}

/** A media source as `GET /api/sources` returns it. */
export interface FilterSource {
  id: string;
  displayName?: string | null;
  rootPath?: string | null;
  isEnabled?: boolean;
}

/** The tag catalog as `POST /api/tag-editor/model` returns it. */
export interface FilterTagModel {
  categories?: Array<{ id: string; name: string; sortOrder?: number | null }>;
  tags?: Array<{ name: string; categoryId: string }>;
}

/** What the Favorites or Blacklisted dropdown offers: the mode its filter takes while its checkbox is on. */
export type FlagFilterChoice = Exclude<FlagFilterMode, "off">;

/** The dropdown's choice for a filter that is off: Favorites shows only, and Blacklisted shows excluded. */
const DEFAULT_FAVORITES_CHOICE: FlagFilterChoice = "only";
const DEFAULT_BLACKLISTED_CHOICE: FlagFilterChoice = "excluded";

/**
 * What the General tab's fields show. It is filled from the working filter when the dialog opens or starts over,
 * and otherwise keeps what the user left, such as a duration that is not valid, a Favorites or Blacklisted choice
 * whose checkbox is off, or a custom range's dates while another choice is made, which the working filter cannot hold.
 * An empty duration means no limit.
 */
export interface GeneralDraft {
  favoritesOn: boolean;
  favoritesChoice: FlagFilterChoice;
  blacklistedOn: boolean;
  blacklistedChoice: FlagFilterChoice;
  onlyNeverPlayed: boolean;
  onlyKnownDuration: boolean;
  onlyKnownLoudness: boolean;
  onlyBrowserPlayable: boolean;
  onlyUnrated: boolean;
  /** The minimum rating in stars, or null for none. */
  minRating: number | null;
  mediaTypeFilter: MediaTypeFilter;
  audioFilter: AudioFilterMode;
  minText: string;
  maxText: string;
  added: DateRangeDraft;
  created: DateRangeDraft;
  /** Whether each source is checked, in the order of the sources list. */
  sourceChecked: boolean[];
  /**
   * The filter's source list the fields were filled from. While the same sources are checked again, the working
   * filter keeps this list as it was, so a preset that names every source still matches.
   */
  startSourceIds: string[];
}

export type TagChipAction = "include" | "exclude";

export interface FilterTagChip {
  name: string;
  included: boolean;
  excluded: boolean;
}

/** One category on the Tags tab. */
export interface FilterTagCategory {
  /** The category id, or null for the Uncategorized row of filter tags the catalog does not have. */
  id: string | null;
  name: string;
  /** The key this device remembers it expanded under. */
  collapseKey: string;
  collapsed: boolean;
  localMode: TagMatchMode;
  chips: FilterTagChip[];
  /** How many of its tags the filter includes or excludes, which its header shows while above 0. */
  inUse: number;
  /** One of its tags is included or excluded differently from the applied filter, until Apply. */
  unsaved: boolean;
}

export function namesEqualIgnoringCase(a: string, b: string): boolean {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

export function containsIgnoringCase(list: readonly string[], value: string): boolean {
  return list.some((entry) => namesEqualIgnoringCase(entry, value));
}

function removeIgnoringCase(list: string[], value: string): void {
  const index = list.findIndex((entry) => namesEqualIgnoringCase(entry, value));
  if (index >= 0) {
    list.splice(index, 1);
  }
}

/** A source turned off on the server's tooltip, on its row and its Only this source, since its check can't change. */
export const SOURCE_OFF_REASON = "This source is turned off on the server";

/** A source's name and, when it has a different one, its folder: "Videos (/media/videos)". */
export function sourceLabel(source: FilterSource): string {
  const name = source.displayName || "";
  const path = source.rootPath || "";
  if (name && path && name !== path) {
    return `${name} (${path})`;
  }
  return name || path || source.id;
}

function flagChoice(mode: FlagFilterMode, fallback: FlagFilterChoice): FlagFilterChoice {
  return mode === "off" ? fallback : mode;
}

function flagMode(on: boolean, choice: FlagFilterChoice): FlagFilterMode {
  return on ? choice : "off";
}

function dateRangeDraft(range: FilterDateRange | null): DateRangeDraft {
  if (range !== null && typeof range === "object") {
    return { choice: "custom", fromText: range.from, toText: range.to };
  }
  return { choice: range, fromText: "", toText: "" };
}

export function generalDraftFromFilter(filter: FilterState, sources: readonly FilterSource[]): GeneralDraft {
  return {
    favoritesOn: filter.favoritesMode !== "off",
    favoritesChoice: flagChoice(filter.favoritesMode, DEFAULT_FAVORITES_CHOICE),
    blacklistedOn: filter.blacklistedMode !== "off",
    blacklistedChoice: flagChoice(filter.blacklistedMode, DEFAULT_BLACKLISTED_CHOICE),
    onlyNeverPlayed: filter.onlyNeverPlayed,
    onlyKnownDuration: filter.onlyKnownDuration,
    onlyKnownLoudness: filter.onlyKnownLoudness,
    onlyBrowserPlayable: filter.onlyBrowserPlayable,
    onlyUnrated: filter.onlyUnrated,
    minRating: filter.minRating,
    mediaTypeFilter: filter.mediaTypeFilter,
    audioFilter: filter.audioFilter,
    minText: filter.minDurationSeconds != null ? formatDurationForDisplay(filter.minDurationSeconds) : "",
    maxText: filter.maxDurationSeconds != null ? formatDurationForDisplay(filter.maxDurationSeconds) : "",
    added: dateRangeDraft(filter.addedRange),
    created: dateRangeDraft(filter.createdRange),
    sourceChecked: sourcesChecked(filter.includedSourceIds, sources),
    startSourceIds: [...filter.includedSourceIds]
  };
}

/** Whether each source is checked for a filter's source list. An empty list checks every source. */
function sourcesChecked(sourceIds: readonly string[], sources: readonly FilterSource[]): boolean[] {
  return sources.map((source) => sourceIds.length === 0 || containsIgnoringCase(sourceIds, source.id));
}

/**
 * The General fields' source checks for a source list loaded again. A source already shown keeps its check, by id, so
 * checks the working filter doesn't hold, as while no source is checked, stay; a new source is checked as `filter`
 * includes it.
 */
export function sourceChecksForLoaded(
  draft: GeneralDraft,
  shown: readonly FilterSource[],
  loaded: readonly FilterSource[],
  filter: FilterState
): boolean[] {
  const fromFilter = sourcesChecked(filter.includedSourceIds, loaded);
  return loaded.map((source, index) => {
    const before = shown.findIndex((other) => namesEqualIgnoringCase(other.id, source.id));
    return before >= 0 ? !!draft.sourceChecked[before] : fromFilter[index]!;
  });
}

/**
 * A duration as its field reads, empty as no limit, or the working filter's duration while the text is not valid. The
 * preset the dialog is named for follows the working filter, so text that is not valid doesn't change it, and the
 * problem holds the actions that would use the duration.
 */
function draftDurationOrKept(text: string, kept: number | null): number | null {
  const seconds = parseTypedDuration(text);
  return seconds === "invalid" ? kept : seconds;
}

/** A date filter's range as its fields read, or "invalid" while it is a custom range with a problem. */
function draftDateRange(range: DateRangeDraft): FilterDateRange | null | "invalid" {
  if (range.choice !== "custom") {
    return range.choice;
  }
  const problems = dateRangeProblems(range);
  return problems.from || problems.to ? "invalid" : { from: range.fromText, to: range.toText };
}

/**
 * A date filter's range as its fields read, or the working filter's range while it is a custom range with a problem,
 * as while a date is typed. The preset the dialog is named for follows the working filter, so a date passing through a
 * problem doesn't change it, and the problem holds the actions that would use the range.
 */
function draftDateRangeOrKept(range: DateRangeDraft, kept: FilterDateRange | null): FilterDateRange | null {
  const read = draftDateRange(range);
  return read === "invalid" ? kept : read;
}

/**
 * The General tab's fields after Apply: a date filter not on Custom range drops the dates its fields kept, as the
 * applied filter has none.
 */
export function generalDraftAfterApply(draft: GeneralDraft): GeneralDraft {
  const cleared = (range: DateRangeDraft): DateRangeDraft => (range.choice === "custom" ? range : { ...range, fromText: "", toText: "" });
  return { ...draft, added: cleared(draft.added), created: cleared(draft.created) };
}

/**
 * Whether no source the user can check is checked while there is one, which matches nothing. A source turned off on
 * the server can't be checked or unchecked, and the server skips its files, so only the other sources count.
 */
function noEnabledSourceChecked(draft: GeneralDraft, sources: readonly FilterSource[]): boolean {
  const enabled = sources.flatMap((source, index) => (source.isEnabled === false ? [] : [!!draft.sourceChecked[index]]));
  return enabled.length > 0 && !enabled.includes(true);
}

/**
 * The working filter with the General tab's fields read into it. Sources checked as they were filled keep the list
 * they were filled from; otherwise, when every source is checked, none is stored. While no enabled source is checked,
 * the working filter keeps its sources, as it keeps a duration whose text is not valid, and the problem holds the
 * actions that would use them.
 */
export function filterWithGeneralDraft(
  filter: FilterState,
  draft: GeneralDraft,
  sources: readonly FilterSource[]
): FilterState {
  const next = cloneFilterState(filter);
  next.favoritesMode = flagMode(draft.favoritesOn, draft.favoritesChoice);
  next.blacklistedMode = flagMode(draft.blacklistedOn, draft.blacklistedChoice);
  next.onlyNeverPlayed = draft.onlyNeverPlayed;
  next.onlyKnownDuration = draft.onlyKnownDuration;
  next.onlyKnownLoudness = draft.onlyKnownLoudness;
  next.onlyBrowserPlayable = draft.onlyBrowserPlayable;
  next.onlyUnrated = draft.onlyUnrated;
  next.minRating = draft.minRating;
  next.mediaTypeFilter = draft.mediaTypeFilter;
  next.audioFilter = draft.audioFilter;
  next.minDurationSeconds = draftDurationOrKept(draft.minText, next.minDurationSeconds);
  next.maxDurationSeconds = draftDurationOrKept(draft.maxText, next.maxDurationSeconds);
  next.addedRange = draftDateRangeOrKept(draft.added, next.addedRange);
  next.createdRange = draftDateRangeOrKept(draft.created, next.createdRange);
  if (noEnabledSourceChecked(draft, sources)) {
    return next;
  }
  const startChecked = sourcesChecked(draft.startSourceIds, sources);
  if (startChecked.every((checked, index) => checked === !!draft.sourceChecked[index])) {
    next.includedSourceIds = [...draft.startSourceIds];
    return next;
  }
  const checked = sources.filter((_, index) => draft.sourceChecked[index]).map((source) => source.id);
  next.includedSourceIds = checked.length === sources.length ? [] : checked;
  return next;
}

/**
 * The filter with each duration and date range as its General fields read, so a duration still being typed, which
 * typing doesn't read into the working filter, counts as it shows: empty text is no limit. Null while a duration's
 * text isn't valid, a custom range has a problem, or no enabled source is checked, which differs from every filter.
 */
export function filterAsFieldsRead(filter: FilterState, draft: GeneralDraft, sources: readonly FilterSource[]): FilterState | null {
  const min = parseTypedDuration(draft.minText);
  const max = parseTypedDuration(draft.maxText);
  const added = draftDateRange(draft.added);
  const created = draftDateRange(draft.created);
  if (min === "invalid" || max === "invalid" || added === "invalid" || created === "invalid" || noEnabledSourceChecked(draft, sources)) {
    return null;
  }
  return { ...cloneFilterState(filter), minDurationSeconds: min, maxDurationSeconds: max, addedRange: added, createdRange: created };
}

/**
 * The filter dialog's fields that can hold a value that is not valid. The flag modes are the Favorites and Blacklisted
 * filters, and the rating filters are Only unrated and Min Rating, each checked as a pair. The sources are the enabled
 * sources' checkboxes, checked together. The date fields are each date filter's From and To.
 */
export type FilterField =
  | "flagModes"
  | "ratingFilters"
  | "sources"
  | "minDuration"
  | "maxDuration"
  | "addedFrom"
  | "addedTo"
  | "createdFrom"
  | "createdTo"
  | "newPresetName";

/** The General fields, in their order on screen. */
const GENERAL_FIELDS = ["flagModes", "ratingFilters", "sources", "minDuration", "maxDuration", "addedFrom", "addedTo", "createdFrom", "createdTo"] as const;

/** The filter dialog's actions that use those fields. */
export type FilterAction = "apply" | "addPreset" | "updatePreset";

/** The fields each action uses, in the order a held action moves to them, which is their order on screen. */
export const FILTER_ACTION_FIELDS: Readonly<Record<FilterAction, readonly FilterField[]>> = {
  apply: GENERAL_FIELDS,
  addPreset: ["newPresetName", ...GENERAL_FIELDS],
  updatePreset: GENERAL_FIELDS
};

/** The fields right next to each action, any problem in which disables it: Add Preset's name sits beside it. */
export const FILTER_ACTION_BESIDE: Readonly<Record<FilterAction, readonly FilterField[]>> = {
  apply: [],
  addPreset: ["newPresetName"],
  updatePreset: []
};

/** The fields in the General section, which can hold an action from another section. */
export type GeneralField = Exclude<FilterField, "newPresetName">;

/** The dialog section each field is in. */
export const FILTER_FIELD_SECTION: Readonly<Record<FilterField, "general" | "presets">> = {
  ...(Object.fromEntries(GENERAL_FIELDS.map((field) => [field, "general"])) as Record<GeneralField, "general">),
  newPresetName: "presets"
};

export const DURATION_PROBLEM = "Use MM:SS, HH:MM:SS, or seconds.";

/** A maximum duration below the minimum matches nothing. The same length in both is allowed. */
export const DURATION_ORDER_PROBLEM = "Use a maximum at or above the minimum.";

/** A custom range needs both dates, from the years the server can resolve, and must not end before it starts. */
export const DATE_START_PROBLEM = "Choose a start date.";
export const DATE_END_PROBLEM = "Choose an end date.";
export const DATE_ORDER_PROBLEM = "Choose an end date on or after the start date.";
export const DATE_YEARS_PROBLEM = `Choose a date from ${EARLIEST_DAY.slice(0, 4)} to ${LATEST_DAY.slice(0, 4)}.`;

/** A preset name another preset has, ignoring case. */
export const PRESET_NAME_PROBLEM = "Use a name no other preset has.";

/** A preset name only a preset the active profile hides has, which the tab doesn't list. */
export const HIDDEN_PRESET_NAME_PROBLEM = "Use a name no other preset has. A preset this profile hides has it.";

/** Whether the active profile shows a preset, by id. */
export type PresetShown = (id: string) => boolean;

const everyPresetShown: PresetShown = () => true;

/**
 * Why Add Preset and Update are disabled while the filter is the profile's default one or the built-in one, which no
 * preset may hold.
 */
export const DEFAULT_FILTER_PRESET_REASON = "Choose a filter to save as a preset.";

/** Why Add Preset and Update are disabled while a preset already has the filter, which no two presets may share. */
export function sharedFilterReason(name: string): string {
  return `Preset "${name}" already has this filter.`;
}

/**
 * Why Add Preset and Update are disabled in a profile while a preset it hides has the filter as the server would
 * store it, which it refuses, without naming the hidden preset.
 */
export const HIDDEN_PRESET_FILTER_REASON = "A preset this profile hides already has this filter.";

/** Why Update on None, which writes into the profile's default filter, is disabled while the filter is that one. */
export const DEFAULT_FILTER_ALREADY_REASON = "This is the default filter already.";

/** Favorites only with Blacklisted only matches nothing, since the app never lets an item be both. */
export const FLAG_MODES_PROBLEM = "Nothing is both a favorite and blacklisted. Use excluded for one of them.";

/** Only unrated with a minimum rating matches nothing, since a minimum leaves unrated files out. */
export const RATING_FILTERS_PROBLEM = "Nothing unrated has a minimum rating. Clear one of them.";

/** No enabled source checked matches nothing. */
export const SOURCES_PROBLEM = "Check at least one source.";

function durationProblem(text: string): FieldProblem | null {
  return parseTypedDuration(text) === "invalid" ? { message: DURATION_PROBLEM } : null;
}

/** The maximum duration's problem: its text's first, then a maximum below the minimum. An empty side is no limit. */
function maxDurationProblem(minText: string, maxText: string): FieldProblem | null {
  const problem = durationProblem(maxText);
  if (problem) {
    return problem;
  }
  const [min, max] = [parseTypedDuration(minText), parseTypedDuration(maxText)];
  return typeof min === "number" && typeof max === "number" && max < min ? { message: DURATION_ORDER_PROBLEM } : null;
}

function dayProblem(text: string, emptyMessage: string): FieldProblem | null {
  // A date field holds a day or nothing.
  if (!isDayText(text)) {
    return { message: emptyMessage };
  }
  return isDayWithinLimits(text) ? null : { message: DATE_YEARS_PROBLEM };
}

/**
 * The problems of a date filter's From and To, which only Custom range has. An emptied date is flagged, since the range
 * needs both, and so is a To before its From.
 */
function dateRangeProblems(range: DateRangeDraft): { from: FieldProblem | null; to: FieldProblem | null } {
  if (range.choice !== "custom") {
    return { from: null, to: null };
  }
  const to = dayProblem(range.toText, DATE_END_PROBLEM);
  // Days written YYYY-MM-DD order as text does.
  const reversed = !to && isDayText(range.fromText) && range.toText < range.fromText;
  return { from: dayProblem(range.fromText, DATE_START_PROBLEM), to: reversed ? { message: DATE_ORDER_PROBLEM } : to };
}

/**
 * The problem of a name another preset than the one with `ownId` has, ignoring case, or null. Every preset counts, those
 * the active profile hides included, and a name only a hidden one has says so, since the tab doesn't list it.
 */
function takenPresetNameProblem(name: string, presets: readonly PresetRow[], ownId: string | null, shown: PresetShown): FieldProblem | null {
  const taken = presets.filter((row) => row.id !== ownId && namesEqualIgnoringCase(row.name, name));
  if (taken.length === 0) {
    return null;
  }
  return { message: taken.some((row) => shown(row.id)) ? PRESET_NAME_PROBLEM : HIDDEN_PRESET_NAME_PROBLEM };
}

/**
 * Each field's problem, or null while its value is valid. An empty duration is valid: it means no limit. An empty date
 * of a custom range is flagged. The sources, which the draft's checkboxes follow, say which sources count. The new
 * preset name is checked against every preset, `shown` saying which ones the active profile shows.
 */
export function filterFieldProblems(
  draft: GeneralDraft,
  sources: readonly FilterSource[],
  newPresetName: string,
  presets: readonly PresetRow[],
  shown: PresetShown = everyPresetShown
): Record<FilterField, FieldProblem | null> {
  const name = newPresetName.trim();
  const bothOnly =
    draft.favoritesOn && draft.favoritesChoice === "only" && draft.blacklistedOn && draft.blacklistedChoice === "only";
  const added = dateRangeProblems(draft.added);
  const created = dateRangeProblems(draft.created);
  return {
    flagModes: bothOnly ? { message: FLAG_MODES_PROBLEM } : null,
    ratingFilters: draft.onlyUnrated && draft.minRating !== null ? { message: RATING_FILTERS_PROBLEM } : null,
    sources: noEnabledSourceChecked(draft, sources) ? { message: SOURCES_PROBLEM } : null,
    minDuration: durationProblem(draft.minText),
    maxDuration: maxDurationProblem(draft.minText, draft.maxText),
    addedFrom: added.from,
    addedTo: added.to,
    createdFrom: created.from,
    createdTo: created.to,
    newPresetName: !name ? EMPTY_FIELD : takenPresetNameProblem(name, presets, null, shown)
  };
}

/**
 * The problem of the name typed in Edit Preset for the preset with `id`, or null while it is valid: empty, or another
 * preset's name, ignoring case, a preset the active profile hides included, as `shown` says. The preset's own name is
 * valid, in any case.
 */
export function editPresetNameProblem(text: string, presets: readonly PresetRow[], id: string, shown: PresetShown = everyPresetShown): FieldProblem | null {
  const name = text.trim();
  return name ? takenPresetNameProblem(name, presets, id, shown) : EMPTY_FIELD;
}

/** Names in quotes, as `"A" and "B"` or `"A", "B", and "C"`. */
function quotedNames(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length <= 2 ? quoted.join(" and ") : `${quoted.slice(0, -1).join(", ")}, and ${quoted.at(-1)}`;
}

/**
 * Why a loop of presets blocks Apply, naming each preset in it, in the tab's order, and its log line, which leaves
 * their names out.
 */
export function presetLoopReason(loop: PresetLoop, presets: readonly PresetRow[]): { text: string; logText: string } {
  const names = loop.ids.map((id) => presets.find((row) => row.id === id)?.name ?? id);
  const [what, other, finish] = loop.kind === "names" ? ["names", "another name", "rename it"] : ["filters", "another filter", "update it"];
  return {
    text: `Presets ${quotedNames(names)} would take each other's ${what}. Apply in two steps: give one of them ${other}, apply, then ${finish}.`,
    logText: `Presets would take each other's ${what}. Apply in two steps.`
  };
}

/**
 * Why a General field holds an action, which the action's title says. The new preset name
 * never holds Add Preset: it sits beside it, so it disables it.
 */
export function filterHeldReason(action: FilterAction, field: GeneralField): string {
  const ending = action === "apply" ? "to apply" : "first";
  if (field === "flagModes") {
    return `Change Favorites or Blacklisted ${ending}.`;
  }
  if (field === "ratingFilters") {
    return `Clear ${ONLY_UNRATED_LABEL} or ${MIN_RATING_LABEL} ${ending}.`;
  }
  if (field === "sources") {
    return `Check at least one source ${ending}.`;
  }
  const date = DATE_FILTERS.find(({ range }) => field === `${range}From` || field === `${range}To`);
  if (date) {
    return `Correct the ${date.label} dates ${ending}.`;
  }
  return `Correct the ${field === "minDuration" ? "minimum" : "maximum"} duration ${ending}.`;
}

/** Includes or excludes a tag, or clears it when it already is. Including takes it out of the excluded tags, and the other way round. */
export function toggleFilterTag(filter: FilterState, tag: string, action: TagChipAction): FilterState {
  const next = cloneFilterState(filter);
  const [own, other] = action === "include" ? [next.selectedTags, next.excludedTags] : [next.excludedTags, next.selectedTags];
  if (containsIgnoringCase(own, tag)) {
    removeIgnoringCase(own, tag);
  } else {
    removeIgnoringCase(other, tag);
    own.push(tag);
  }
  return next;
}

/**
 * The Tags tab's categories by sort order and then name, each with its tags by name; categories without tags
 * are left out. Filter tags the catalog does not have come last, in an Uncategorized row. In a profile, the categories
 * and tags it hides, `hidden`, are left out, and a filter's tag the catalog has but the profile hides isn't one the
 * catalog doesn't have.
 */
export function filterTagCategories(
  model: FilterTagModel | null,
  filter: FilterState,
  expanded: ReadonlySet<string>,
  applied: FilterState = filter,
  hidden: ProfileHidden | null = null
): FilterTagCategory[] {
  const chip = (name: string): FilterTagChip => ({
    name,
    included: containsIgnoringCase(filter.selectedTags, name),
    excluded: containsIgnoringCase(filter.excludedTags, name)
  });
  const changed = (name: string): boolean => {
    const now = chip(name);
    return now.included !== containsIgnoringCase(applied.selectedTags, name) || now.excluded !== containsIgnoringCase(applied.excludedTags, name);
  };
  const counts = (names: readonly string[]) => {
    const chips = names.map(chip);
    return {
      chips,
      inUse: chips.filter((entry) => entry.included || entry.excluded).length,
      unsaved: names.some(changed)
    };
  };

  const catalog = { categories: model?.categories || [], tags: model?.tags || [] };
  const catalogNames = new Set(
    categoriesWithTags(catalog.categories, catalog.tags).flatMap(({ names }) => names.map((name) => String(name).toLowerCase()))
  );
  const shown = shownCatalog(catalog, hidden);
  const blocks: FilterTagCategory[] = [];
  for (const { category, names } of categoriesWithTags(shown.categories, shown.tags)) {
    const collapseKey = String(category.id ?? "");
    blocks.push({
      id: category.id,
      name: category.name,
      collapseKey,
      collapsed: !expanded.has(collapseKey),
      localMode: filter.categoryLocalMatchModes?.[category.id] ?? TAG_MATCH_MODE.And,
      ...counts(names)
    });
  }

  const missing = [...new Set([...filter.selectedTags, ...filter.excludedTags])]
    .filter((name) => !catalogNames.has(String(name).toLowerCase()))
    .sort(compareTagNames);
  if (missing.length > 0) {
    blocks.push({
      id: null,
      name: "Uncategorized",
      collapseKey: UNCATEGORIZED_COLLAPSE_KEY,
      collapsed: !expanded.has(UNCATEGORIZED_COLLAPSE_KEY),
      localMode: filter.categoryLocalMatchModes?.[""] ?? TAG_MATCH_MODE.And,
      ...counts(missing)
    });
  }
  return blocks;
}

/** The dialog's preset rows, by id, from the presets `GET /api/presets` returned. */
export function presetRowsFromApi(
  presets: readonly { id?: string; name?: string; filterState?: ApiFilterState | null }[]
): PresetRow[] {
  return (Array.isArray(presets) ? presets : [])
    .map((preset) => ({
      id: String(preset.id || ""),
      name: String(preset.name || preset.id || "").trim() || String(preset.id || ""),
      filterState: withoutAndLocalModes(filterStateFromApiObject(preset.filterState))
    }))
    .filter((row) => row.id && row.name);
}

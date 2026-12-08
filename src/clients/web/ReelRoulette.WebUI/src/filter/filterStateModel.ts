/**
 * WebUI filter state aligned with the server's FilterState JSON and its list filter parser.
 * Enums use numeric values (System.Text.Json default for C# enums).
 */

import { anchorOn, presetDisplayName, resolveAnchor, type PresetAnchor, type PresetMatch } from "../presets/presetHeading";
import { DEFAULT_PRESET_NAME, findPresetById, type PresetBase } from "../presets/presetNames";
import type { PresetHolding } from "../presets/presetWrites";
import { parseRating } from "../rating/rating";
import { splitDuration, twoDigits } from "../time/timeText";
import { copyDateRange, readDateRange, type FilterDateRange } from "./filterDateRange";
import type { components } from "../types/openapi.generated";

/** A filter state as it goes over the wire, holding durations as text. */
export type ApiFilterState = components["schemas"]["FilterState"];

export const AUDIO_FILTER = { PlayAll: 0, WithAudioOnly: 1, WithoutAudioOnly: 2 } as const;
export const MEDIA_TYPE_FILTER = { All: 0, VideosOnly: 1, PhotosOnly: 2 } as const;
export const TAG_MATCH_MODE = { And: 0, Or: 1 } as const;

export type AudioFilterMode = (typeof AUDIO_FILTER)[keyof typeof AUDIO_FILTER];
export type MediaTypeFilter = (typeof MEDIA_TYPE_FILTER)[keyof typeof MEDIA_TYPE_FILTER];
export type TagMatchMode = (typeof TAG_MATCH_MODE)[keyof typeof TAG_MATCH_MODE];

/** How the Favorites or Blacklisted filter treats its flag: ignored, required, or excluded. */
export type FlagFilterMode = NonNullable<ApiFilterState["favoritesMode"]>;

/** The years a year filter keeps, each end included, with either end open: a null end is no first or no last year. */
export interface FilterYearRange {
  from: number | null;
  to: number | null;
}

export interface FilterState {
  favoritesMode: FlagFilterMode;
  blacklistedMode: FlagFilterMode;
  onlyNeverPlayed: boolean;
  onlyKnownDuration: boolean;
  onlyKnownLoudness: boolean;
  onlyBrowserPlayable: boolean;
  /** Only items with no rating. */
  onlyUnrated: boolean;
  /** Only items rated at or above this many stars, from 0.5 to 5 in half-star steps, or null for no minimum. */
  minRating: number | null;
  audioFilter: AudioFilterMode;
  mediaTypeFilter: MediaTypeFilter;
  /** true = AND across categories, false = OR; null/absent treated as AND on server via Core */
  globalMatchMode: boolean | null;
  categoryLocalMatchModes: Record<string, TagMatchMode> | null;
  selectedTags: string[];
  excludedTags: string[];
  includedSourceIds: string[];
  minDurationSeconds: number | null;
  maxDurationSeconds: number | null;
  /** Only files whose date added falls in this range, or null for any time. */
  addedRange: FilterDateRange | null;
  /** Only files whose date created, their modified time, falls in this range, or null for any time. */
  createdRange: FilterDateRange | null;
  /** Only items whose year falls in this range, or null for any year. An item without a year is outside every range. */
  yearRange: FilterYearRange | null;
}

export function createDefaultFilterState(): FilterState {
  return {
    favoritesMode: "off",
    blacklistedMode: "excluded",
    onlyNeverPlayed: false,
    onlyKnownDuration: false,
    onlyKnownLoudness: false,
    onlyBrowserPlayable: false,
    onlyUnrated: false,
    minRating: null,
    audioFilter: AUDIO_FILTER.PlayAll,
    mediaTypeFilter: MEDIA_TYPE_FILTER.All,
    globalMatchMode: true,
    categoryLocalMatchModes: null,
    selectedTags: [],
    excludedTags: [],
    includedSourceIds: [],
    minDurationSeconds: null,
    maxDurationSeconds: null,
    addedRange: null,
    createdRange: null,
    yearRange: null
  };
}

/**
 * Whether a filter is the built-in default one, by the preset comparison, which the server lets no preset hold. Default
 * stands for the active profile's default filter, the built-in one until it has one of its own.
 */
export function isDefaultFilter(filter: FilterState): boolean {
  return filterStatesEqualForPresetMatch(filter, createDefaultFilterState());
}

/** A preset's filter, as the preset dropdown applies it. */
export function presetFilter(preset: { filterState?: ApiFilterState | null }): FilterState {
  return withoutAndLocalModes(filterStateFromApiObject(preset.filterState));
}

export const HEADER_PRESET_STARRED_VALUE = "\u0000starred";

export interface PresetListEntry {
  label: string;
  value: string;
}

export type HeaderPresetPick = "keep" | "default" | "named";

/**
 * A filter as the preset matches compare it: as the active profile sees it, without its conditions on the tags and
 * sources the profile hides, so the "modified" marker ignores them. The identity outside a profile that hides any.
 */
export type FilterView = (filter: FilterState) => FilterState;

const asItIs: FilterView = (filter) => filter;

/** Whether two filters match by the preset comparison, as `view` sees them. */
export function sameFilterSeen(a: FilterState, b: FilterState, view: FilterView = asItIs): boolean {
  return filterStatesEqualForPresetMatch(view(a), view(b));
}

/**
 * Whether `filter` is the saved preset's own filter, unchanged, as the preset dropdown shows it without a star, the two
 * compared as `view` sees them.
 */
export function isPresetOwnFilter(
  filter: FilterState,
  presets: readonly { id: string; name: string; filterState?: ApiFilterState | null }[],
  id: string | null,
  view: FilterView = asItIs
): boolean {
  const preset = id === null ? undefined : findPresetById(presets, id);
  return !!preset && sameFilterSeen(presetFilter(preset), filter, view);
}

/** How `current` compares with the presets and the active profile's default filter, as `view` sees them. */
function filterMatch(current: FilterState, defaultFilter: FilterState, view: FilterView): PresetMatch<{ id: string; name: string; filterState: FilterState }> {
  return {
    isDefault: sameFilterSeen(current, defaultFilter, view),
    isPresets: (preset) => sameFilterSeen(preset.filterState, current, view)
  };
}

/**
 * Default for the active profile's default filter, `defaultFilter`, the first preset whose filter matches, as `view`
 * sees them, or else the previous preset, starred, as `resolveAnchor` says. A server match is not consulted here.
 */
export function resolvePresetAnchor(
  current: FilterState,
  presets: readonly { id: string; name: string; filterState: FilterState }[],
  previousBase: string | null | undefined,
  defaultFilter: FilterState,
  view: FilterView = asItIs
): PresetAnchor {
  return resolveAnchor(filterMatch(current, defaultFilter, view), presets, previousBase);
}

/**
 * The preset with `baseId`, or Default for null, starred while the filter differs from that preset's filter, or from
 * the active profile's default filter, `defaultFilter`, for Default, as `view` sees them. A null filter, such as one
 * whose duration text isn't valid, differs from every filter.
 */
export function presetAnchorForFilter(
  filter: FilterState | null,
  presets: readonly { id: string; name: string; filterState: FilterState }[],
  baseId: string | null,
  defaultFilter: FilterState,
  view: FilterView = asItIs
): PresetAnchor {
  return anchorOn(filter && filterMatch(filter, defaultFilter, view), presets, baseId);
}

export function buildHeaderPresetOptions(
  anchor: PresetAnchor,
  presets: readonly { id: string; name: string }[]
): { entries: PresetListEntry[]; selectedValue: string } {
  const entries: PresetListEntry[] = [];
  if (anchor.starred) {
    entries.push({ label: anchor.label, value: HEADER_PRESET_STARRED_VALUE });
  }
  entries.push({ label: DEFAULT_PRESET_NAME, value: "" });
  for (const preset of presets) {
    const name = presetDisplayName(preset);
    if (!name) {
      continue;
    }
    entries.push({ label: name, value: preset.id });
  }
  if (anchor.starred) {
    return { entries, selectedValue: HEADER_PRESET_STARRED_VALUE };
  }
  return { entries, selectedValue: (anchor.baseId && findPresetById(presets, anchor.baseId)?.id) || "" };
}

export function headerPresetPick(value: string | null | undefined): HeaderPresetPick {
  if (value === HEADER_PRESET_STARRED_VALUE) {
    return "keep";
  }
  if (!String(value || "").trim()) {
    return "default";
  }
  return "named";
}

/**
 * The preset id the filter dialog's heading names, Default for the active profile's default filter, `defaultFilter`.
 * The previous base is the dialog's, after the heading has followed the working filter.
 */
export function dialogPresetBase(
  working: FilterState,
  presets: readonly { id: string; name: string; filterState: FilterState }[],
  dialogBase: string | null | undefined,
  defaultFilter: FilterState,
  view: FilterView = asItIs
): string | null {
  return resolvePresetAnchor(working, presets, dialogBase, defaultFilter, view).baseId;
}

export interface HeaderPresetList {
  filter: FilterState;
  /** The preset the filter is named for, by id, or null for Default. */
  baseId: string | null;
  entries: PresetListEntry[];
  selectedValue: string;
}

/**
 * The preset dropdown for `filter`, Default naming the active profile's default filter, `defaultFilter`, the filters
 * compared as `view` sees them.
 */
export function headerPresetListForFilter(
  filter: FilterState,
  presets: readonly { id: string; name: string; filterState?: ApiFilterState | null }[],
  previousBase: string | null | undefined,
  defaultFilter: FilterState,
  view: FilterView = asItIs
): HeaderPresetList {
  const anchor = resolvePresetAnchor(filter, presetRows(presets), previousBase, defaultFilter, view);
  const options = buildHeaderPresetOptions(anchor, presets);
  return {
    filter: cloneFilterState(filter),
    baseId: anchor.baseId,
    entries: options.entries,
    selectedValue: options.selectedValue
  };
}

/**
 * Default, which applies the active profile's default filter, `defaultFilter`, and a named preset replace the filter.
 * The starred row keeps it. The returned list matches that filter.
 */
export function headerPresetListAfterPick(
  filter: FilterState,
  presets: readonly { id: string; name: string; filterState?: ApiFilterState | null }[],
  previousBase: string | null | undefined,
  pickedValue: string | null | undefined,
  defaultFilter: FilterState,
  view: FilterView = asItIs
): HeaderPresetList {
  const pick = headerPresetPick(pickedValue);
  if (pick === "default") {
    return headerPresetListForFilter(cloneFilterState(defaultFilter), presets, null, defaultFilter, view);
  }
  if (pick === "named") {
    const preset = presets.find((candidate) => candidate.id === pickedValue);
    if (preset) {
      return headerPresetListForFilter(presetFilter(preset), presets, preset.id, defaultFilter, view);
    }
  }
  return headerPresetListForFilter(filter, presets, previousBase, defaultFilter, view);
}

/**
 * A copy of a stored filter whose included and excluded tags `revise` has rewritten in place, or null when it says it
 * changed neither, or without a filter.
 */
export function withRevisedTags(
  filter: ApiFilterState | null | undefined,
  revise: (selected: string[], excluded: string[]) => boolean
): ApiFilterState | null {
  const selectedTags = [...(filter?.selectedTags ?? [])];
  const excludedTags = [...(filter?.excludedTags ?? [])];
  return filter && revise(selectedTags, excludedTags) ? { ...filter, selectedTags, excludedTags } : null;
}

export function cloneFilterState(source: FilterState): FilterState {
  return {
    ...source,
    selectedTags: [...source.selectedTags],
    excludedTags: [...source.excludedTags],
    includedSourceIds: [...source.includedSourceIds],
    categoryLocalMatchModes: source.categoryLocalMatchModes
      ? { ...source.categoryLocalMatchModes }
      : null,
    addedRange: copyDateRange(source.addedRange),
    createdRange: copyDateRange(source.createdRange),
    yearRange: copyYearRange(source.yearRange)
  };
}

/**
 * A year range from `from` to `to`, or null for none when it has neither end or ends before it starts, as Core's
 * FilterYearRange.Of makes one.
 */
export function yearRangeOf(from: number | null, to: number | null): FilterYearRange | null {
  if (from === null && to === null) {
    return null;
  }
  return from !== null && to !== null && to < from ? null : { from, to };
}

/**
 * A copy of a year range, written as `from` then `to`, each end null when open, so the preset comparison, which compares
 * the written text, reads two copies of it alike.
 */
function copyYearRange(range: FilterYearRange | null): FilterYearRange | null {
  return range && { from: range.from, to: range.to };
}

/**
 * A stored filter's year range, read as the server's list filter parser reads it: an object whose `from` and `to` are
 * each a whole number, null, or left out. A range with an end that is anything else, with neither end, or that ends
 * before it starts, reads as no limit, as does anything that isn't an object. Locked to
 * shared/fixtures/filter-year-range.json.
 */
function readYearRange(value: unknown): FilterYearRange | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const { from = null, to = null } = value as Record<string, unknown>;
  const isEnd = (end: unknown): end is number | null => end === null || Number.isInteger(end);
  return isEnd(from) && isEnd(to) ? yearRangeOf(from, to) : null;
}

/** A duration as the Filter tab shows it: `MM:SS`, or `HH:MM:SS` from one hour. */
export function formatDurationForDisplay(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "";
  }
  const { hours, minutes, seconds } = splitDuration(totalSeconds);
  if (hours >= 1) {
    return `${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}`;
  }
  return `${twoDigits(minutes)}:${twoDigits(seconds)}`;
}

/**
 * Serialize duration for `filterState` JSON sent to the server.
 * Always `HH:MM:SS` so the server's `TimeSpan.TryParse` (InvariantCulture) reads it as written;
 * two-part strings are parsed as hours:minutes on the server, not minutes:seconds.
 */
export function formatDurationForApi(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "00:00:00";
  }
  const { hours, minutes, seconds } = splitDuration(totalSeconds);
  return `${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}`;
}

/**
 * A typed duration in seconds, null when empty, or "invalid": whole MM:SS or HH:MM:SS with seconds under 60, and
 * minutes under 60 in HH:MM:SS, or a number of seconds. MM:SS minutes have no limit, so "90:00" is 90 minutes.
 */
export function parseTypedDuration(text: string): number | null | "invalid" {
  const raw = String(text || "").trim();
  if (!raw) {
    return null;
  }
  let match = /^(\d+):(\d{1,2})$/.exec(raw);
  if (match) {
    const [minutes, seconds] = [Number(match[1]), Number(match[2])];
    return seconds < 60 ? minutes * 60 + seconds : "invalid";
  }
  match = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(raw);
  if (match) {
    const [hours, minutes, seconds] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return minutes < 60 && seconds < 60 ? hours * 3600 + minutes * 60 + seconds : "invalid";
  }
  return /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : "invalid";
}

/**
 * A duration from a preset or filter the server sent, in seconds, null if empty, or "invalid". It reads each part's
 * leading number, so fractional seconds in a stored preset, such as "00:01:30.5000000", read as 90.
 */
export function parseServerDuration(text: string): number | null | "invalid" {
  const raw = String(text || "").trim();
  if (!raw) {
    return null;
  }

  const parts = raw.split(":");
  if (parts.length === 2) {
    const minutes = Number.parseInt(parts[0]!, 10);
    const seconds = Number.parseInt(parts[1]!, 10);
    if (Number.isFinite(minutes) && Number.isFinite(seconds) && minutes >= 0 && seconds >= 0 && seconds < 60) {
      return minutes * 60 + seconds;
    }
    return "invalid";
  }
  if (parts.length === 3) {
    const hours = Number.parseInt(parts[0]!, 10);
    const minutes = Number.parseInt(parts[1]!, 10);
    const seconds = Number.parseInt(parts[2]!, 10);
    if (
      Number.isFinite(hours) &&
      Number.isFinite(minutes) &&
      Number.isFinite(seconds) &&
      hours >= 0 &&
      minutes >= 0 &&
      minutes < 60 &&
      seconds >= 0 &&
      seconds < 60
    ) {
      return hours * 3600 + minutes * 60 + seconds;
    }
    return "invalid";
  }

  const numeric = Number.parseFloat(raw);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return numeric;
  }
  return "invalid";
}

/**
 * Serialize for POST /api/random and preset snapshots. Each flag filter is written as its mode, and the minimum rating,
 * each duration, each date range, and the year range only when the filter has one. A custom range and the year range
 * are written as `from` then `to`, so the preset comparison, which compares the written text, reads two copies of
 * either alike.
 */
export function serializeFilterStateForApi(state: FilterState): ApiFilterState {
  const out: ApiFilterState = {
    favoritesMode: state.favoritesMode,
    blacklistedMode: state.blacklistedMode,
    onlyNeverPlayed: state.onlyNeverPlayed,
    onlyKnownDuration: state.onlyKnownDuration,
    onlyKnownLoudness: state.onlyKnownLoudness,
    onlyBrowserPlayable: state.onlyBrowserPlayable,
    onlyUnrated: state.onlyUnrated,
    audioFilter: state.audioFilter,
    mediaTypeFilter: state.mediaTypeFilter,
    globalMatchMode: state.globalMatchMode,
    selectedTags: [...state.selectedTags],
    excludedTags: [...state.excludedTags],
    includedSourceIds: [...state.includedSourceIds]
  };

  if (state.categoryLocalMatchModes && Object.keys(state.categoryLocalMatchModes).length > 0) {
    const modes: Record<string, number> = {};
    for (const [k, v] of Object.entries(state.categoryLocalMatchModes)) {
      modes[k] = v;
    }
    out.categoryLocalMatchModes = modes;
  }

  if (state.minRating !== null) {
    out.minRating = state.minRating;
  }
  if (state.minDurationSeconds != null && Number.isFinite(state.minDurationSeconds)) {
    out.minDuration = formatDurationForApi(state.minDurationSeconds);
  }
  if (state.maxDurationSeconds != null && Number.isFinite(state.maxDurationSeconds)) {
    out.maxDuration = formatDurationForApi(state.maxDurationSeconds);
  }
  if (state.addedRange !== null) {
    out.addedRange = copyDateRange(state.addedRange);
  }
  if (state.createdRange !== null) {
    out.createdRange = copyDateRange(state.createdRange);
  }
  if (state.yearRange !== null) {
    out.yearRange = copyYearRange(state.yearRange);
  }

  return out;
}

function readDurationFromUnknown(value: unknown): number | null {
  if (value == null) {
    return null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const p = parseServerDuration(value);
    if (p === "invalid") {
      return null;
    }
    return p;
  }
  return null;
}

/**
 * An enum value is a name from `names` in any case, or an integer. Anything else, including null, is null. Matches
 * the server's list filter parser. Locked to shared/fixtures/filter-enum-values.json.
 */
function readEnumValue(value: unknown, names: Readonly<Record<string, number>>): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  const lower = text.toLowerCase();
  for (const [name, code] of Object.entries(names)) {
    if (name.toLowerCase() === lower) {
      return code;
    }
  }
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * A mode is one of the names `off`, `only`, or `excluded` in any case. Anything else counts as missing, which reads as
 * the default filter's mode, as the server's parser reads it. Locked to shared/fixtures/filter-enum-values.json.
 */
function readFlagMode(value: unknown): FlagFilterMode | null {
  if (typeof value !== "string") {
    return null;
  }
  const lower = value.toLowerCase();
  return lower === "off" || lower === "only" || lower === "excluded" ? lower : null;
}

/** Hydrate from an API filter state. Each field is still checked, since a stored preset holds whatever was posted. */
export function filterStateFromApiObject(raw: ApiFilterState | null | undefined): FilterState {
  const base = createDefaultFilterState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return base;
  }
  const o = raw as Record<string, unknown>;

  base.favoritesMode = readFlagMode(o.favoritesMode) ?? base.favoritesMode;
  base.blacklistedMode = readFlagMode(o.blacklistedMode) ?? base.blacklistedMode;
  if (typeof o.onlyNeverPlayed === "boolean") {
    base.onlyNeverPlayed = o.onlyNeverPlayed;
  }
  if (typeof o.onlyKnownDuration === "boolean") {
    base.onlyKnownDuration = o.onlyKnownDuration;
  }
  if (typeof o.onlyKnownLoudness === "boolean") {
    base.onlyKnownLoudness = o.onlyKnownLoudness;
  }
  if (typeof o.onlyBrowserPlayable === "boolean") {
    base.onlyBrowserPlayable = o.onlyBrowserPlayable;
  }
  if (typeof o.onlyUnrated === "boolean") {
    base.onlyUnrated = o.onlyUnrated;
  }
  // A value that isn't a rating reads as no minimum, as the server's parser reads it. Locked to
  // shared/fixtures/filter-min-rating.json.
  base.minRating = parseRating(o.minRating);

  base.audioFilter = (readEnumValue(o.audioFilter, AUDIO_FILTER) ?? base.audioFilter) as AudioFilterMode;
  base.mediaTypeFilter = (readEnumValue(o.mediaTypeFilter, MEDIA_TYPE_FILTER) ?? base.mediaTypeFilter) as MediaTypeFilter;

  if (typeof o.globalMatchMode === "boolean") {
    base.globalMatchMode = o.globalMatchMode;
  } else if (o.globalMatchMode === null) {
    base.globalMatchMode = null;
  }

  if (Array.isArray(o.selectedTags)) {
    base.selectedTags = o.selectedTags.map((x) => String(x)).filter(Boolean);
  }
  if (Array.isArray(o.excludedTags)) {
    base.excludedTags = o.excludedTags.map((x) => String(x)).filter(Boolean);
  }
  if (Array.isArray(o.includedSourceIds)) {
    base.includedSourceIds = o.includedSourceIds.map((x) => String(x)).filter(Boolean);
  }

  if (o.categoryLocalMatchModes && typeof o.categoryLocalMatchModes === "object" && !Array.isArray(o.categoryLocalMatchModes)) {
    // An entry whose mode is unknown or null is dropped, as the server's parser drops it.
    const cm: Record<string, TagMatchMode> = {};
    for (const [k, v] of Object.entries(o.categoryLocalMatchModes as Record<string, unknown>)) {
      const mode = readEnumValue(v, TAG_MATCH_MODE);
      if (mode !== null) {
        cm[k] = mode as TagMatchMode;
      }
    }
    base.categoryLocalMatchModes = Object.keys(cm).length ? cm : null;
  }

  base.minDurationSeconds = readDurationFromUnknown(o.minDuration);
  base.maxDurationSeconds = readDurationFromUnknown(o.maxDuration);
  // Locked to shared/fixtures/filter-date-ranges.json.
  base.addedRange = readDateRange(o.addedRange);
  base.createdRange = readDateRange(o.createdRange);
  base.yearRange = readYearRange(o.yearRange);

  return base;
}

/**
 * The filter without its categories' AND match modes, as the WebUI keeps a filter it reads for its own use: a category
 * without a mode filters as AND, so its entry says nothing, and a filter put back to AND then matches its preset. A
 * map left empty reads as none.
 */
export function withoutAndLocalModes(filter: FilterState): FilterState {
  const modes = filter.categoryLocalMatchModes;
  if (!modes) {
    return filter;
  }
  const kept = Object.fromEntries(Object.entries(modes).filter(([, mode]) => mode !== TAG_MATCH_MODE.And));
  return { ...filter, categoryLocalMatchModes: Object.keys(kept).length > 0 ? kept : null };
}

/** Sorted, de-duplicated values compared by UTF-16 code unit, matching ordinal order in C#. */
function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function comparablePresetSnapshot(state: FilterState): string {
  const localModes = withoutAndLocalModes(state).categoryLocalMatchModes;
  return JSON.stringify(
    serializeFilterStateForApi({
      ...state,
      globalMatchMode: state.globalMatchMode ?? true,
      // Tag names compare case-insensitively, as the catalog and filtering treat them.
      selectedTags: sortedUnique(state.selectedTags.map((tag) => tag.toUpperCase())),
      excludedTags: sortedUnique(state.excludedTags.map((tag) => tag.toUpperCase())),
      includedSourceIds: sortedUnique(state.includedSourceIds),
      categoryLocalMatchModes: localModes
        ? Object.fromEntries(Object.entries(localModes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : null
    })
  );
}

/**
 * Preset comparison, which no preset may share with another or with the default filter. An unset global match mode
 * means AND, so it equals an explicit AND, and a category's AND mode counts as no entry. Tags compare as
 * case-insensitive sets, source IDs as sets, so a list naming every source differs from all sources, category modes
 * by key in any order, durations in whole seconds, date ranges by the choice, so Last 30 days differs from a custom
 * range of the same days, and the year range by its two ends. Core's FilterStateComparison is the C# copy. Locked to
 * shared/fixtures/preset-filter-equality.json.
 */
export function filterStatesEqualForPresetMatch(a: FilterState, b: FilterState): boolean {
  return comparablePresetSnapshot(a) === comparablePresetSnapshot(b);
}

/**
 * The Filter tab holds unsaved changes: its working filter differs from the applied filter by the preset comparison,
 * or its preset list differs from the saved one (`presetsChanged`).
 */
export function filterDialogHasUnsavedChanges(working: FilterState, applied: FilterState, presetsChanged: boolean): boolean {
  return !filterStatesEqualForPresetMatch(working, applied) || presetsChanged;
}

/** A filter preset in the Filter tab, with its filter. */
export interface PresetRow extends PresetBase {
  filterState: FilterState;
}

/** The server's filter presets as rows. */
export function presetRows(presets: readonly { id: string; name: string; filterState?: ApiFilterState | null }[]): PresetRow[] {
  return presets.map((preset) => ({ id: preset.id, name: presetDisplayName(preset), filterState: presetFilter(preset) }));
}

/** What filter presets hold, their filters, compared as `view` sees them. */
export function filterHolding(view: FilterView = asItIs): PresetHolding<PresetRow> {
  return {
    called: "filters",
    same: (a, b) => sameFilterSeen(a.filterState, b.filterState, view),
    withHeld: (preset, from) => ({ ...preset, filterState: from.filterState })
  };
}

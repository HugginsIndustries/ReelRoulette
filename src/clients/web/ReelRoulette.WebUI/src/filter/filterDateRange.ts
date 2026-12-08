import type { components } from "../types/openapi.generated";

type Schemas = components["schemas"];

/** A date range that rolls with the clock, such as the last 30 days, this year, or the last 5 years. */
export type FilterDateRangePreset = Schemas["FilterDateRangePreset"];

/** A custom range of whole days, each written YYYY-MM-DD. */
export type FilterCustomDateRange = Schemas["FilterCustomDateRange"];

/**
 * The days a date filter keeps: a preset or a custom range. A filter holds the choice, never resolved dates, so a
 * preset always means the days up to today, which the server works out in its own time zone. Core's FilterDateRange
 * is the C# copy.
 */
export type FilterDateRange = FilterDateRangePreset | FilterCustomDateRange;

/**
 * Each preset's label in a date filter's dropdown and how the Filters line names it after the filter's label, keyed by
 * the contract's presets, so the typecheck fails until a new preset has its wording.
 */
export const DATE_RANGE_PRESET_WORDING: Readonly<Record<FilterDateRangePreset, { label: string; phrase: string }>> = {
  last7Days: { label: "Last 7 days", phrase: "in last 7 days" },
  last30Days: { label: "Last 30 days", phrase: "in last 30 days" },
  last90Days: { label: "Last 90 days", phrase: "in last 90 days" },
  thisYear: { label: "This year", phrase: "this year" },
  lastYear: { label: "Last year", phrase: "last year" },
  last5Years: { label: "Last 5 years", phrase: "in last 5 years" },
  last10Years: { label: "Last 10 years", phrase: "in last 10 years" }
};

const PRESETS = Object.keys(DATE_RANGE_PRESET_WORDING) as FilterDateRangePreset[];

/**
 * The first and last day a custom range may hold, the same for every date filter. The server can't resolve a range of
 * dates added or created that touches either end of the calendar, and these reach back before the first films and
 * recordings, for release dates.
 */
export const EARLIEST_DAY = "1800-01-01";
export const LATEST_DAY = "2099-12-31";

const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Whether `text` is a day written YYYY-MM-DD that the calendar has, as the server reads a custom range's days. */
export function isDayText(text: unknown): text is string {
  if (typeof text !== "string") {
    return false;
  }
  const match = DAY_TEXT.exec(text);
  if (!match) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Whether a day, written YYYY-MM-DD, is one a custom range may hold: from `EARLIEST_DAY` to `LATEST_DAY`. */
export function isDayWithinLimits(day: string): boolean {
  return day >= EARLIEST_DAY && day <= LATEST_DAY;
}

/**
 * A stored date filter's range, read as the server's list filter parser reads it: any preset's name in any case, or a
 * custom range whose days are real and in order. Anything else, null included, is no limit. Locked to
 * shared/fixtures/filter-date-ranges.json.
 */
export function readDateRange(value: unknown): FilterDateRange | null {
  if (typeof value === "string") {
    const name = value.toLowerCase();
    return PRESETS.find((preset) => preset.toLowerCase() === name) ?? null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const { from, to } = value as Record<string, unknown>;
  // Days written YYYY-MM-DD order as text does.
  return isDayText(from) && isDayText(to) && from <= to ? { from, to } : null;
}

/** A copy of a range, so a filter's copy never shares a custom range with it. */
export function copyDateRange(range: FilterDateRange | null): FilterDateRange | null {
  return range !== null && typeof range === "object" ? { from: range.from, to: range.to } : range;
}

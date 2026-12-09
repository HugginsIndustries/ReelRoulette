import type { FilterSource } from "../filter/filterDialogModel";
import { countText } from "../text/countText";
import type { components } from "../types/openapi.generated";

type TmdbProblem = components["schemas"]["TmdbProblem"];
type TmdbFetchResponse = components["schemas"]["TmdbFetchResponse"];

/** Fetch from TMDB, as the library's menus and the player's menu show it. */
export const FETCH_FROM_TMDB = { label: "Fetch from TMDB", icon: "movie" };

/** What stopped TMDB's fetch, as a refresh's summary and Fetch from TMDB's notice name it. */
export const TMDB_PROBLEM_TEXT: Readonly<Record<TmdbProblem, string>> = {
  noToken: "No TMDB token",
  tokenRefused: "TMDB refused the token",
  unreachable: "TMDB couldn't be reached",
  rateLimited: "TMDB limited requests"
};

/** A refresh's or a fetch's movies TMDB didn't find, or whose fetch failed otherwise. */
export function moviesNotFetchedText(count: number): string {
  return `${countText(count, "movie")} couldn't be fetched from TMDB`;
}

/**
 * The ids, lower-cased, of the enabled sources of movies, where Fetch from TMDB finds its movies, as the server counts
 * them, ignoring the case of a source's id.
 */
export function movieSourceIds(sources: readonly FilterSource[]): ReadonlySet<string> {
  return new Set(sources.filter((source) => source.isEnabled && source.contents === "movies").map((source) => source.id.toLowerCase()));
}

/**
 * Fetch from TMDB's popup as it starts: how many movies it fetches, the items in sources of movies the menu counted,
 * or, while that isn't known, none.
 */
export function fetchingFromTmdbText(movieCount: number | null): string {
  return movieCount === null ? "Fetching from TMDB…" : `Fetching ${countText(movieCount, "movie")} from TMDB…`;
}

/** Where to fix what stopped TMDB's fetch, when the user can. */
const TMDB_PROBLEM_FIX: Readonly<Partial<Record<TmdbProblem, string>>> = {
  noToken: "Save one in admin's TMDB card."
};

/**
 * How Fetch from TMDB went, in plain words: a popup with how many movies it fetched when nothing failed, and otherwise
 * a notice naming what stopped it, where to fix that, what it fetched first, and how many movies it couldn't fetch.
 */
export function tmdbFetchMessage(answer: TmdbFetchResponse): { failed: boolean; text: string } {
  const fetched = countText(answer.fetched, "movie");
  if (answer.problem) {
    const fix = TMDB_PROBLEM_FIX[answer.problem];
    const parts = [
      `Fetch from TMDB stopped: ${TMDB_PROBLEM_TEXT[answer.problem]}.`,
      fix,
      answer.fetched > 0 ? `It fetched ${fetched} first.` : null,
      answer.failed > 0 ? `${countText(answer.failed, "movie")} couldn't be fetched.` : null
    ];
    return { failed: true, text: parts.filter((part) => !!part).join(" ") };
  }
  if (answer.failed > 0) {
    const notFetched = moviesNotFetchedText(answer.failed);
    return { failed: true, text: answer.fetched > 0 ? `Fetched ${fetched} from TMDB. ${countText(answer.failed, "movie")} couldn't be fetched.` : `${notFetched}.` };
  }
  return { failed: false, text: answer.fetched > 0 ? `Fetched ${fetched} from TMDB.` : "No movie to fetch from TMDB." };
}

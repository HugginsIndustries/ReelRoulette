import {
  createDefaultFilterState,
  filterStateFromApiObject,
  filterStatesEqualForPresetMatch,
  withoutAndLocalModes,
  type ApiFilterState
} from "../filter/filterStateModel";
import type { components } from "../types/openapi.generated";
import { PRESET_GONE, PRESETS_CHANGED } from "./serverReasons";

type PresetKind = components["schemas"]["PresetKind"];

/**
 * A preset as the fake keeps it: its id, its kind, its name, and its filter, or for a settings or randomization preset
 * its values, as the page posted them.
 */
export interface FakePreset {
  id: string;
  kind: PresetKind;
  name: string;
  filterState?: unknown;
  values?: unknown;
}

const KINDS: readonly unknown[] = ["filter", "settings", "randomization"];

/** A write the fake took or refused, as the page sent it. */
export interface PresetWrite {
  method: string;
  path: string;
  body: any;
  /** The status it answered. */
  status: number;
}

/**
 * The server's presets of every kind, kept by id as the server keeps them, answering `GET /api/presets`, the per-preset
 * routes, and `POST /api/profiles/visibility` for a preset, with the server's refusals and their texts, so tabs on two
 * devices can share one. Names are unique, and the order is kept, within a kind. A new preset's id is `preset-{n}`,
 * counting on from the presets it starts with.
 */
export interface FakePresets {
  /** The presets as the server holds them, in order. A test may replace it, as another device's change does. */
  list: FakePreset[];
  /** The writes it answered, in order, taken or refused. */
  readonly writes: PresetWrite[];
  /**
   * The writes it answered, each as `add Mine`, `add Mine only kids` for a preset added "Only this profile",
   * `rename preset-1 Cats`, `update preset-1`, `delete preset-1`, `reorder preset-2,preset-1`, or
   * `visibility preset-1 kids,travel later` for its Show in, the profiles besides the default that show it, or `none`,
   * and `later` while profiles added later do, with its status after it when refused, as `add Mine (409)`.
   */
  summaries(): string[];
  /**
   * While set, every write fails this way: with this status and, if given, this reason, or as a request that couldn't
   * reach the server.
   */
  writeFailure: { status: number; error?: string } | "unreachable" | null;
  /** How many writes it answers, counting from the first, before `writeFailure` applies. */
  writesBeforeFailure: number;
  /** Called with a preset an update changed, before and after. */
  onUpdate: (before: FakePreset, after: FakePreset) => void;
  /** Answers a preset route, or returns null for any other route. A write that can't reach the server throws. */
  answer(method: string, path: string, body: any): Response | null;
}

const VISIBILITY_ROUTE = "/api/profiles/visibility";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function refused(status: number, error: string): Response {
  return json({ error }, status);
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function readFilter(filterState: unknown) {
  return withoutAndLocalModes(filterStateFromApiObject(filterState as ApiFilterState | null | undefined));
}

export function createFakePresets(initial: readonly FakePreset[] = []): FakePresets {
  let created = initial.length;

  /** The refusal for a name another preset of `kind` than `own` has, ignoring case, or for an empty one. */
  function nameRefusal(name: unknown, kind: PresetKind, own: FakePreset | null): Response | null {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed) {
      return refused(400, "A preset needs a name.");
    }
    const other = fake.list.find((preset) => preset !== own && preset.kind === kind && sameName(preset.name, trimmed));
    return other ? refused(409, `Another preset is named "${other.name}".`) : null;
  }

  /**
   * The refusal for what `body` has a preset of `kind` hold: values that aren't an object, or a filter that isn't one, is
   * the default one, or another preset than `own` has.
   */
  function contentRefusal(body: any, kind: PresetKind, own: FakePreset | null): Response | null {
    if (kind !== "filter") {
      const isObject = typeof body?.values === "object" && body.values !== null && !Array.isArray(body.values);
      return isObject ? null : refused(400, "values must be an object");
    }
    const filterState: unknown = body?.filterState;
    if (filterState !== null && filterState !== undefined && (typeof filterState !== "object" || Array.isArray(filterState))) {
      return refused(400, "filterState must be an object");
    }
    const filter = readFilter(filterState);
    if (filterStatesEqualForPresetMatch(filter, createDefaultFilterState())) {
      return refused(400, "A preset can't hold the default filter.");
    }
    const other = fake.list.find(
      (preset) => preset !== own && preset.kind === "filter" && filterStatesEqualForPresetMatch(readFilter(preset.filterState), filter)
    );
    return other ? refused(409, `Preset "${other.name}" already has this filter.`) : null;
  }

  /** What a preset of `kind` holds, as `body` posts it. */
  function content(body: any, kind: PresetKind): Pick<FakePreset, "filterState" | "values"> {
    return kind === "filter" ? { filterState: body.filterState } : { values: body.values };
  }

  function write(path: string, body: any): Response {
    if (path === VISIBILITY_ROUTE) {
      const found = body.changes.some((change: any) => fake.list.some((preset) => preset.id === change.id));
      return found ? new Response(null, { status: 200 }) : refused(404, PRESET_GONE);
    }
    if ((path === "/api/presets/add" || path === "/api/presets/reorder") && !KINDS.includes(body?.kind)) {
      return refused(400, "kind must be filter, settings, or randomization");
    }
    if (path === "/api/presets/add") {
      const kind: PresetKind = body.kind;
      const refusal = nameRefusal(body.name, kind, null) ?? contentRefusal(body, kind, null);
      if (refusal) {
        return refusal;
      }
      const preset: FakePreset = { id: `preset-${++created}`, kind, name: body.name.trim(), ...content(body, kind) };
      fake.list = [...fake.list, preset];
      return json(preset);
    }
    if (path === "/api/presets/reorder") {
      const ids: unknown[] = Array.isArray(body?.presetIds) ? body.presetIds : [];
      const listed = fake.list.filter((preset) => preset.kind === body.kind);
      const ordered = ids.map((id) => listed.find((preset) => preset.id === id));
      if (ordered.length !== listed.length || new Set(ids).size !== ids.length || ordered.some((preset) => !preset)) {
        return refused(409, PRESETS_CHANGED);
      }
      fake.list = [...fake.list.filter((preset) => preset.kind !== body.kind), ...(ordered as FakePreset[])];
      return new Response(null, { status: 200 });
    }
    const match = /^\/api\/presets\/([^/]+)\/(update|rename|delete)$/.exec(path);
    if (!match) {
      return new Response(null, { status: 404 });
    }
    const preset = fake.list.find((candidate) => candidate.id === decodeURIComponent(match[1]!));
    if (!preset) {
      return refused(404, PRESET_GONE);
    }
    if (match[2] === "delete") {
      fake.list = fake.list.filter((candidate) => candidate !== preset);
      return new Response(null, { status: 200 });
    }
    const refusal = match[2] === "rename" ? nameRefusal(body?.name, preset.kind, preset) : contentRefusal(body, preset.kind, preset);
    if (refusal) {
      return refusal;
    }
    const written: FakePreset =
      match[2] === "rename" ? { ...preset, name: body.name.trim() } : { ...preset, ...content(body, preset.kind) };
    fake.list = fake.list.map((candidate) => (candidate === preset ? written : candidate));
    if (match[2] === "update") {
      fake.onUpdate(preset, written);
    }
    return json(written);
  }

  function summary(write: PresetWrite): string {
    if (write.path === VISIBILITY_ROUTE) {
      // A preset tab's Apply sends one choice in each request.
      const [change] = write.body.changes;
      const profiles: string[] = change.profileIds ?? [];
      const text = `visibility ${change.id} ${profiles.length > 0 ? profiles.join(",") : "none"}${change.showsInNewProfiles ? " later" : ""}`;
      return write.status >= 400 ? `${text} (${write.status})` : text;
    }
    const route = /^\/api\/presets\/(?:([^/]+)\/)?([a-z]+)$/.exec(write.path);
    const [id, action] = [decodeURIComponent(route?.[1] ?? ""), route?.[2] ?? write.path];
    const text =
      action === "add"
        ? `add ${write.body?.name}${write.body?.onlyProfileId === undefined ? "" : ` only ${write.body.onlyProfileId}`}`
        : action === "reorder"
          ? `reorder ${(write.body?.presetIds ?? []).join(",")}`
          : action === "rename"
            ? `rename ${id} ${write.body?.name}`
            : `${action} ${id}`;
    return write.status >= 400 ? `${text} (${write.status})` : text;
  }

  const fake: FakePresets = {
    list: initial.slice(),
    writes: [],
    writeFailure: null,
    writesBeforeFailure: 0,
    onUpdate: () => {},
    summaries() {
      return fake.writes.map(summary);
    },
    answer(method, path, body) {
      if (path === "/api/presets" && method === "GET") {
        return json(fake.list);
      }
      const presetVisibility = path === VISIBILITY_ROUTE && body?.changes?.every((change: any) => change.kind === "preset");
      if (method !== "POST" || !(path.startsWith("/api/presets/") || presetVisibility)) {
        return null;
      }
      const failure = fake.writes.length >= fake.writesBeforeFailure ? fake.writeFailure : null;
      if (failure === "unreachable") {
        throw new TypeError("NetworkError when attempting to fetch resource.");
      }
      const response = failure ? (failure.error ? refused(failure.status, failure.error) : new Response(null, { status: failure.status })) : write(path, body);
      fake.writes.push({ method, path, body, status: response.status });
      return response;
    }
  };
  return fake;
}

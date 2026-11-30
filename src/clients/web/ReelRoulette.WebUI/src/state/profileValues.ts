import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals";
import type { components } from "../types/openapi.generated";
import { isRecord } from "./deviceStore";

type Schemas = components["schemas"];

/** The kinds of values a profile keeps: the Settings tab's, and the Randomization tab's. */
export type ProfileValuesKind = Schemas["ProfileValuesKind"];

/** One kind's values by the WebUI's names, where a missing one is at its default. */
export type KeptValues = Schemas["ProfileValues"];

/** What a profile keeps of both kinds, as a read of it answers. */
export type KeptOfProfile = Readonly<Record<ProfileValuesKind, Schemas["ProfileValuesResponse"]>>;

/** A value the active profile keeps, which its tab changes until Apply saves it. */
export interface ProfileValue<T> {
  /**
   * The value as the tab has it, at its default until the profile's values have been read. A setting takes effect from
   * this, so a change previews.
   */
  readonly value: ReadonlySignal<T>;
  /** The value as the profile keeps it, as far as this page knows: as it was read, or as Apply saved it. */
  readonly saved: ReadonlySignal<T>;
  /** Takes the user's change until Apply saves it or Discard changes undoes it. The same value changes nothing. */
  set(next: T): void;
  /** Takes the user's change and saves it in the profile at once, apart from the tab's other changes. */
  save(next: T): void;
}

/** The preset a profile's values came from, or null for Default, and whether they were still exactly its own. */
export interface RememberedPreset {
  id: string | null;
  unchanged: boolean;
}

/** One kind's values together, for its tab. Values given whole are by name, and a missing one is at its default. */
export interface KindValues {
  readonly kind: ProfileValuesKind;
  /** Every value as the tab has it. */
  readonly held: ReadonlySignal<KeptValues>;
  /** Every value as the profile keeps it. */
  readonly saved: ReadonlySignal<KeptValues>;
  /** The preset the profile remembers for its saved values. */
  readonly preset: ReadonlySignal<RememberedPreset>;
  /** `values` with every value the kind has, so two can be compared. */
  filled(values: KeptValues): KeptValues;
  /** Puts `values` in the tab, all together, saving nothing. */
  load(values: KeptValues): void;
  /** Puts the saved values back in the tab, all together. */
  discard(): void;
  /** Takes `values` as saved with `preset`, keeping what the tab has. */
  landed(values: KeptValues, preset: RememberedPreset): void;
}

/**
 * The values the active profile keeps, each owned by the part of the page that uses it. The profile's values are taken
 * all together, saving nothing, as the page loads and as it switches profile, and so are a loaded preset's and a
 * discarded tab's, so an owner follows its value's signal rather than acting as it sets it.
 */
export interface ProfileValues {
  /**
   * The setting with `name`. `read` reads what the profile keeps for it, giving its default for nothing or for what it
   * can't use. `initial` is its value until the profile's values have been read, its default unless given.
   */
  setting<T>(name: string, read: (kept: unknown) => T, initial?: T): ProfileValue<T>;
  /** The Randomization tab's options, which `read` reads together. */
  randomOptions<T>(read: (kept: unknown) => T): ProfileValue<T>;
  /** One kind's values together. */
  readonly kinds: Readonly<Record<ProfileValuesKind, KindValues>>;
  /** Takes a profile's values as the server keeps them, in the tabs and as saved, dropping the tabs' changes. */
  take(kept: KeptOfProfile): void;
  /** Counts the times a profile's values were taken, so an answer that comes after another take can be dropped. */
  taken(): number;
  /** Changes as values are put in a tab all together, so a field that keeps its own text shows its value again. */
  readonly revision: ReadonlySignal<number>;
  /** Calls `listener` with each value the user's change saves at once. */
  onSave(listener: (kind: ProfileValuesKind, changes: KeptValues) => void): void;
}

/** A reader of a true or false setting. */
export function readBoolean(fallback: boolean): (kept: unknown) => boolean {
  return (kept) => (typeof kept === "boolean" ? kept : fallback);
}

/** A reader of a setting whose whole value `accept` checks. */
export function readAccepted<T>(fallback: T, accept: (kept: unknown) => kept is T): (kept: unknown) => T {
  return (kept) => (accept(kept) ? kept : fallback);
}

/** Calls `follow` each time the signal changes, as the user, or a profile's values taken, changes it, and not for the value it starts with. */
export function followChanges<T>(value: ReadonlySignal<T>, follow: (next: T) => void): void {
  let started = false;
  value.subscribe((next) => {
    if (started) {
      follow(next);
    }
    started = true;
  });
}

/**
 * Whether two values, as JSON holds them, are the same, their fields in any order. It matches the server's
 * `LibraryProfileValues.Same`, locked to `shared/fixtures/profile-values.json`.
 */
export function sameValues(a: unknown, b: unknown): boolean {
  if (isRecord(a) && isRecord(b)) {
    const names = Object.keys(a);
    return names.length === Object.keys(b).length && names.every((name) => name in b && sameValues(a[name], b[name]));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => sameValues(value, b[index]));
  }
  return a === b;
}

/** What of `after` differs from `before`: within an object, only its fields that do. */
export function changedParts(before: unknown, after: unknown): unknown {
  if (!isRecord(before) || !isRecord(after)) {
    return after;
  }
  return Object.fromEntries(
    Object.entries(after)
      .filter(([name, value]) => !sameValues(before[name], value))
      .map(([name, value]) => [name, changedParts(before[name], value)])
  );
}

/**
 * `kept` with each value `changes` names in place of its own, within objects too. It matches the server's
 * `LibraryProfileValues.Merge`, locked to `shared/fixtures/profile-values.json`.
 */
export function mergeValues(kept: KeptValues, changes: KeptValues): KeptValues {
  const merged: KeptValues = { ...kept };
  for (const [name, value] of Object.entries(changes)) {
    const own = merged[name];
    merged[name] = isRecord(own) && isRecord(value) ? mergeValues(own, value) : value;
  }
  return merged;
}

/** One value of a kind: its signals, and how it is read from the kind's values and written among them. */
interface Entry {
  value: Signal<unknown>;
  saved: Signal<unknown>;
  read(values: KeptValues): unknown;
  among(value: unknown): KeptValues;
}

/** Gives `target` `next`, unless it is the same, so nothing that follows it runs. */
function put(target: Signal<unknown>, next: unknown): void {
  if (!sameValues(target.peek(), next)) {
    target.value = next;
  }
}

export function createProfileValues(): ProfileValues {
  const listeners: ((kind: ProfileValuesKind, changes: KeptValues) => void)[] = [];
  const revision = signal(0);
  let takes = 0;

  function createKind(kind: ProfileValuesKind) {
    const entries = signal<readonly Entry[]>([]);
    const preset = signal<RememberedPreset>({ id: null, unchanged: true });
    const together = (valueOf: (entry: Entry) => unknown): KeptValues =>
      Object.assign({}, ...entries.value.map((entry) => entry.among(valueOf(entry))));
    const held = computed(() => together((entry) => entry.value.value));
    const saved = computed(() => together((entry) => entry.saved.value));

    function load(values: KeptValues): void {
      batch(() => {
        entries.peek().forEach((entry) => put(entry.value, entry.read(values)));
        revision.value += 1;
      });
    }

    function landed(values: KeptValues, remembered: RememberedPreset): void {
      batch(() => {
        entries.peek().forEach((entry) => put(entry.saved, entry.read(values)));
        preset.value = remembered;
      });
    }

    const values: KindValues = {
      kind,
      held,
      saved,
      preset,
      filled: (from) => together((entry) => entry.read(from)),
      load,
      discard: () => load(saved.peek()),
      landed
    };

    return {
      values,
      add<T>(read: (values: KeptValues) => T, among: (value: T) => KeptValues, initial: T): ProfileValue<T> {
        const value = signal(initial);
        const savedValue = signal(initial);
        entries.value = [...entries.peek(), { value, saved: savedValue, read, among } as unknown as Entry];
        const set = (next: T) => put(value as Signal<unknown>, next);
        return {
          value,
          saved: savedValue,
          set,
          save(next) {
            set(next);
            listeners.forEach((listener) => listener(kind, among(next)));
          }
        };
      }
    };
  }

  const settings = createKind("settings");
  const randomization = createKind("randomization");
  return {
    setting: (name, read, initial) => settings.add((values) => read(values[name]), (value) => ({ [name]: value }), initial ?? read(undefined)),
    randomOptions: (read) => randomization.add(read, (value) => value as KeptValues, read(undefined)),
    kinds: { settings: settings.values, randomization: randomization.values },
    take(kept) {
      takes += 1;
      batch(() => {
        for (const { values } of [settings, randomization]) {
          const { values: own, presetId, unchanged } = kept[values.kind];
          values.landed(own, { id: presetId, unchanged });
          values.load(own);
        }
      });
    },
    taken: () => takes,
    revision,
    onSave(listener) {
      listeners.push(listener);
    }
  };
}

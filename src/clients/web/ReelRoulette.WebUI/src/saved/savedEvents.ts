import type { NotifyRequest } from "../notifications/notifications";
import { findById, type EntryShown, type SavedEntry } from "./savedNames";

/**
 * What a burst of events recorded for one saved entry, such as a preset or a playlist: the entry as the page held it
 * when its first event arrived, or null when the page didn't have it, whether any of its events came from another
 * device, and whether the active profile hid it when any of them arrived.
 */
export interface SavedEventRecord<T> {
  before: T | null;
  anotherDevice: boolean;
  hidden: boolean;
}

/**
 * Records an event about the entry with `id` into `records`. An entry named by several events in a burst keeps its first
 * record, counts as another device's when any of them came from one, and as hidden when the active profile hid it as
 * any of them arrived. `before` is read only for its first, as the page holds the entry then, since another load can
 * land before the reload and hide the change.
 */
export function recordSavedEvent<T>(records: Map<string, SavedEventRecord<T>>, id: string, before: () => T | null, anotherDevice: boolean, hidden: boolean): void {
  const recorded = records.get(id);
  if (recorded) {
    recorded.anotherDevice ||= anotherDevice;
    recorded.hidden ||= hidden;
  } else {
    records.set(id, { before: before(), anotherDevice, hidden });
  }
}

/**
 * An entry another device changed, told apart by comparing the reloaded list with the one before, since an event
 * carries only the entry's id and the device's client id. `entry` is the entry after the change, or before a delete.
 * `name` is its name before the change, except for an update, which goes by its new name; a rename's new name is `to`.
 */
export type SavedChange<T> = { id: string; name: string; entry: T } & SavedChangeKind;

/** What kind of change a saved entry had, with a rename's new name. */
export type SavedChangeKind = { kind: "added" | "updated" | "deleted" } | { kind: "renamed"; to: string };

/**
 * The changes another device made to the entries `recorded` names, by comparing each with the reloaded list, in the
 * order the events arrived. A change to what an entry holds, as `holdsSame` tells, wins over a rename, by the new name.
 * An entry added and deleted within one burst, one this device alone changed, and one whose name and content are as
 * they were, as after a reorder, give none, and so does one the active profile hid when an event about it arrived or
 * hides now, so either order of the entry's event and the profile list that hides it leaves it out.
 */
export function savedChanges<T extends SavedEntry>(
  recorded: ReadonlyMap<string, SavedEventRecord<T>>,
  reloaded: readonly T[],
  shown: EntryShown,
  holdsSame: (before: T, after: T) => boolean
): SavedChange<T>[] {
  const changes: SavedChange<T>[] = [];
  for (const [id, record] of recorded) {
    if (!record.anotherDevice || record.hidden || !shown(id)) {
      continue;
    }
    const before = record.before;
    const after = findById(reloaded, id);
    if (!before && after) {
      changes.push({ kind: "added", id, name: after.name, entry: after });
    } else if (before && !after) {
      changes.push({ kind: "deleted", id, name: before.name, entry: before });
    } else if (before && after) {
      if (!holdsSame(before, after)) {
        changes.push({ kind: "updated", id, name: after.name, entry: after });
      } else if (before.name !== after.name) {
        changes.push({ kind: "renamed", id, name: before.name, to: after.name, entry: after });
      }
    }
  }
  return changes;
}

/** One change's popup text, after `noun`, such as "Preset", and its log text, which leaves the names out. */
function savedChangeText(noun: string, change: { name: string } & SavedChangeKind): { text: string; logText: string } {
  const to = change.kind === "renamed" ? ` to "${change.to}"` : "";
  return { text: `${noun} "${change.name}" ${change.kind}${to} on another device`, logText: `${noun} ${change.kind} on another device` };
}

/**
 * The one ordinary popup for another device's `changes`, with `key`, so a later burst's replaces one still showing: it
 * names the one change, after its noun, which `nounOf` gives, or counts two or more by `plural`, such as "presets". Its
 * log leaves the names out. None for no changes.
 */
export function savedChangesPopup<C extends { name: string } & SavedChangeKind>(
  changes: readonly C[],
  nounOf: (change: C) => string,
  plural: string,
  key: string
): NotifyRequest | null {
  if (changes.length === 1) {
    return { kind: "devices", key, ...savedChangeText(nounOf(changes[0]!), changes[0]!) };
  }
  if (changes.length > 1) {
    const text = `${changes.length} ${plural} changed on another device`;
    return { kind: "devices", text, key, logText: text };
  }
  return null;
}

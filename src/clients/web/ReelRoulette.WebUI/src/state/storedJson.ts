import type { DeviceStorage } from "./deviceStore";

/**
 * The value kept under `key` in `storage` as JSON, or `fallback` while none is kept, it can't be read, or `accept` turns
 * it down.
 */
export function readStoredJson<T>(storage: DeviceStorage | null, key: string, fallback: T, accept: (value: unknown) => value is T): T {
  try {
    const raw = storage?.getItem(key);
    if (raw === null || raw === undefined) {
      return fallback;
    }
    const value: unknown = JSON.parse(raw);
    return accept(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Keeps `value` under `key` in `storage` as JSON. Best effort: storage can be full, or refused in a private window, and
 * the page then works on without it.
 */
export function writeStoredJson(storage: DeviceStorage | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Kept only until the page closes.
  }
}

/** Drops what `storage` keeps under `key`. Best effort, as a write is. */
export function removeStored(storage: DeviceStorage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Refused storage keeps nothing to drop.
  }
}

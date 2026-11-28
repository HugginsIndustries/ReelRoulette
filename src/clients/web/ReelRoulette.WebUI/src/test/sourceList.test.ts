import { signal } from "@preact/signals";
import { describe, expect, it } from "vitest";
import type { FilterSource } from "../filter/filterDialogModel";
import { createSourceList } from "../state/sourceList";

/** A source list over a fake `getJson` whose answers wait until the test settles them. */
function setup() {
  const store = { sources: signal<FilterSource[] | null>(null) };
  const requests: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
  const api = {
    getJson: (path: string) => {
      expect(path).toBe("/api/sources");
      return new Promise((resolve, reject) => requests.push({ resolve, reject }));
    }
  };
  return { store, requests, sources: createSourceList({ store, api }) };
}

describe("createSourceList", () => {
  it("shares a load under way, which puts the sources in the store, and sends a new one after it ends", async () => {
    const { store, requests, sources } = setup();
    const first = sources.load();
    const second = sources.load();
    expect(requests).toHaveLength(1);
    expect(sources.loading()).toBe(true);

    const listed = [{ id: "videos", displayName: "Videos" }];
    requests[0]!.resolve(listed);
    expect(await first).toEqual(listed);
    expect(await second).toEqual(listed);
    expect(store.sources.value).toEqual(listed);
    expect(sources.loading()).toBe(false);

    void sources.load();
    expect(requests).toHaveLength(2);
  });

  it("throws a failure to every caller waiting on the load, leaving the store as it was", async () => {
    const { store, requests, sources } = setup();
    const first = sources.load();
    const second = sources.load();
    requests[0]!.reject(new TypeError("Failed to fetch"));
    await expect(first).rejects.toThrow("Failed to fetch");
    await expect(second).rejects.toThrow("Failed to fetch");
    expect(store.sources.value).toBeNull();
    expect(sources.loading()).toBe(false);
  });
});

import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, UnauthorizedError } from "../api/serverRequest";
import type { FilterSource } from "../filter/filterDialogModel";
import { REFRESH_GATHER_MS } from "../state/coalescedRefresh";
import type { ServerConnectionEvents } from "../state/serverConnection";
import type { AppApi } from "../state/appApi";
import { createSourceList } from "../state/sourceList";
import { testSource } from "./contractFixtures";

/** A source list over a fake `getJson` whose answers wait until the test settles them, and a connection's events. */
function setup() {
  const store = { sources: signal<FilterSource[] | null>(null) };
  const requests: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
  const relayed: string[] = [];
  const api = {
    getJson: ((path: string) => {
      expect(path).toBe("/api/sources");
      return new Promise((resolve, reject) => requests.push({ resolve, reject }));
    }) as unknown as AppApi["getJson"],
    relayLog: async (level: string, message: string) => {
      relayed.push(`${level} ${message}`);
    }
  };
  const listeners: Partial<Record<keyof ServerConnectionEvents, Array<(payload?: unknown) => void>>> = {};
  const connection = {
    on(event: keyof ServerConnectionEvents, listener: (payload?: unknown) => void) {
      (listeners[event] ??= []).push(listener);
    }
  };
  /** Sends server events, as the connection does, each with an empty payload. */
  const emit = (...events: Array<keyof ServerConnectionEvents>) => events.forEach((event) => listeners[event]?.forEach((listener) => listener({})));
  return { store, requests, relayed, emit, sources: createSourceList({ store, api, connection }) };
}

const VIDEOS = testSource({ id: "videos", displayName: "Videos" });
const PHOTOS = testSource({ id: "photos", displayName: "Photos" });

afterEach(() => {
  vi.useRealTimers();
});

describe("createSourceList", () => {
  it("shares a load under way, which puts the sources in the store, and sends a new one after it ends", async () => {
    const { store, requests, sources } = setup();
    const first = sources.load();
    const second = sources.load();
    expect(requests).toHaveLength(1);
    expect(sources.loading()).toBe(true);

    const listed = [VIDEOS];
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

  it("loads once for a burst of source events and resyncs, and once more for events during that load", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, requests, emit, sources } = setup();
    void sources.load();
    requests[0]!.resolve([VIDEOS]);
    await vi.advanceTimersByTimeAsync(0);

    emit("sourceAdded", "sourceUpdated", "sourceRemoved", "sourceStateChanged", "resyncRequired");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS - 1);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(2);

    emit("sourceUpdated", "sourceStateChanged");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS * 4);
    expect(requests).toHaveLength(2);
    requests[1]!.resolve([VIDEOS, PHOTOS]);
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(store.sources.value).toEqual([VIDEOS, PHOTOS]);
    expect(requests).toHaveLength(3);

    requests[2]!.resolve([PHOTOS]);
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS * 4);
    expect(store.sources.value).toEqual([PHOTOS]);
    expect(requests).toHaveLength(3);
  });

  it("loads nothing for a source event before anything has loaded the list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { requests, emit } = setup();
    emit("sourceAdded", "sourceRemoved");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS * 4);
    expect(requests).toHaveLength(0);
  });

  it("keeps the list it had when an event's load fails, logging its status, and only the pairing prompt's line for a 401", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, requests, relayed, emit, sources } = setup();
    void sources.load();
    requests[0]!.resolve([VIDEOS]);
    await vi.advanceTimersByTimeAsync(0);

    emit("sourceRemoved");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    requests[1]!.reject(new HttpStatusError(503));
    await vi.advanceTimersByTimeAsync(0);
    emit("sourceAdded");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    requests[2]!.reject(new UnauthorizedError());
    await vi.advanceTimersByTimeAsync(0);

    expect(store.sources.value).toEqual([VIDEOS]);
    expect(relayed).toEqual(["warn sources=event-load-failed status=503"]);
  });
});

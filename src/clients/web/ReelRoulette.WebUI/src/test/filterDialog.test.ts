import { describe, expect, it, vi } from "vitest";
import { PLAYBACK_REQUEST_TIMEOUT_MS } from "../api/serverRequest";
import type { ChoiceRequest, ConfirmRequest } from "../dialogs/dialogs";
import { createFilterDialog } from "../filter/filterDialog";
import {
  DEFAULT_FILTER_PRESET_REASON,
  DURATION_PROBLEM,
  FLAG_MODES_PROBLEM,
  DEFAULT_FILTER_ALREADY_REASON,
  HIDDEN_PRESET_FILTER_REASON,
  RATING_FILTERS_PROBLEM
} from "../filter/filterDialogModel";
import { HIDDEN_PRESET_NAME_PROBLEM, PRESET_NAME_PROBLEM } from "../presets/presetNames";
import type { FilterDialog } from "../filter/filterDialog";
import { createDefaultFilterState, serializeFilterStateForApi, TAG_MATCH_MODE } from "../filter/filterStateModel";
import type { NotifyRequest } from "../notifications/notifications";
import type { Profile } from "../profiles/profileModel";
import { createAppApi } from "../state/appApi";
import { createAppStore, type ApiPreset } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { createSourceList } from "../state/sourceList";
import { createTagCatalog } from "../tags/tagCatalog";
import { memoryStorage } from "./memoryStorage";
import { enterProfile, KIDS_PROFILE, MAIN_PROFILE, profileState, profileValues, TRAVEL_PROFILE } from "./profileFixtures";
import { REFRESH_GATHER_MS } from "../state/coalescedRefresh";
import { createFakePresets, type FakePresets } from "./fakePresetServer";
import { EMPTY_FIELD } from "../validation/fieldValidation";
import { PRESET_GONE, PRESETS_CHANGED, REMOTE_CONNECTIONS_OFF } from "./serverReasons";

const FAVORITES: ApiPreset = { id: "preset-favorites", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } };
const LONG: ApiPreset = { id: "preset-long", kind: "filter", name: "Long", filterState: { minDuration: "00:10:00" } };
const RECENT: ApiPreset = { id: "preset-recent", kind: "filter", name: "Recent", filterState: { onlyNeverPlayed: true } };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A device's Filter tab against a fake server, which keeps presets by id. Two devices can share `presets`. */
function setup(presets: ApiPreset[] = [FAVORITES], shared?: FakePresets) {
  const fakePresets = shared ?? createFakePresets(presets);
  const server = {
    /** The server's presets, kept by id, as `fakePresets` holds them; setting them stands for another device's change. */
    get presets(): ApiPreset[] {
      return fakePresets.list as ApiPreset[];
    },
    set presets(list: ApiPreset[]) {
      fakePresets.list = list.slice();
    },
    fakePresets,
    /** The sources the server lists. */
    sources: [{ id: "source-1", displayName: "Movies" }, { id: "source-2", displayName: "Photos" }] as Array<{ id: string; displayName: string }>,
    sourcesStatus: 200,
    /** The tag model's status, the reason a failed one gives, and its content type, for a proxy's page in place of JSON. */
    /** The tag catalog `POST /api/tag-editor/model` answers. */
    tagModel: {
      categories: [{ id: "places", name: "Places", sortOrder: 0 }],
      tags: [{ name: "Beach", categoryId: "places" }]
    } as { categories: Array<{ id: string; name: string; sortOrder: number }>; tags: Array<{ name: string; categoryId: string }> },
    modelStatus: 200,
    modelReason: null as string | null,
    modelType: "application/json",
    /** The server never answers a request to a path that ends this way. */
    unanswered: null as string | null,
    /** While set, the sources request waits for it, so a test can act while the dialog loads. */
    held: null as Promise<void> | null,
    requests: [] as Array<{ method: string; path: string; body: any }>,
    /** A profile update's status, and the reason a refusal gives. */
    profileUpdateStatus: 200,
    profileUpdateReason: null as string | null,
    /** Holds the next loads until the returned function is called. */
    hold(): () => void {
      let release!: () => void;
      server.held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        server.held = null;
        release();
      };
    }
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    server.requests.push({ method, path, body });
    if (server.unanswered !== null && path.endsWith(server.unanswered)) {
      return new Promise<Response>((_answer, fail) => init?.signal?.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError"))));
    }
    if (path === "/api/sources") {
      await server.held;
      return json(server.sources, server.sourcesStatus);
    }
    if (path === "/api/tag-editor/model") {
      const answer = server.modelStatus >= 400 && server.modelReason ? { error: server.modelReason } : server.tagModel;
      const body = server.modelType === "application/json" ? JSON.stringify(answer) : "<html>Bad gateway</html>";
      return new Response(body, { status: server.modelStatus, headers: { "Content-Type": server.modelType } });
    }
    const profileUpdate = /^\/api\/profiles\/([^/]+)\/update$/.exec(path);
    if (profileUpdate) {
      if (server.profileUpdateStatus !== 200) {
        return json(server.profileUpdateReason ? { error: server.profileUpdateReason } : {}, server.profileUpdateStatus);
      }
      const own = store.profiles.peek()!.find((profile) => profile.id === decodeURIComponent(profileUpdate[1]!))!;
      return json({ ...own, defaultFilter: body.defaultFilter });
    }
    return fakePresets.answer(method, path, body) ?? json({}, 404);
  }) as typeof fetch;

  /** The one-off messages' texts, in order, and the requests in full. */
  const messages: string[] = [];
  const notified: NotifyRequest[] = [];
  const notifications = {
    notify(request: NotifyRequest) {
      messages.push(request.text);
      notified.push(request);
    }
  };
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: profileValues().values,
    relay: () => {}
  });
  enterProfile(store);
  store.presets.value = presets.slice();
  store.syncHeaderPresets();
  const api = createAppApi("http://server", {
    onUnauthorized: () => {
      store.pairingRequired.value = true;
    },
    fetch: fetchImpl
  });
  const steps: string[] = [];
  const connectionListeners: Record<string, (payload?: unknown) => void> = {};
  const connection = {
    async loadPresets() {
      steps.push("loadPresets");
      store.presets.value = (await api.getJson("/api/presets")) as ApiPreset[];
      store.syncHeaderPresets();
      return true;
    },
    on(event: string, listener: (payload?: unknown) => void) {
      connectionListeners[event] = listener;
    }
  };
  /**
   * Sends the dialog server events, as the connection does, each with an empty payload, and lets the load they ask for
   * gather and arrive.
   */
  async function serverEvents(...events: string[]): Promise<void> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const event of events) {
        connectionListeners[event]?.({});
      }
      await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    } finally {
      vi.useRealTimers();
    }
    for (let i = 0; i < 5; i++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  /** The lines the dialog sent to the log, as level and message. */
  const relayed = () =>
    server.requests.filter((request) => request.path === "/api/logs/client").map((request) => `${request.body.level} ${request.body.message}`);
  /** How many times the dialog loaded each of its sources, tags, and presets. */
  const loads = () => {
    const count = (path: string) => server.requests.filter((request) => request.path === path).length;
    return { sources: count("/api/sources"), tags: count("/api/tag-editor/model"), presets: count("/api/presets") };
  };
  /**
   * Reloads the presets for a preset event or a resync, as the connection does, with the server's list as it is now: the
   * store takes them, following the active preset when `activeChanged` says another device changed it, and the dialog
   * hears that they reloaded.
   */
  function presetEvent(options: { activeChanged?: boolean } = {}): void {
    const active = store.presets.peek().find((preset) => preset.id === store.activePresetId.peek()) ?? null;
    store.presetsReloaded(structuredClone(server.presets), options.activeChanged ? active : null);
    connectionListeners.presetsReloaded?.();
  }
  /** Tells the dialog the server is ready, as the connection does, and lets what it loads arrive. */
  async function serverReady(): Promise<void> {
    connectionListeners.serverReady?.();
    for (let i = 0; i < 5; i++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  const library = {
    commitQuery: vi.fn(async () => {
      steps.push(`commitQuery favoritesMode=${store.appliedFilter.peek().favoritesMode}`);
    })
  };
  /** The dialog's own memory on this device, by key. */
  const remembered = new Map<string, string>();
  const device = createDeviceStore(memoryStorage(remembered));
  const confirm = vi.fn(async (_request: ConfirmRequest) => true);
  /** The creation question, which answers "All profiles" unless a test says otherwise; its calls are the questions asked. */
  const choose = vi.fn(async (_request: ChoiceRequest): Promise<string | null> => "All profiles");
  /** The messages shown in the in-app notice, in order, and the line each sent to the log. */
  const notices: string[] = [];
  const noticeLogs: string[] = [];
  const notice = async (message: string, logText = message) => {
    notices.push(message);
    noticeLogs.push(logText);
  };
  /** The panel, which Apply closes as the overlay, and which shows the tab as the panel does, by opening it. */
  const panel = {
    closeIfOverlay: vi.fn(async () => {
      steps.push("closeIfOverlay");
    }),
    showTab: vi.fn(async () => {
      void dialog.open();
    })
  };
  // The shared tag catalog, which places the tags in the categories a profile hides.
  const tagCatalog = createTagCatalog({ api, connection, catalog: store.tagCatalog });
  const dialog = createFilterDialog({
    store,
    api,
    connection,
    library,
    panel,
    device,
    dialogs: { confirm, notice, choose },
    notifications,
    tagCatalog,
    // The source list's own loads for source events are the source list's tests' concern; here only the tab's load does.
    sources: createSourceList({ store, api, connection: { on: () => {} } })
  });
  const view = () => dialog.view.value!;
  /** The fields the dialog moved to, each with the section it showed as it did, as the fields' components move. */
  const moves: string[] = [];
  for (const field of ["flagModes", "ratingFilters", "minDuration", "maxDuration", "newPresetName"] as const) {
    dialog.reveal.attach(field, () => moves.push(`${field} on ${dialog.tab.peek()}`));
  }
  return {
    dialog,
    view,
    store,
    server,
    messages,
    notified,
    notices,
    noticeLogs,
    steps,
    library,
    remembered,
    confirm,
    choose,
    panel,
    serverReady,
    presetEvent,
    serverEvents,
    relayed,
    loads,
    moves
  };
}

/** The id of the preset at `index` in the tab's list, or one no preset has past its end. */
function presetIdAt(dialog: FilterDialog, index: number): string {
  return dialog.view.value?.presets[index]?.id ?? "no-such-preset";
}

/** An action that is neither disabled nor held. */
const FREE = { disabled: false, heldBy: null };
const DISABLED = { disabled: true, heldBy: null };

function heldBy(field: string) {
  return { disabled: false, heldBy: field };
}

/** Lets the presets that load again after an Apply that stopped arrive, which Apply doesn't wait for. */
async function reloaded(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("opening", () => {
  it("loads sources, tags, and presets, then starts on General from the applied filter and the preset dropdown's preset", async () => {
    const { dialog, view, store, server } = setup();
    store.pickHeaderPreset("preset-favorites");
    expect(dialog.view.value).toBeNull();
    expect(dialog.tab.value).toBeNull();

    await dialog.open();

    expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /api/sources",
      "POST /api/tag-editor/model",
      "GET /api/presets"
    ]);
    expect(dialog.isOpen.value).toBe(true);
    expect(dialog.tab.value).toBe("general");
    expect(view().working.favoritesMode).toBe("only");
    expect(view().general).toMatchObject({ favoritesOn: true, favoritesChoice: "only" });
    expect(view().sources.map((source) => source.id)).toEqual(["source-1", "source-2"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites"]);
    expect(view().heading).toBe("Preset: Favorites");
    expect(view().unsaved).toBe(false);
  });

  it("shows but loads nothing while the server is incompatible, nor on a server event, and says why when its data cannot load", async () => {
    const { dialog, store, server, messages, notices, serverEvents } = setup();
    store.compatibilityBlocked.value = true;
    await dialog.open();
    expect(server.requests).toHaveLength(0);
    expect(dialog.isOpen.value).toBe(true);
    expect(dialog.view.value).toBeNull();
    await serverEvents("tagCatalogChanged", "sourceStateChanged", "resyncRequired");
    expect(server.requests).toHaveLength(0);
    expect(dialog.view.value).toBeNull();
    dialog.close();

    store.compatibilityBlocked.value = false;
    server.sourcesStatus = 500;
    await dialog.open();
    expect(notices).toEqual(["Filter load failed."]);
    expect(messages).toEqual([]);
    expect(dialog.isOpen.value).toBe(true);
    expect(dialog.view.value).toBeNull();
    expect(dialog.tab.value).toBeNull();
  });

  it("loads and applies nothing while the server runs without a library, on a server event either, with no notice", async () => {
    const { dialog, view, store, server, messages, notices, steps, library, panel, serverEvents } = setup();
    store.libraryState.value = "damaged";
    await dialog.open();
    expect(server.requests).toHaveLength(0);
    expect(dialog.isOpen.value).toBe(true);
    expect(dialog.view.value).toBeNull();
    await serverEvents("tagCatalogChanged", "sourceStateChanged", "resyncRequired");
    expect(server.requests).toHaveLength(0);
    expect(dialog.view.value).toBeNull();
    dialog.close();

    // The server restarted without its library after the tab loaded.
    store.libraryState.value = "ready";
    await dialog.open();
    const loaded = server.requests.length;
    steps.length = 0;
    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect(view().unsaved).toBe(true);
    store.libraryState.value = "newer";
    await serverEvents("tagCatalogChanged", "sourceStateChanged", "resyncRequired");
    await dialog.apply();
    expect(server.requests).toHaveLength(loaded);
    expect(steps).toEqual([]);
    expect(library.commitQuery).not.toHaveBeenCalled();
    expect(panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(store.appliedFilter.value.onlyNeverPlayed).toBe(false);
    expect(notices).toEqual([]);
    expect(messages).toEqual([]);
  });

  it("loads once the server is ready while it shows, keeping its changes, and not while it is hidden", async () => {
    const { dialog, view, store, server, notices, serverReady } = setup();
    // It showed while the server had no library, as a tab remembered open does, and loaded nothing.
    store.libraryState.value = "damaged";
    await dialog.open();
    expect(dialog.view.value).toBeNull();
    store.libraryState.value = "ready";
    await serverReady();
    expect(server.requests.map((request) => request.path)).toEqual(["/api/sources", "/api/tag-editor/model", "/api/presets"]);
    expect(view().sources.map((source) => source.id)).toEqual(["source-1", "source-2"]);
    expect(dialog.tab.value).toBe("general");

    // The server restarted without its library while the tab held changes, and came back with it.
    dialog.changeGeneral({ onlyNeverPlayed: true });
    store.libraryState.value = "newer";
    store.libraryState.value = "ready";
    await serverReady();
    expect(server.requests).toHaveLength(6);
    expect(view().general.onlyNeverPlayed).toBe(true);
    expect(view().unsaved).toBe(true);

    // Hidden, it loads as it shows again.
    dialog.close();
    await serverReady();
    expect(server.requests).toHaveLength(6);
    expect(notices).toEqual([]);
  });

  it("loads nothing on a server event before anything has loaded, and loads as it shows again", async () => {
    const { dialog, view, server, messages, notices, serverEvents, loads } = setup();
    server.sourcesStatus = 500;
    await dialog.open();
    expect(notices).toEqual(["Filter load failed."]);
    expect(dialog.view.value).toBeNull();

    server.sourcesStatus = 200;
    const before = loads();
    await serverEvents("tagCatalogChanged", "sourceStateChanged", "resyncRequired");
    expect(loads()).toEqual(before);
    expect(dialog.view.value).toBeNull();

    await dialog.open();
    expect(dialog.tab.value).toBe("general");
    expect(view().sources.map((source) => source.id)).toEqual(["source-1", "source-2"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites"]);
    expect(notices).toEqual(["Filter load failed."]);
    expect(messages).toEqual([]);
  });

  it("says a failed tag model failed, with the server's reason when it gives one, logging its status, and only logs it on a server event", async () => {
    const { dialog, server, messages, notices, noticeLogs, serverEvents, relayed } = setup();
    server.modelStatus = 503;
    await dialog.open();
    expect(notices).toEqual(["Filter load failed."]);
    expect(noticeLogs).toEqual(["Filter load failed (HTTP 503)."]);

    server.modelStatus = 403;
    server.modelReason = REMOTE_CONNECTIONS_OFF;
    await dialog.open();
    expect(notices).toEqual(["Filter load failed.", `Filter load failed: ${REMOTE_CONNECTIONS_OFF}`]);
    expect(noticeLogs).toEqual(["Filter load failed (HTTP 503).", "Filter load failed (HTTP 403)."]);

    server.modelStatus = 200;
    server.modelReason = null;
    await dialog.open();
    server.modelStatus = 503;
    await serverEvents("tagCatalogChanged");
    expect(notices).toHaveLength(2);
    expect(relayed()).toEqual(["warn filter=event-load-failed status=503"]);
    expect(messages).toEqual([]);
  });

  it("says a tag model that isn't JSON, such as a proxy's page, is an unexpected response, naming its content type only in the log", async () => {
    const { dialog, server, notices, noticeLogs } = setup();
    server.modelType = "text/html";
    await dialog.open();
    expect(notices).toEqual(["Filter load failed: The server sent an unexpected response."]);
    expect(noticeLogs).toEqual(["Filter load failed: The server sent an unexpected response (text/html)."]);
    expect(dialog.view.value).toBeNull();
  });

  it.each([
    ["tag model", "modelStatus"],
    ["sources", "sourcesStatus"]
  ] as const)("shows only the pairing prompt when the %s answers 401, on loading and on a server event", async (_name, field) => {
    const { dialog, view, store, server, messages, notices, serverEvents, relayed } = setup();
    server[field] = 401;
    await dialog.open();
    expect(store.pairingRequired.value).toBe(true);
    expect(notices).toEqual([]);
    expect(dialog.view.value).toBeNull();

    server[field] = 200;
    await dialog.open();
    expect(view().sources).toHaveLength(2);
    store.pairingRequired.value = false;
    server[field] = 401;
    await serverEvents("tagCatalogChanged");
    expect(store.pairingRequired.value).toBe(true);
    expect(view().sources).toHaveLength(2);
    expect(notices).toEqual([]);
    expect(messages).toEqual([]);
    expect(relayed()).toEqual([]);
  });

  it("keeps its changes and its section while it hides, and shows them again as it loads again", async () => {
    const { dialog, view, server } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.movePreset(0, 1);
    dialog.typeNewPresetName("Draft");
    dialog.showTab("presets");
    expect(view().unsaved).toBe(true);
    dialog.close();
    expect(dialog.isOpen.value).toBe(false);
    expect(view().unsaved).toBe(true);

    const release = server.hold();
    const opening = dialog.open();
    const kept = () => {
      expect(dialog.isOpen.value).toBe(true);
      expect(dialog.tab.value).toBe("presets");
      expect(view().working.onlyNeverPlayed).toBe(true);
      expect(view().general.onlyNeverPlayed).toBe(true);
      expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites"]);
      expect(view().presetsChanged).toBe(true);
      expect(view().newPresetName).toBe("Draft");
      expect(view().unsaved).toBe(true);
    };
    kept();
    release();
    await opening;
    kept();
  });

  it("counts a duration still being typed as its field reads, as an unsaved change, and keeps it while it hides, until Apply takes it", async () => {
    const { dialog, view, store } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.typeDuration("max", "10:00");
    expect(view().working.maxDurationSeconds).toBeNull();
    expect(view()).toMatchObject({ unsaved: true });
    dialog.close();
    await dialog.open();
    expect(view().general.maxText).toBe("10:00");
    expect(view()).toMatchObject({ unsaved: true });

    dialog.typeDuration("max", "1:7x");
    expect(view()).toMatchObject({ unsaved: true });
    dialog.typeDuration("max", "");
    expect(view()).toMatchObject({ unsaved: false });

    // Text that reads as the applied duration is no change, so the change is gone once Apply takes "90" as 01:30.
    dialog.typeDuration("min", "90");
    expect(view().unsaved).toBe(true);
    await dialog.apply();
    expect(store.appliedFilter.peek().minDurationSeconds).toBe(90);
    expect(view().general.minText).toBe("90");
    expect(view().unsaved).toBe(false);

    // Any other change is unsaved too.
    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect(view()).toMatchObject({ unsaved: true });
  });

  it("without unsaved changes, starts over from the applied filter when it shows, keeping its section", async () => {
    const { dialog, view, store } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.showTab("tags");
    dialog.close();
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };

    await dialog.open();
    expect(dialog.tab.value).toBe("tags");
    expect(view().working.onlyNeverPlayed).toBe(true);
    expect(view().general.onlyNeverPlayed).toBe(true);
    expect(view().unsaved).toBe(false);
  });

  it("keeps changes made while it loads again, and the section they were made in, and takes what loaded", async () => {
    const { dialog, view, server } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.close();

    const release = server.hold();
    const opening = dialog.open();
    dialog.showTab("presets");
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.changeGeneral({ favoritesChoice: "excluded" });
    dialog.typeDuration("min", "1:30");
    dialog.typeNewPresetName("Draft");
    server.presets = [FAVORITES, RECENT, LONG];
    release();
    await opening;

    expect(dialog.tab.value).toBe("presets");
    expect(view().working.onlyNeverPlayed).toBe(true);
    expect(view().general.onlyNeverPlayed).toBe(true);
    expect(view().general.minText).toBe("1:30");
    expect(view().working.minDurationSeconds).toBeNull();
    expect(view().general.favoritesChoice).toBe("excluded");
    expect(view().working.favoritesMode).toBe("off");
    expect(view().general.sourceChecked).toEqual([true, true]);
    expect(view().newPresetName).toBe("Draft");
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent", "Long"]);
    expect(view().unsaved).toBe(true);
  });
});

describe("General tab", () => {
  it("keeps a typed duration out of the working filter until the field changes", async () => {
    const { dialog, view } = setup();
    await dialog.open();

    dialog.typeDuration("max", "2:00");
    expect(view().general.maxText).toBe("2:00");
    expect(view().working.maxDurationSeconds).toBeNull();
    // The unsaved changes read the field as it is typed.
    expect(view().unsaved).toBe(true);

    dialog.changeGeneral({ maxText: "2:00" });
    expect(view().working.maxDurationSeconds).toBe(120);
    expect(view().unsaved).toBe(true);
  });

  it("keeps text that is not valid as the user left it, and reads an emptied duration as no limit", async () => {
    const { dialog, view } = setup();
    await dialog.open();
    expect(view().general).toMatchObject({ minText: "", maxText: "" });

    dialog.changeGeneral({ minText: "abc" });
    expect(view().general.minText).toBe("abc");
    expect(view().working.minDurationSeconds).toBeNull();

    dialog.changeGeneral({ minText: "1:30" });
    expect(view().working.minDurationSeconds).toBe(90);
    dialog.changeGeneral({ minText: "" });
    expect(view().working.minDurationSeconds).toBeNull();
    expect(view().unsaved).toBe(false);
  });

  it("flags a duration that is not valid as it is typed, and not an empty one", async () => {
    const { dialog, view } = setup();
    await dialog.open();
    expect(view().problems).toMatchObject({ minDuration: null, maxDuration: null });

    dialog.typeDuration("min", "1:7x");
    expect(view().problems.minDuration).toEqual({ message: DURATION_PROBLEM });
    expect(view().flagged.minDuration).toBe(true);
    dialog.typeDuration("min", "1:07");
    expect(view().problems.minDuration).toBeNull();
    expect(view().flagged.minDuration).toBe(false);

    dialog.typeDuration("max", "12abc");
    expect(view().flagged.maxDuration).toBe(true);
    dialog.typeDuration("max", "");
    expect(view().problems.maxDuration).toBeNull();
    expect(view().flagged.maxDuration).toBe(false);
  });

  it("holds Apply on a duration that is not valid, with or without other changes, and moves to it without a status", async () => {
    const { dialog, view, messages, library, server, store, panel, moves } = setup();
    await dialog.open();
    dialog.typeDuration("min", "abc");
    expect(view().unsaved).toBe(true);
    expect(view().actions.apply).toEqual(heldBy("minDuration"));
    dialog.showTab("tags");

    await dialog.apply();
    expect(dialog.tab.value).toBe("general");
    expect(moves).toEqual(["minDuration on general"]);
    expect(dialog.isOpen.value).toBe(true);
    expect(panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(view().general.minText).toBe("abc");

    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.movePreset(0, 1);
    expect(view().unsaved).toBe(true);
    dialog.showTab("presets");
    await dialog.apply();
    expect(dialog.tab.value).toBe("general");
    expect(moves).toEqual(["minDuration on general", "minDuration on general"]);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([
      expect.objectContaining({ path: "/api/tag-editor/model" })
    ]);
    expect(library.commitQuery).not.toHaveBeenCalled();
    expect(panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(messages).toEqual([]);

    dialog.typeDuration("min", "1:30");
    expect(view().actions.apply).toEqual(FREE);
    await dialog.apply();
    expect(store.appliedFilter.peek()).toMatchObject({ minDurationSeconds: 90, onlyNeverPlayed: true });
    expect(library.commitQuery).toHaveBeenCalledTimes(1);
  });

  it("flags Favorites only with Blacklisted only, and no other pairing, and holds every action that uses it", async () => {
    const { dialog, view, messages, library, moves } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.typeNewPresetName("Mine");

    dialog.changeGeneral({ favoritesOn: true, favoritesChoice: "only", blacklistedOn: true, blacklistedChoice: "excluded" });
    expect(view().problems.flagModes).toBeNull();
    dialog.changeGeneral({ blacklistedChoice: "only" });
    expect(view().problems.flagModes).toEqual({ message: FLAG_MODES_PROBLEM });
    expect(view().flagged.flagModes).toBe(true);
    expect(view().actions).toEqual({ apply: heldBy("flagModes"), addPreset: heldBy("flagModes"), updatePreset: heldBy("flagModes") });

    dialog.showTab("presets");
    await dialog.addPreset();
    expect(dialog.tab.value).toBe("general");
    dialog.showTab("presets");
    dialog.updatePreset();
    expect(dialog.tab.value).toBe("general");
    await dialog.apply();
    expect(moves).toEqual(["flagModes on general", "flagModes on general", "flagModes on general"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presets[1]!.filterState.favoritesMode).toBe("off");
    expect(view().presetsChanged).toBe(false);
    expect(library.commitQuery).not.toHaveBeenCalled();
    expect(messages).toEqual([]);

    dialog.changeGeneral({ favoritesOn: false });
    expect(view().actions).toEqual({ apply: FREE, addPreset: FREE, updatePreset: FREE });
  });

  it("flags Only unrated with a minimum rating and holds every action that uses it, after Favorites and Blacklisted", async () => {
    const { dialog, view, store, library, moves } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.typeNewPresetName("Mine");

    dialog.changeGeneral({ minRating: 3 });
    expect(view().working.minRating).toBe(3);
    expect(view().problems.ratingFilters).toBeNull();
    dialog.changeGeneral({ onlyUnrated: true });
    expect(view().problems.ratingFilters).toEqual({ message: RATING_FILTERS_PROBLEM });
    expect(view().flagged.ratingFilters).toBe(true);
    expect(view().actions).toEqual({ apply: heldBy("ratingFilters"), addPreset: heldBy("ratingFilters"), updatePreset: heldBy("ratingFilters") });
    await dialog.apply();
    expect(moves).toEqual(["ratingFilters on general"]);
    expect(library.commitQuery).not.toHaveBeenCalled();

    // Favorites only with Blacklisted only comes first on screen, so it holds the actions first.
    dialog.changeGeneral({ favoritesOn: true, favoritesChoice: "only", blacklistedOn: true, blacklistedChoice: "only" });
    expect(view().actions.apply).toEqual(heldBy("flagModes"));
    dialog.changeGeneral({ favoritesOn: false });

    dialog.changeGeneral({ minRating: null });
    expect(view().actions).toEqual({ apply: FREE, addPreset: FREE, updatePreset: FREE });
    await dialog.apply();
    expect(store.appliedFilter.peek()).toMatchObject({ onlyUnrated: true, minRating: null });
  });

  it("stores the checked sources", async () => {
    const { dialog, view } = setup();
    await dialog.open();
    dialog.checkSource(0, false);
    expect(view().working.includedSourceIds).toEqual(["source-2"]);
    dialog.checkSource(0, true);
    expect(view().working.includedSourceIds).toEqual([]);
  });
});

describe("Tags tab", () => {
  it("toggles tags and match modes into the working filter", async () => {
    const { dialog, view } = setup();
    await dialog.open();

    dialog.toggleTag("Beach", "include");
    dialog.setGlobalMatch(false);
    dialog.setLocalMatch("places", 1);
    expect(view().working).toMatchObject({ selectedTags: ["Beach"], globalMatchMode: false, categoryLocalMatchModes: { places: 1 } });
    expect(view().heading).toBe("Preset: Default*");
  });

  it("remembers on this device which categories are expanded, starting with none, and ignores a value it cannot read", async () => {
    const { dialog, view, remembered } = setup();
    remembered.set("rr_device.filter.expandedTagCategories", "not json");
    await dialog.open();
    expect([...view().expanded]).toEqual([]);

    dialog.toggleCategory("places");
    expect(remembered.get("rr_device.filter.expandedTagCategories")).toBe('["places"]');
    await dialog.open();
    expect([...view().expanded]).toEqual(["places"]);
    dialog.toggleCategory("places");
    expect(remembered.get("rr_device.filter.expandedTagCategories")).toBe("[]");
  });
});

describe("Presets tab", () => {
  it("adds, moves, renames, and deletes presets in the working copy, and keeps a typed name meanwhile", async () => {
    const { dialog, view, messages, confirm } = setup([FAVORITES, RECENT]);
    await dialog.open();

    dialog.typeNewPresetName("Draft name");
    dialog.movePreset(0, 1);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites"]);
    expect(view().newPresetName).toBe("Draft name");
    dialog.movePreset(0, -1);
    dialog.movePreset(1, 2);
    dialog.movePreset(1, 1);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites"]);

    dialog.changeGeneral({ maxText: "10:00" });
    dialog.typeNewPresetName("  Mine ");
    await dialog.addPreset();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites", "Mine"]);
    expect(view().newPresetName).toBe("");
    expect(dialog.tab.value).toBe("presets");

    dialog.editPreset(presetIdAt(dialog, 2));
    dialog.typePresetName("Ours");
    dialog.savePresetEdit();
    expect(view().heading).toBe("Preset: Ours");

    dialog.editPreset(presetIdAt(dialog, 2));
    confirm.mockResolvedValueOnce(false);
    await dialog.deleteEditedPreset();
    expect(view().presets).toHaveLength(3);
    await dialog.deleteEditedPreset();
    expect(confirm).toHaveBeenLastCalledWith({ message: 'Delete preset "Ours"?', confirmLabel: "Delete", danger: true });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites"]);
    expect(view().presetsChanged).toBe(true);
    expect(messages).toEqual([]);
  });

  it("disables Add Preset while the new name is empty, without a flag or a move, even while a General field has a problem", async () => {
    const { dialog, view, messages, moves } = setup([FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ maxText: "10:00" });
    expect(view().problems.newPresetName).toBe(EMPTY_FIELD);
    expect(view().flagged.newPresetName).toBe(false);
    expect(view().actions.addPreset).toEqual(DISABLED);

    dialog.showTab("presets");
    await dialog.addPreset();
    expect(dialog.tab.value).toBe("presets");
    expect(moves).toEqual([]);
    expect(view().presets).toHaveLength(1);

    dialog.typeNewPresetName("M");
    dialog.typeNewPresetName("  ");
    expect(view().flagged.newPresetName).toBe(false);
    expect(view().actions.addPreset).toEqual(DISABLED);

    dialog.typeDuration("min", "abc");
    expect(view().actions).toEqual({
      apply: heldBy("minDuration"),
      addPreset: DISABLED,
      updatePreset: heldBy("minDuration")
    });
    await dialog.addPreset();
    expect(dialog.tab.value).toBe("presets");
    expect(moves).toEqual([]);
    expect(view().presets).toHaveLength(1);
    dialog.typeDuration("min", "");

    dialog.typeNewPresetName("Mine");
    expect(view().actions.addPreset).toEqual(FREE);
    await dialog.addPreset();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Mine"]);
    expect(view().newPresetName).toBe("");
    expect(view().flagged.newPresetName).toBe(false);
    expect(messages).toEqual([]);
  });

  it("flags a new name another preset has, ignoring case, and disables Add Preset without a move, even while a General field has a problem", async () => {
    const { dialog, view, messages, moves } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ maxText: "10:00" });
    dialog.showTab("presets");

    dialog.typeNewPresetName("recent");
    expect(view().problems.newPresetName).toEqual({ message: "Use a name no other preset has." });
    expect(view().flagged.newPresetName).toBe(true);
    expect(view().actions.addPreset).toEqual(DISABLED);
    await dialog.addPreset();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(dialog.tab.value).toBe("presets");
    expect(moves).toEqual([]);

    dialog.typeDuration("max", "1:75");
    expect(view().actions.addPreset).toEqual(DISABLED);
    await dialog.addPreset();
    expect(dialog.tab.value).toBe("presets");
    expect(moves).toEqual([]);
    expect(view().presetsChanged).toBe(false);
    expect(messages).toEqual([]);
  });

  it("holds Add Preset and Update on a duration that is not valid", async () => {
    const { dialog, view, messages, moves } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.typeNewPresetName("Mine");
    dialog.typeDuration("max", "1:75");
    expect(view().actions).toEqual({ apply: heldBy("maxDuration"), addPreset: heldBy("maxDuration"), updatePreset: heldBy("maxDuration") });

    dialog.showTab("presets");
    await dialog.addPreset();
    expect(dialog.tab.value).toBe("general");
    expect(moves).toEqual(["maxDuration on general"]);
    dialog.showTab("presets");
    dialog.updatePreset();
    expect(dialog.tab.value).toBe("general");
    expect(moves).toEqual(["maxDuration on general", "maxDuration on general"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);
    expect(messages).toEqual([]);

    dialog.typeDuration("max", "2:00");
    dialog.updatePreset();
    expect(view().presets[1]!.filterState.maxDurationSeconds).toBe(120);
    // Recent now has this filter, so Mine takes one of its own.
    dialog.typeDuration("max", "3:00");
    await dialog.addPreset();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent", "Mine"]);
  });

  it("leaves the General tab as the user left it when a preset is deleted", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ minText: "abc" });

    dialog.editPreset(presetIdAt(dialog, 1));
    await dialog.deleteEditedPreset();

    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites"]);
    expect(view().general).toMatchObject({ minText: "abc" });
  });

  it("updates the chosen preset with the working filter", async () => {
    const { dialog, view, messages, notified, notices } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ maxText: "10:00" });

    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.changeGeneral({ favoritesOn: true });
    expect(view().heading).toBe("Preset: Recent*");
    dialog.updatePreset();
    // The log leaves the preset's name out.
    expect(notified).toEqual([
      {
        kind: "actions",
        text: 'Updated preset "Recent" locally — Apply to save.',
        key: "filter",
        logText: "Updated preset locally — Apply to save."
      }
    ]);
    expect(view().presets[1]!.filterState).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: true });
    expect(view().heading).toBe("Preset: Recent");
  });

  it("updates the preset Choose Preset has chosen, not the one the heading names", async () => {
    const { dialog, view, notified } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.changeGeneral({ maxText: "10:00" });
    expect(view().heading).toBe("Preset: Recent*");
    const recent = structuredClone(view().presets[1]!.filterState);

    dialog.choosePreset(FAVORITES.id);
    dialog.updatePreset();
    expect(notified.at(-1)?.text).toBe('Updated preset "Favorites" locally — Apply to save.');
    expect(view().presets[0]!.filterState).toEqual(view().working);
    expect(view().presets[1]!.filterState).toEqual(recent);
    expect(view().heading).toBe("Preset: Favorites");
  });
});

describe("Edit Preset", () => {
  it("opens on a preset with its name, and Cancel, Close, or opening the dialog again closes it without a change", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    expect(view().presetEdit).toBeNull();

    dialog.editPreset(presetIdAt(dialog, 1));
    expect(view().presetEdit).toMatchObject({ id: RECENT.id, name: "Recent" });
    expect(view().presetEditProblem).toBeNull();
    expect(view().presetEditFlagged).toBe(false);
    dialog.typePresetName("Fresh");
    expect(view().presetEdit).toMatchObject({ id: RECENT.id, name: "Fresh" });
    dialog.cancelPresetEdit();
    expect(view().presetEdit).toBeNull();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);

    dialog.editPreset(presetIdAt(dialog, 2));
    expect(view().presetEdit).toBeNull();

    dialog.editPreset(presetIdAt(dialog, 0));
    dialog.close();
    expect(view().presetEdit).toBeNull();
    await dialog.open();
    dialog.editPreset(presetIdAt(dialog, 0));
    await dialog.open();
    expect(view().presetEdit).toBeNull();
  });

  it("flags another preset's name, ignoring case, finds an empty name required without a flag, and saves neither", async () => {
    const { dialog, view, messages } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.editPreset(presetIdAt(dialog, 1));

    dialog.typePresetName("favorites ");
    expect(view().presetEditProblem).toEqual({ message: "Use a name no other preset has." });
    expect(view().presetEditFlagged).toBe(true);
    dialog.savePresetEdit();
    expect(view().presetEdit).toMatchObject({ id: RECENT.id, name: "favorites " });

    dialog.typePresetName("   ");
    expect(view().presetEditProblem).toBe(EMPTY_FIELD);
    expect(view().presetEditFlagged).toBe(false);
    dialog.savePresetEdit();
    expect(view().presetEdit).toMatchObject({ id: RECENT.id, name: "   " });

    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);
    expect(messages).toEqual([]);

    dialog.typePresetName("RECENT");
    expect(view().presetEditProblem).toBeNull();
    dialog.savePresetEdit();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "RECENT"]);
  });

  it("just closes on Save with the name unchanged, without a change", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.editPreset(presetIdAt(dialog, 1));
    dialog.typePresetName("  Recent ");

    dialog.savePresetEdit();

    expect(view().presetEdit).toBeNull();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);
    expect(view().unsaved).toBe(false);
  });

  it("renames to the trimmed name, the heading and chosen preset follow, and Apply saves the rename", async () => {
    const { dialog, view, server } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.editPreset(presetIdAt(dialog, 1));
    dialog.typePresetName("  Fresh ");

    dialog.savePresetEdit();

    expect(view().presetEdit).toBeNull();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Fresh"]);
    expect(view()).toMatchObject({ headingPreset: RECENT.id, chosenPreset: RECENT.id });
    expect(view().heading).toBe("Preset: Fresh");
    expect(view().presetsChanged).toBe(true);
    expect(view().unsaved).toBe(true);

    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["rename preset-recent Fresh"]);
    expect(server.presets.map((preset) => preset.name)).toEqual(["Favorites", "Fresh"]);
  });

  it("asks before Delete about the preset as it opened, stays open with the typed name on Cancel, and deletes it on confirm", async () => {
    const { dialog, view, confirm } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.editPreset(presetIdAt(dialog, 1));
    dialog.typePresetName("Other");

    confirm.mockResolvedValueOnce(false);
    await dialog.deleteEditedPreset();
    expect(confirm).toHaveBeenCalledWith({ message: 'Delete preset "Recent"?', confirmLabel: "Delete", danger: true });
    expect(view().presetEdit).toMatchObject({ id: RECENT.id, name: "Other" });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);

    await dialog.deleteEditedPreset();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(view().presetEdit).toBeNull();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites"]);
    expect(view()).toMatchObject({ headingPreset: null, chosenPreset: null });
    expect(view().heading).toBe("Preset: Default*");
    expect(view().presetsChanged).toBe(true);
  });
});

describe("two devices", () => {
  it("keep a preset one saved while the other, with its preset list open, saves a different one", async () => {
    const shared = createFakePresets([FAVORITES]);
    const first = setup([FAVORITES], shared);
    const second = setup([FAVORITES], shared);
    await first.dialog.open();
    await second.dialog.open();

    first.dialog.changeGeneral({ onlyNeverPlayed: true });
    first.dialog.typeNewPresetName("Unplayed");
    await first.dialog.addPreset();
    await first.dialog.apply();
    second.dialog.changeGeneral({ onlyKnownDuration: true });
    second.dialog.typeNewPresetName("Known duration");
    await second.dialog.addPreset();
    await second.dialog.apply();

    expect(shared.list.map((preset) => preset.name)).toEqual(["Favorites", "Unplayed", "Known duration"]);
    expect(second.view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Unplayed", "Known duration"]);
  });
});

describe("per-preset writes", () => {
  /** A device's tab on Favorites, Recent, and Long. */
  async function opened() {
    const device = setup([FAVORITES, RECENT, LONG]);
    await device.dialog.open();
    return device;
  }

  function rename(dialog: FilterDialog, id: string, name: string): void {
    dialog.editPreset(id);
    dialog.typePresetName(name);
    dialog.savePresetEdit();
  }

  /** The default filter with `change` made, as Load on Default and the General fields give it. */
  function filterTo(dialog: FilterDialog, change: Parameters<FilterDialog["changeGeneral"]>[0]): void {
    dialog.choosePreset("");
    dialog.loadPreset();
    dialog.changeGeneral(change);
  }

  /** Writes that filter into the preset with `id`, as Update does. */
  function update(dialog: FilterDialog, id: string, change: Parameters<FilterDialog["changeGeneral"]>[0]): void {
    filterTo(dialog, change);
    dialog.choosePreset(id);
    dialog.updatePreset();
  }

  /** Adds a preset with that filter, as Add Preset does. */
  async function add(dialog: FilterDialog, name: string, change: Parameters<FilterDialog["changeGeneral"]>[0]): Promise<void> {
    filterTo(dialog, change);
    dialog.typeNewPresetName(name);
    await dialog.addPreset();
  }

  it("sends one write for each change, in order, and the server's list becomes the tab's", async () => {
    const { dialog, view, server, notices } = await opened();
    dialog.editPreset(LONG.id);
    await dialog.deleteEditedPreset();
    rename(dialog, RECENT.id, "Fresh");
    update(dialog, FAVORITES.id, { onlyKnownDuration: true });
    await add(dialog, "Mine", { onlyKnownLoudness: true });
    dialog.movePreset(2, 0);

    await dialog.apply();

    expect(notices).toEqual([]);
    expect(server.fakePresets.summaries()).toEqual([
      "delete preset-long",
      "rename preset-recent Fresh",
      "update preset-favorites",
      "add Mine",
      "reorder preset-4,preset-favorites,preset-recent"
    ]);
    expect(server.fakePresets.writes.every((write) => write.body.clientId === "client-1")).toBe(true);
    expect(server.presets.map((preset) => [preset.id, preset.name])).toEqual([
      ["preset-4", "Mine"],
      ["preset-favorites", "Favorites"],
      ["preset-recent", "Fresh"]
    ]);
    expect(view().presets.map((preset) => preset.id)).toEqual(["preset-4", "preset-favorites", "preset-recent"]);
    expect(view().presetsChanged).toBe(false);
  });

  it("saves a delete then an add of one name, a rename then an add of the old name, and a filter moved to a new preset", async () => {
    const deleted = await opened();
    deleted.dialog.editPreset(RECENT.id);
    await deleted.dialog.deleteEditedPreset();
    await add(deleted.dialog, "Recent", { onlyKnownDuration: true });
    await deleted.dialog.apply();
    expect(deleted.server.fakePresets.summaries()).toEqual(["delete preset-recent", "add Recent"]);

    const renamedAway = await opened();
    rename(renamedAway.dialog, RECENT.id, "Fresh");
    await add(renamedAway.dialog, "Recent", { onlyKnownDuration: true });
    await renamedAway.dialog.apply();
    expect(renamedAway.server.fakePresets.summaries()).toEqual(["rename preset-recent Fresh", "add Recent"]);

    const moved = await opened();
    update(moved.dialog, FAVORITES.id, { onlyKnownDuration: true });
    await add(moved.dialog, "Mine", { favoritesOn: true });
    await moved.dialog.apply();
    expect(moved.server.fakePresets.summaries()).toEqual(["update preset-favorites", "add Mine"]);

    expect([...deleted.notices, ...renamedAway.notices, ...moved.notices]).toEqual([]);
  });

  it("saves a chain of renames, each after the one that frees its name, though the list has them the other way round", async () => {
    const { dialog, server, notices } = await opened();
    rename(dialog, LONG.id, "Longest");
    rename(dialog, RECENT.id, "Long");
    rename(dialog, FAVORITES.id, "Recent");

    await dialog.apply();

    expect(notices).toEqual([]);
    expect(server.fakePresets.summaries()).toEqual([
      "rename preset-long Longest",
      "rename preset-recent Long",
      "rename preset-favorites Recent"
    ]);
  });

  it("blocks Apply while presets would take each other's names or filters, saying why in a notice whose log leaves their names out", async () => {
    const swapped = await opened();
    rename(swapped.dialog, FAVORITES.id, "Spare");
    rename(swapped.dialog, RECENT.id, "Favorites");
    rename(swapped.dialog, FAVORITES.id, "Recent");
    const names = 'Presets "Recent" and "Favorites" would take each other\'s names. Apply in two steps: give one of them another name, apply, then rename it.';
    expect(swapped.view().actions.apply).toEqual({
      ...FREE,
      reason: names,
      blocked: { logText: "Presets would take each other's names. Apply in two steps." }
    });
    await swapped.dialog.apply();
    expect(swapped.notices).toEqual([names]);
    expect(swapped.noticeLogs).toEqual(["Presets would take each other's names. Apply in two steps."]);
    expect(swapped.server.fakePresets.writes).toEqual([]);
    expect(swapped.store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(swapped.library.commitQuery).not.toHaveBeenCalled();

    const rotated = await opened();
    rename(rotated.dialog, LONG.id, "Spare");
    rename(rotated.dialog, RECENT.id, "Long");
    rename(rotated.dialog, FAVORITES.id, "Recent");
    rename(rotated.dialog, LONG.id, "Favorites");
    expect(rotated.view().actions.apply.reason).toBe(
      'Presets "Recent", "Long", and "Favorites" would take each other\'s names. Apply in two steps: give one of them another name, apply, then rename it.'
    );

    const filters = await opened();
    update(filters.dialog, FAVORITES.id, { onlyKnownDuration: true });
    update(filters.dialog, RECENT.id, { favoritesOn: true });
    update(filters.dialog, FAVORITES.id, { onlyNeverPlayed: true });
    await filters.dialog.apply();
    expect(filters.notices).toEqual([
      'Presets "Favorites" and "Recent" would take each other\'s filters. Apply in two steps: give one of them another filter, apply, then update it.'
    ]);
    expect(filters.noticeLogs).toEqual(["Presets would take each other's filters. Apply in two steps."]);
    expect(filters.server.fakePresets.writes).toEqual([]);
  });

  it("stops at the first write the server refuses, saying why, and keeps only what didn't land as unsaved, applying nothing", async () => {
    const { dialog, view, server, store, notices, noticeLogs, library } = await opened();
    rename(dialog, RECENT.id, "Fresh");
    update(dialog, FAVORITES.id, { onlyKnownDuration: true });
    // Another device saves that filter in a preset of its own first.
    server.presets = [...server.presets, { id: "preset-other", kind: "filter", name: "Other", filterState: { onlyKnownDuration: true } }];

    await dialog.apply();
    await reloaded();

    expect(server.fakePresets.summaries()).toEqual(["rename preset-recent Fresh", "update preset-favorites (409)"]);
    expect(notices).toEqual(['Saving presets failed: Preset "Other" already has this filter.']);
    expect(noticeLogs).toEqual(["Saving presets failed (HTTP 409)."]);
    // The rename landed, so the saved list has it; the update didn't, so the tab still holds it.
    expect(view().savedPresets.map((preset) => preset.name)).toEqual(["Favorites", "Fresh", "Long", "Other"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Fresh", "Long", "Other"]);
    expect(view().presets[0]!.filterState.onlyKnownDuration).toBe(true);
    expect(view().presetsChanged).toBe(true);
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(library.commitQuery).not.toHaveBeenCalled();
  });

  it("keeps the writes that landed as saved when a later one can't reach the server, so the next Apply doesn't send them again", async () => {
    const { dialog, view, server, notices } = await opened();
    dialog.editPreset(LONG.id);
    await dialog.deleteEditedPreset();
    rename(dialog, RECENT.id, "Fresh");
    update(dialog, FAVORITES.id, { onlyKnownDuration: true });
    server.fakePresets.writeFailure = "unreachable";
    server.fakePresets.writesBeforeFailure = 2;

    await dialog.apply();

    expect(notices).toEqual(["Saving presets failed: Couldn't reach the server."]);
    expect(view().savedPresets.map((preset) => [preset.name, preset.filterState.favoritesMode])).toEqual([
      ["Favorites", "only"],
      ["Fresh", "off"]
    ]);
    expect(view().presetsChanged).toBe(true);
    server.fakePresets.writeFailure = null;
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["delete preset-long", "rename preset-recent Fresh", "update preset-favorites"]);
  });

  it("keeps the id the server gave a new preset when a later write is refused, so the reload doesn't add it twice", async () => {
    const { dialog, view, server, notices } = await opened();
    await add(dialog, "Mine", { onlyKnownDuration: true });
    dialog.movePreset(3, 0);
    server.presets = [...server.presets, { id: "preset-other", kind: "filter", name: "Other", filterState: { onlyKnownLoudness: true } }];

    await dialog.apply();
    await reloaded();

    expect(server.fakePresets.summaries()).toEqual(["add Mine", "reorder preset-4,preset-favorites,preset-recent,preset-long (409)"]);
    expect(notices).toEqual([`Saving presets failed: ${PRESETS_CHANGED}`]);
    expect(view().presets.map((preset) => preset.id)).toEqual(["preset-4", "preset-favorites", "preset-recent", "preset-long", "preset-other"]);
    expect(view().headingPreset).toBe("preset-4");

    await dialog.apply();
    expect(server.fakePresets.summaries().at(-1)).toBe("reorder preset-4,preset-favorites,preset-recent,preset-long,preset-other");
    expect(server.presets.map((preset) => preset.name)).toEqual(["Mine", "Favorites", "Recent", "Long", "Other"]);
  });

  it("does nothing on a second Apply or a server event while Apply's writes are being sent", async () => {
    const { dialog, view, server, notices, serverEvents } = await opened();
    dialog.editPreset(LONG.id);
    await dialog.deleteEditedPreset();
    await add(dialog, "Mine", { onlyKnownDuration: true });
    const sourceLoads = () => server.requests.filter((request) => request.path === "/api/sources").length;
    const loadsBefore = sourceLoads();

    // A double press, and server events, while the first Apply's delete is on its way.
    const first = dialog.apply();
    const second = dialog.apply();
    const evented = serverEvents("tagCatalogChanged", "sourceStateChanged", "resyncRequired");
    await Promise.all([first, second, evented]);

    expect(server.fakePresets.summaries()).toEqual(["delete preset-long", "add Mine"]);
    expect(notices).toEqual([]);
    expect(sourceLoads()).toBe(loadsBefore);
    expect(view().presets.map((preset) => preset.id)).toEqual(["preset-favorites", "preset-recent", "preset-4"]);
    expect(view().presetsChanged).toBe(false);
  });

  it("a server event's load keeps the tab's preset changes and takes the server's version of every other preset", async () => {
    const { dialog, view, server, serverEvents } = await opened();
    rename(dialog, RECENT.id, "Fresh");
    // Another device changes Favorites' and Recent's filters and deletes Long.
    server.presets = [
      { ...FAVORITES, filterState: { onlyKnownLoudness: true } },
      { ...RECENT, filterState: { mediaTypeFilter: 1 } }
    ];

    await serverEvents("tagCatalogChanged");

    expect(view().presets.map((preset) => [preset.name, preset.filterState.onlyKnownLoudness, preset.filterState.mediaTypeFilter])).toEqual([
      ["Favorites", true, 0],
      ["Fresh", false, 1]
    ]);
    expect(view().presetsChanged).toBe(true);
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["rename preset-recent Fresh"]);
    expect(server.presets.map((preset) => preset.name)).toEqual(["Favorites", "Fresh"]);
  });
});

describe("applying", () => {
  it("saves each changed preset, never the whole list, applies the filter, reloads presets, closes the panel as the overlay, and then starts the library over", async () => {
    const { dialog, store, server, steps, notified, panel } = setup([FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ favoritesOn: true, onlyNeverPlayed: true });
    dialog.typeNewPresetName("Unplayed favorites");
    await dialog.addPreset();
    steps.length = 0;

    await dialog.apply();

    expect(server.fakePresets.summaries()).toEqual(["add Unplayed favorites"]);
    expect(server.fakePresets.writes[0]!.body).toMatchObject({ clientId: "client-1", filterState: { favoritesMode: "only", onlyNeverPlayed: true } });
    expect(server.requests.some((request) => request.method === "POST" && request.path === "/api/presets")).toBe(false);
    expect(steps).toEqual(["loadPresets", "closeIfOverlay", "commitQuery favoritesMode=only"]);
    expect(store.appliedFilter.value).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: true });
    // The new preset takes the id the server gave it.
    expect(store.activePresetId.value).toBe("preset-2");
    expect(store.presetMenu.value.selectedValue).toBe("preset-2");
    expect(panel.closeIfOverlay).toHaveBeenCalledTimes(1);
    expect(notified.at(-1)).toEqual({ kind: "actions", text: "Filters applied.", key: "filter" });
  });

  it("keeps the filter and its preset in the profile once for an Apply that changes both, and not for one that changes neither", async () => {
    const { dialog, store } = setup([FAVORITES]);
    const kept = vi.fn();
    store.on("filterChosen", kept);
    await dialog.open();
    dialog.choosePreset(FAVORITES.id);
    dialog.loadPreset();
    expect(kept).not.toHaveBeenCalled();

    await dialog.apply();
    expect(store.activePresetId.value).toBe(FAVORITES.id);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledWith(expect.objectContaining({ presetId: FAVORITES.id, unchanged: true }));

    dialog.typeNewPresetName("Again");
    await dialog.apply();
    expect(kept).toHaveBeenCalledTimes(1);

    // Update on the preset makes the new filter its own, as the server then has it.
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.updatePreset();
    await dialog.apply();
    expect(kept).toHaveBeenCalledTimes(2);
    expect(kept).toHaveBeenLastCalledWith(
      expect.objectContaining({ filterState: expect.objectContaining({ onlyNeverPlayed: true }), presetId: FAVORITES.id, unchanged: true })
    );
  });

  it("lists, reorders, and deletes only the filter presets, and leaves the other kinds' alone", async () => {
    const NIGHT = { id: "preset-night", kind: "settings" as const, name: "Favorites", values: { "appearance.theme": "dark" } };
    const shared = createFakePresets([NIGHT, FAVORITES, RECENT]);
    const { dialog, view, server } = setup([], shared);
    await dialog.open();
    expect(view().presets.map((preset) => preset.id)).toEqual([FAVORITES.id, RECENT.id]);
    expect(view().problems.newPresetName).toBe(EMPTY_FIELD);

    dialog.movePreset(0, 1);
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual([`reorder ${RECENT.id},${FAVORITES.id}`]);
    expect(shared.list.find((preset) => preset.id === NIGHT.id)).toEqual(NIGHT);
    expect(view().presets.map((preset) => preset.id)).toEqual([RECENT.id, FAVORITES.id]);
  });

  it("keeps no filter in the profile for an Apply that makes it the default filter, so it follows the default from then on", async () => {
    const { dialog, store } = setup([]);
    const kept = vi.fn();
    store.on("filterChosen", kept);
    await dialog.open();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    await dialog.apply();
    expect(kept.mock.calls).toEqual([[expect.objectContaining({ presetId: null })]]);
    dialog.updatePreset();
    await dialog.apply();
    expect(kept.mock.calls.slice(1)).toEqual([[null]]);
  });

  it("keeps the dialog open and applies nothing when the presets cannot be saved", async () => {
    const { dialog, view, store, server, messages, notices, library, panel } = setup([FAVORITES]);
    // A refusal without a reason, as for a body the server can't read.
    server.fakePresets.writeFailure = { status: 500 };
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.typeNewPresetName("Unplayed");
    await dialog.addPreset();

    await dialog.apply();

    expect(notices).toEqual(["Saving presets failed."]);
    expect(messages).toEqual([]);
    expect(dialog.isOpen.value).toBe(true);
    expect(panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(view().presetsChanged).toBe(true);
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(library.commitQuery).not.toHaveBeenCalled();
  });

  it("says a preset save that couldn't reach the server failed, and applies nothing", async () => {
    const { dialog, view, store, server, messages, notices, library } = setup([FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.typeNewPresetName("Unplayed");
    await dialog.addPreset();
    server.fakePresets.writeFailure = "unreachable";

    await dialog.apply();

    expect(notices).toEqual(["Saving presets failed: Couldn't reach the server."]);
    expect(messages).toEqual([]);
    expect(view().presetsChanged).toBe(true);
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(library.commitQuery).not.toHaveBeenCalled();
  });

  it("a server event's load keeps the tab's order, with a preset another device added at the end, and Apply then sends one reorder", async () => {
    const { dialog, view, server, store, serverEvents } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.movePreset(0, 1);
    server.presets = [FAVORITES, RECENT, LONG];

    await serverEvents("sourceStateChanged");
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites", "Long"]);
    expect(view().presetsChanged).toBe(true);
    expect(view().unsaved).toBe(true);
    expect(store.presets.peek().map((preset) => preset.name)).toEqual(["Favorites", "Recent", "Long"]);

    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["reorder preset-recent,preset-favorites,preset-long"]);
    expect(server.presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites", "Long"]);
  });

  it("a server event's load takes the server's preset list while there are no preset changes", async () => {
    const { dialog, view, server, serverEvents } = setup([FAVORITES]);
    await dialog.open();
    server.presets = [FAVORITES, RECENT];
    await serverEvents("tagCatalogChanged");
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);
  });

  it("Discard changes puts back the applied filter and the saved presets at once, applies and saves nothing, and leaves the panel open", async () => {
    const { dialog, view, store, server, library, panel, confirm } = setup([FAVORITES, RECENT]);
    store.pickHeaderPreset("preset-favorites");
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.movePreset(0, 1);
    dialog.typeNewPresetName("Draft");
    dialog.editPreset(presetIdAt(dialog, 0));
    expect(view().unsaved).toBe(true);

    dialog.discardChanges();

    expect(panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(dialog.isOpen.value).toBe(true);
    expect(view().working).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: false });
    expect(view().general).toMatchObject({ favoritesOn: true, onlyNeverPlayed: false });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().presetsChanged).toBe(false);
    expect(view().newPresetName).toBe("");
    expect(view().presetEdit).toBeNull();
    expect(view().heading).toBe("Preset: Favorites");
    expect(view().unsaved).toBe(false);
    expect(server.fakePresets.writes).toHaveLength(0);
    expect(store.appliedFilter.value).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: false });
    expect(library.commitQuery).not.toHaveBeenCalled();
  });

  it("goes back to the default filter and the saved presets on Clear all", async () => {
    const { dialog, view, store } = setup([FAVORITES]);
    store.pickHeaderPreset("preset-favorites");
    await dialog.open();
    dialog.typeNewPresetName("Extra");
    await dialog.addPreset();

    dialog.clearAll();

    expect(view().working).toEqual(createDefaultFilterState());
    expect(view().general).toMatchObject({ favoritesOn: false, favoritesChoice: "only" });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites"]);
    expect(view().heading).toBe("Preset: Default");

    // It differs from the applied filter, so Apply has something to apply, and it is an unsaved change, which the tab
    // keeps while it hides. It is the default filter, so Clear all filters is disabled.
    expect(view().unsaved).toBe(true);
    expect(view().filterIsDefault).toBe(true);
    dialog.close();
    await dialog.open();
    expect(view().working).toEqual(createDefaultFilterState());
    expect(view()).toMatchObject({ unsaved: true });
  });

  it("has nothing to apply after Clear all while the applied filter is the default", async () => {
    const { dialog, view } = setup([FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect(view().unsaved).toBe(true);

    dialog.clearAll();
    expect(view()).toMatchObject({ unsaved: false });
  });

  it("says whether the filter, with each duration as its field reads, is the default one, whatever the preset list", async () => {
    const { dialog, view, store } = setup([FAVORITES, RECENT]);
    store.pickHeaderPreset("preset-recent");
    await dialog.open();
    expect(view().filterIsDefault).toBe(false);
    dialog.clearAll();
    expect(view()).toMatchObject({ filterIsDefault: true, unsaved: true });

    // A duration counts as its field reads, before the field is left, and text that isn't valid is no filter.
    dialog.typeDuration("min", "1:30");
    expect(view().filterIsDefault).toBe(false);
    dialog.typeDuration("min", "1:7x");
    expect(view().filterIsDefault).toBe(false);
    dialog.typeDuration("min", "");
    expect(view().filterIsDefault).toBe(true);

    // A change to the preset list alone leaves it the default filter.
    dialog.movePreset(0, 1);
    expect(view()).toMatchObject({ filterIsDefault: true, presetsChanged: true });
    dialog.toggleTag("Beach", "include");
    expect(view().filterIsDefault).toBe(false);
  });
});

describe("preset dropdown changes", () => {
  it("start the dialog over from the preset dropdown's filter and the saved presets, whether or not it shows, dropping its changes", async () => {
    const { dialog, view, store } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.movePreset(0, 1);

    store.pickHeaderPreset("preset-favorites");
    expect(view().working).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: false });
    expect(view().general).toMatchObject({ favoritesOn: true, favoritesChoice: "only" });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view().unsaved).toBe(false);
    expect(view().heading).toBe("Preset: Favorites");

    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.close();
    expect(view().unsaved).toBe(true);
    store.pickHeaderPreset("");
    expect(view().working).toMatchObject({ favoritesMode: "off", onlyNeverPlayed: false });
    expect(view().unsaved).toBe(false);
  });
});

describe("unsaved state", () => {
  /** Beach, saved with an AND entry for its category, which says nothing. */
  const BEACH_LEFTOVER: ApiPreset = {
    id: "preset-beach",
    kind: "filter",
    name: "Beach",
    filterState: { selectedTags: ["Beach"], categoryLocalMatchModes: { places: 0 } }
  };
  const EVERY_SOURCE: ApiPreset = { id: "preset-every", kind: "filter", name: "Every source", filterState: { includedSourceIds: ["source-1", "source-2"] } };

  const presetSaves = (server: ReturnType<typeof setup>["server"]) => server.fakePresets.writes;

  it("a Local match mode set back to AND leaves no entry, so the filter matches its preset again, and once applied too", async () => {
    const { dialog, view, store } = setup([BEACH_LEFTOVER]);
    store.pickHeaderPreset("preset-beach");
    await dialog.open();
    expect(view().working.categoryLocalMatchModes).toBeNull();
    expect(view().heading).toBe("Preset: Beach");

    dialog.setLocalMatch("places", TAG_MATCH_MODE.Or);
    expect(view().working.categoryLocalMatchModes).toEqual({ places: TAG_MATCH_MODE.Or });
    expect(view()).toMatchObject({ heading: "Preset: Beach*", unsaved: true });
    dialog.setLocalMatch("places", TAG_MATCH_MODE.And);
    expect(view().working.categoryLocalMatchModes).toBeNull();
    expect(view()).toMatchObject({ heading: "Preset: Beach", unsaved: false });

    dialog.setLocalMatch("places", TAG_MATCH_MODE.Or);
    await dialog.apply();
    expect(store.presetMenu.value.entries[0]!.label).toBe("Beach*");
    dialog.setLocalMatch("places", TAG_MATCH_MODE.And);
    expect(view()).toMatchObject({ heading: "Preset: Beach", unsaved: true });
    await dialog.apply();
    expect(store.appliedFilter.peek().categoryLocalMatchModes).toBeNull();
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Beach"]);
    expect(view()).toMatchObject({ unsaved: false });
  });

  it("sources checked back as they were keep the preset's source list, through other General changes too", async () => {
    const { dialog, view, store, serverEvents } = setup([EVERY_SOURCE]);
    store.pickHeaderPreset("preset-every");
    await dialog.open();
    expect(view().heading).toBe("Preset: Every source");

    dialog.checkSource(0, false);
    expect(view().working.includedSourceIds).toEqual(["source-2"]);
    expect(view()).toMatchObject({ heading: "Preset: Every source*", unsaved: true });
    dialog.checkSource(0, true);
    expect(view().working.includedSourceIds).toEqual(["source-1", "source-2"]);
    expect(view()).toMatchObject({ heading: "Preset: Every source", unsaved: false });

    // So do closing and opening the tab, and a server event's load, between unchecking and checking.
    dialog.checkSource(0, false);
    dialog.close();
    await dialog.open();
    await serverEvents("sourceStateChanged");
    dialog.checkSource(0, true);
    expect(view().working.includedSourceIds).toEqual(["source-1", "source-2"]);
    expect(view()).toMatchObject({ heading: "Preset: Every source", unsaved: false });

    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.changeGeneral({ onlyNeverPlayed: false });
    expect(view()).toMatchObject({ heading: "Preset: Every source", unsaved: false });

    dialog.checkSource(1, false);
    await dialog.apply();
    expect(store.presetMenu.value.entries[0]!.label).toBe("Every source*");
    dialog.checkSource(1, true);
    await dialog.apply();
    expect(store.appliedFilter.peek().includedSourceIds).toEqual(["source-1", "source-2"]);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Every source"]);
  });

  it("compares the preset list with the saved one, so a list put back as it was has no changes, and a rename that changes only case does", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    const unchanged = { presetsChanged: false, unsaved: false };

    dialog.movePreset(0, 1);
    expect(view()).toMatchObject({ presetsChanged: true, unsaved: true });
    dialog.movePreset(1, 0);
    expect(view()).toMatchObject(unchanged);

    dialog.editPreset(presetIdAt(dialog, 0));
    dialog.typePresetName("favorites");
    dialog.savePresetEdit();
    expect(view()).toMatchObject({ presetsChanged: true, unsaved: true });
    dialog.editPreset(presetIdAt(dialog, 0));
    dialog.typePresetName("Favorites");
    dialog.savePresetEdit();
    expect(view()).toMatchObject(unchanged);

    dialog.changeGeneral({ maxText: "10:00" });
    dialog.typeNewPresetName("Draft");
    await dialog.addPreset();
    expect(view()).toMatchObject({ presetsChanged: true, unsaved: true });
    dialog.editPreset(presetIdAt(dialog, 2));
    await dialog.deleteEditedPreset();
    dialog.changeGeneral({ maxText: "" });
    expect(view()).toMatchObject(unchanged);
  });

  it("a server event's load takes the server's list for a list put back as it was, and Apply saves none, and after Apply saves a list it is the saved one", async () => {
    const { dialog, view, server, serverEvents } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.movePreset(0, 1);
    dialog.movePreset(1, 0);
    server.presets = [FAVORITES, RECENT, LONG];

    await serverEvents("tagCatalogChanged");
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent", "Long"]);
    expect(view()).toMatchObject({ presetsChanged: false, unsaved: false });
    await dialog.apply();
    expect(presetSaves(server)).toHaveLength(0);

    dialog.movePreset(2, 0);
    await dialog.apply();
    expect(presetSaves(server)).toHaveLength(1);
    expect(view()).toMatchObject({ presetsChanged: false, unsaved: false });
    // The list Apply saved is the one a move then puts back to.
    dialog.movePreset(0, 1);
    dialog.movePreset(1, 0);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Long", "Favorites", "Recent"]);
    expect(view()).toMatchObject({ presetsChanged: false, unsaved: false });
  });

  it("a tag renamed or deleted in a saved preset changes the saved copy too, so the list has no changes and Apply saves none", async () => {
    const beach: ApiPreset = { id: "preset-beach", kind: "filter", name: "Beach", filterState: { selectedTags: ["Beach", "Sunset"] } };
    const { dialog, view, server } = setup([FAVORITES, beach]);
    await dialog.open();
    const unchanged = { presetsChanged: false, unsaved: false };
    /** Renames a tag, or deletes it without a new name, as the tag editor's revision does. */
    const revision = (name: string, renamed?: string) => (selected: string[]) => {
      const at = selected.indexOf(name);
      if (at >= 0) {
        selected.splice(at, 1, ...(renamed ? [renamed] : []));
      }
    };

    dialog.reviseTags(revision("Beach", "Shore"));
    expect(view().presets[1]!.filterState.selectedTags).toEqual(["Shore", "Sunset"]);
    expect(view()).toMatchObject(unchanged);
    dialog.reviseTags(revision("Sunset"));
    expect(view().presets[1]!.filterState.selectedTags).toEqual(["Shore"]);
    expect(view()).toMatchObject(unchanged);

    await dialog.apply();
    expect(presetSaves(server)).toHaveLength(0);
  });

  it("Clear all puts the preset list back to the saved copy, not to a list loaded since", async () => {
    const { dialog, view, store } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.movePreset(0, 1);
    // A preset load the tab doesn't take, as when the server asks the page to sync again.
    store.presets.value = [FAVORITES, RECENT, LONG];

    dialog.clearAll();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(view()).toMatchObject({ presetsChanged: false, unsaved: false });
  });

  for (const which of ["min", "max"] as const) {
    it(`a ${which}imum typed, left, and then emptied is no limit again before the field is left`, async () => {
      const { dialog, view } = setup();
      await dialog.open();
      const text = which === "min" ? "minText" : "maxText";
      const seconds = which === "min" ? "minDurationSeconds" : "maxDurationSeconds";

      dialog.typeDuration(which, "1:30");
      dialog.changeGeneral({ [text]: "1:30" });
      expect(view().working[seconds]).toBe(90);
      expect(view()).toMatchObject({ unsaved: true });

      dialog.typeDuration(which, "");
      expect(view().working[seconds]).toBe(90);
      expect(view()).toMatchObject({ unsaved: false });
    });
  }
});

describe("presets need a filter of their own", () => {
  it("disables Add Preset and Update while the filter, as typed, is the default or a preset's, the chosen one's too, and Update on Default, and says why", async () => {
    const { dialog, view, notices } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.typeNewPresetName("Mine");
    const unavailable = (reason: string) => ({ disabled: true, heldBy: null, reason });
    const noDefault = unavailable(DEFAULT_FILTER_PRESET_REASON);
    // On Default, Update writes into the default filter, which the filter is already.
    expect(view().actions).toMatchObject({ addPreset: noDefault, updatePreset: unavailable(DEFAULT_FILTER_ALREADY_REASON) });
    await dialog.addPreset();
    dialog.updatePreset();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent"]);
    expect(notices).toEqual([]);

    dialog.choosePreset(FAVORITES.id);
    expect(view().actions).toMatchObject({ addPreset: noDefault, updatePreset: noDefault });

    // A duration counts as its field reads, before the field is left.
    dialog.typeDuration("min", "1:30");
    expect(view().actions).toMatchObject({ addPreset: FREE, updatePreset: FREE });
    expect(view().actions.addPreset.reason).toBeUndefined();
    dialog.typeDuration("min", "");
    expect(view().actions).toMatchObject({ addPreset: noDefault, updatePreset: noDefault });

    // Another preset's filter, and then the chosen preset's own, which updating it would leave as it is.
    dialog.changeGeneral({ onlyNeverPlayed: true });
    const recentHasIt = unavailable('Preset "Recent" already has this filter.');
    expect(view().actions).toMatchObject({ addPreset: recentHasIt, updatePreset: recentHasIt });
    dialog.loadPreset();
    const favoritesHasIt = unavailable('Preset "Favorites" already has this filter.');
    expect(view().actions).toMatchObject({ addPreset: favoritesHasIt, updatePreset: favoritesHasIt });
    await dialog.addPreset();
    dialog.updatePreset();
    expect(view().presetsChanged).toBe(false);
    expect(notices).toEqual([]);
  });
});

describe("Only files this browser can play", () => {
  const PLAYABLE: ApiPreset = { id: "preset-playable", kind: "filter", name: "Playable", filterState: { onlyBrowserPlayable: true } };

  it("starts unchecked, marks a change, and Apply applies it and saves it in a new preset", async () => {
    const { dialog, view, store, server } = setup([FAVORITES]);
    await dialog.open();
    expect(view().general.onlyBrowserPlayable).toBe(false);
    expect(view().unsaved).toBe(false);

    dialog.changeGeneral({ onlyBrowserPlayable: true });
    expect(view().working.onlyBrowserPlayable).toBe(true);
    expect(view().unsaved).toBe(true);
    dialog.typeNewPresetName("Playable");
    await dialog.addPreset();
    await dialog.apply();

    expect(server.fakePresets.summaries()).toEqual(["add Playable"]);
    expect(server.fakePresets.writes[0]!.body).toMatchObject({ filterState: { onlyBrowserPlayable: true } });
    expect(store.appliedFilter.value.onlyBrowserPlayable).toBe(true);
  });

  it("Load checks it, and a filter that differs from a preset only by it is a preset of its own", async () => {
    const { dialog, view } = setup([FAVORITES, PLAYABLE]);
    await dialog.open();
    dialog.choosePreset(PLAYABLE.id);
    dialog.loadPreset();
    expect(view().general.onlyBrowserPlayable).toBe(true);
    expect(view().heading).toBe("Preset: Playable");

    dialog.choosePreset(FAVORITES.id);
    dialog.loadPreset();
    expect(view().general.onlyBrowserPlayable).toBe(false);
    dialog.changeGeneral({ onlyBrowserPlayable: true });
    dialog.typeNewPresetName("Playable favorites");
    expect(view().actions).toMatchObject({ addPreset: FREE, updatePreset: FREE });
  });
});

describe("Choose Preset and Load", () => {
  it("choosing loads nothing, and Load loads the chosen preset's filter, or the default filter for Default, keeping the preset list, and is disabled while the filter already is that one", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    expect(view()).toMatchObject({ chosenPreset: null, loadDisabled: true });

    dialog.choosePreset(RECENT.id);
    expect(view()).toMatchObject({ chosenPreset: RECENT.id, headingPreset: null, loadDisabled: false, unsaved: false });
    dialog.loadPreset();
    expect(view()).toMatchObject({ headingPreset: RECENT.id, heading: "Preset: Recent", loadDisabled: true, unsaved: true });
    expect(view().general.onlyNeverPlayed).toBe(true);

    // A duration counts as its field reads.
    dialog.typeDuration("max", "1:00");
    expect(view().loadDisabled).toBe(false);
    dialog.typeDuration("max", "");
    expect(view().loadDisabled).toBe(true);

    dialog.movePreset(1, 0);
    dialog.choosePreset("");
    expect(view().loadDisabled).toBe(false);
    dialog.loadPreset();
    expect(view().working).toEqual(createDefaultFilterState());
    expect(view()).toMatchObject({ headingPreset: null, chosenPreset: null, loadDisabled: true, presetsChanged: true });
    expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites"]);
  });

  it("starts Choose Preset over on the heading's preset each time the Presets section comes into view, and when Apply applies", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.changeGeneral({ favoritesOn: true });
    expect(view().heading).toBe("Preset: Recent*");

    dialog.showTab("presets");
    dialog.choosePreset(FAVORITES.id);
    // Showing the section it is on keeps the choice.
    dialog.showTab("presets");
    expect(view().chosenPreset).toBe(FAVORITES.id);
    dialog.showTab("tags");
    dialog.showTab("presets");
    expect(view().chosenPreset).toBe(RECENT.id);

    // The tab showing on the section, with unsaved changes too.
    dialog.choosePreset(FAVORITES.id);
    dialog.close();
    await dialog.open();
    expect(view()).toMatchObject({ unsaved: true, chosenPreset: RECENT.id });

    dialog.showTab("general");
    dialog.choosePreset(FAVORITES.id);
    await dialog.apply();
    expect(view().chosenPreset).toBe(RECENT.id);
  });
});

describe("the heading while a duration is typed", () => {
  it("keeps the working filter's preset, so backspacing Long's minimum to empty and typing a new one ends as Long*", async () => {
    const { dialog, view, store } = setup([LONG]);
    store.pickHeaderPreset("preset-long");
    await dialog.open();
    expect(view().heading).toBe("Preset: Long");

    // Each text on the way stars Long, the empty one included, though it reads as the default filter.
    for (const text of ["10:", "10", "1", "", "2", "20", "20:", "20:0", "20:00"]) {
      dialog.typeDuration("min", text);
      expect(view()).toMatchObject({ heading: "Preset: Long*", headingPreset: LONG.id });
    }
    dialog.changeGeneral({ minText: "20:00" });
    expect(view()).toMatchObject({ heading: "Preset: Long*", headingPreset: LONG.id });
    await dialog.apply();
    expect(store.activePresetId.value).toBe(LONG.id);
    expect(store.presetMenu.value.entries[0]!.label).toBe("Long*");
  });

  it("stars the heading as the duration's field reads, as the unsaved changes follow it, and for text that isn't valid", async () => {
    const { dialog, view } = setup([FAVORITES, RECENT]);
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    await dialog.apply();
    expect(view()).toMatchObject({ heading: "Preset: Recent", unsaved: false });

    dialog.typeDuration("min", "1:30");
    expect(view()).toMatchObject({ heading: "Preset: Recent*", unsaved: true });
    dialog.typeDuration("min", "1:7x");
    expect(view()).toMatchObject({ heading: "Preset: Recent*", unsaved: true });
    dialog.typeDuration("min", "");
    expect(view()).toMatchObject({ heading: "Preset: Recent", unsaved: false });

    // Typed, left, and emptied, the heading clears with the unsaved changes, before the field is left again.
    dialog.typeDuration("max", "10:00");
    dialog.changeGeneral({ maxText: "10:00" });
    expect(view()).toMatchObject({ heading: "Preset: Recent*", unsaved: true });
    dialog.typeDuration("max", "");
    expect(view().working.maxDurationSeconds).toBe(600);
    expect(view()).toMatchObject({ heading: "Preset: Recent", unsaved: false });
  });
});

describe("preset events", () => {
  function rename(dialog: FilterDialog, id: string, name: string): void {
    dialog.editPreset(id);
    dialog.typePresetName(name);
    dialog.savePresetEdit();
  }

  it("takes another device's changes by the merge, shown or hidden, keeping an unsaved rename and a typed name", async () => {
    const { dialog, view, server, presetEvent } = setup([FAVORITES, LONG, RECENT]);
    await dialog.open();
    rename(dialog, LONG.id, "Longer");
    dialog.typeNewPresetName("Typed");

    // Another device renames Recent.
    server.presets = [FAVORITES, LONG, { ...RECENT, name: "Fresh" }];
    presetEvent();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Longer", "Fresh"]);
    expect(view().savedPresets.map((preset) => preset.name)).toEqual(["Favorites", "Long", "Fresh"]);
    expect(view().newPresetName).toBe("Typed");
    expect(view().presetsChanged).toBe(true);

    // Hidden, it takes another device's new preset, and delete, all the same.
    dialog.close();
    server.presets = [FAVORITES, LONG, { id: "preset-new", kind: "filter", name: "Birds", filterState: { onlyKnownLoudness: true } }];
    presetEvent();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Longer", "Birds"]);
    expect(view().presetsChanged).toBe(true);
  });

  it("does nothing before it has loaded once", () => {
    const { dialog, server, presetEvent } = setup([FAVORITES]);
    server.presets = [FAVORITES, LONG];
    presetEvent();
    expect(dialog.view.value).toBeNull();
  });

  it("doesn't take a reload while Apply's writes are being sent, and Apply's own reload brings the change in", async () => {
    const { dialog, view, server, presetEvent } = setup([FAVORITES, LONG, RECENT]);
    await dialog.open();
    rename(dialog, LONG.id, "Longer");
    dialog.editPreset(RECENT.id);
    await dialog.deleteEditedPreset();

    const applied = dialog.apply();
    // Another device renames Favorites while the writes are on their way.
    server.fakePresets.list = server.fakePresets.list.map((preset) => (preset.id === FAVORITES.id ? { ...preset, name: "Starred" } : preset));
    presetEvent();
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Longer"]);
    expect(view().savedPresets.map((preset) => preset.name)).toEqual(["Favorites", "Long", "Recent"]);
    await applied;

    expect(server.fakePresets.summaries()).toEqual(["delete preset-recent", "rename preset-long Longer"]);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Starred", "Longer"]);
    expect(view().presetsChanged).toBe(false);
  });

  it("takes the applied preset's new filter into the working filter while it is the applied filter, keeping the tab's other changes", async () => {
    const { dialog, view, store, server, presetEvent } = setup([FAVORITES, LONG, RECENT]);
    store.pickHeaderPreset(FAVORITES.id);
    await dialog.open();
    rename(dialog, RECENT.id, "Fresh");
    dialog.typeNewPresetName("Typed");
    dialog.editPreset(LONG.id);
    dialog.typePresetName("Lo");

    server.presets = [{ ...FAVORITES, filterState: { favoritesMode: "only", onlyKnownDuration: true } }, LONG, RECENT];
    presetEvent({ activeChanged: true });
    expect(store.appliedFilter.peek()).toMatchObject({ favoritesMode: "only", onlyKnownDuration: true });
    expect(view().working).toMatchObject({ favoritesMode: "only", onlyKnownDuration: true });
    expect(view().general).toMatchObject({ favoritesOn: true, onlyKnownDuration: true });
    expect(view().heading).toBe("Preset: Favorites");
    expect(view().headingPreset).toBe(FAVORITES.id);
    expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Long", "Fresh"]);
    expect(view().newPresetName).toBe("Typed");
    expect(view().presetEdit).toMatchObject({ id: LONG.id, name: "Lo" });
    expect(view().unsaved).toBe(true);
    expect(view().presetsChanged).toBe(true);
  });

  it("keeps a working filter that differs from the applied filter, a typed duration too, as the user left it", async () => {
    const { dialog, view, store, server, presetEvent } = setup([FAVORITES, LONG]);
    store.pickHeaderPreset(FAVORITES.id);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });

    server.presets = [{ ...FAVORITES, filterState: { favoritesMode: "only", onlyKnownDuration: true } }, LONG];
    presetEvent({ activeChanged: true });
    expect(store.appliedFilter.peek()).toMatchObject({ onlyKnownDuration: true, onlyNeverPlayed: false });
    expect(view().working).toMatchObject({ onlyKnownDuration: false, onlyNeverPlayed: true });
    expect(view().general).toMatchObject({ onlyKnownDuration: false, onlyNeverPlayed: true });
    // The dots now compare the working filter with the new applied filter.
    expect(view().applied).toMatchObject({ onlyKnownDuration: true });

    // A duration typed but not yet taken into the working filter is a change too.
    dialog.discardChanges();
    dialog.typeDuration("min", "00:05");
    server.presets = [{ ...FAVORITES, filterState: { favoritesMode: "only", mediaTypeFilter: 1 } }, LONG];
    presetEvent({ activeChanged: true });
    expect(store.appliedFilter.peek().mediaTypeFilter).toBe(1);
    expect(view().working.mediaTypeFilter).toBe(0);
    expect(view().general.minText).toBe("00:05");
  });
});

describe("server events", () => {
  const THREE_SOURCES = [
    { id: "source-1", displayName: "Movies" },
    { id: "source-2", displayName: "Photos" },
    { id: "source-3", displayName: "Archive" }
  ];

  it.each(["tagCatalogChanged", "sourceAdded", "sourceUpdated", "sourceRemoved", "sourceStateChanged", "resyncRequired"])(
    "%s loads the sources, tags, and presets again while it shows without unsaved changes, without starting over",
    async (event) => {
      const { dialog, view, server, notices, messages, serverEvents, loads } = setup([FAVORITES, RECENT]);
      await dialog.open();
      dialog.typeNewPresetName("Draft");
      dialog.showTab("presets");
      dialog.choosePreset(RECENT.id);
      dialog.editPreset(FAVORITES.id);
      dialog.typePresetName("Fav");
      expect(view().unsaved).toBe(false);
      server.sources = THREE_SOURCES;
      server.presets = [FAVORITES, RECENT, LONG];
      const before = loads();

      await serverEvents(event);

      expect(loads()).toEqual({ sources: before.sources + 1, tags: before.tags + 1, presets: before.presets + 1 });
      expect(view().sources.map((source) => source.id)).toEqual(["source-1", "source-2", "source-3"]);
      expect(view().presets.map((preset) => preset.name)).toEqual(["Favorites", "Recent", "Long"]);
      expect(view()).toMatchObject({ unsaved: false, newPresetName: "Draft", chosenPreset: RECENT.id, presetEdit: { id: FAVORITES.id, name: "Fav" } });
      expect(dialog.tab.value).toBe("presets");
      expect(notices).toEqual([]);
      expect(messages).toEqual([]);
    }
  );

  it.each(["tagCatalogChanged", "sourceAdded", "sourceUpdated", "sourceRemoved", "sourceStateChanged"])(
    "%s loads them again while it has unsaved changes, keeping the working copy, a typed preset name, and an open Edit Preset",
    async (event) => {
      const { dialog, view, server, serverEvents, loads } = setup([FAVORITES, RECENT]);
      await dialog.open();
      dialog.changeGeneral({ onlyNeverPlayed: true });
      dialog.movePreset(0, 1);
      dialog.typeNewPresetName("Draft");
      dialog.editPreset(FAVORITES.id);
      dialog.typePresetName("Fav");
      expect(view().unsaved).toBe(true);
      server.sources = THREE_SOURCES;
      server.presets = [FAVORITES, RECENT, LONG];
      const before = loads();

      await serverEvents(event);

      expect(loads()).toEqual({ sources: before.sources + 1, tags: before.tags + 1, presets: before.presets + 1 });
      expect(view().sources.map((source) => source.id)).toEqual(["source-1", "source-2", "source-3"]);
      expect(view().general.sourceChecked).toHaveLength(3);
      expect(view().working.onlyNeverPlayed).toBe(true);
      expect(view().general.onlyNeverPlayed).toBe(true);
      expect(view().presets.map((preset) => preset.name)).toEqual(["Recent", "Favorites", "Long"]);
      expect(view()).toMatchObject({ unsaved: true, newPresetName: "Draft", presetEdit: { id: FAVORITES.id, name: "Fav" } });
    }
  );

  it("loads nothing while hidden, and loads as it shows again", async () => {
    const { dialog, view, server, serverEvents, loads } = setup();
    await dialog.open();
    dialog.close();
    server.sources = THREE_SOURCES;
    const before = loads();

    await serverEvents("tagCatalogChanged", "sourceAdded", "sourceUpdated", "sourceRemoved", "sourceStateChanged", "resyncRequired");
    expect(loads()).toEqual(before);
    expect(view().sources).toHaveLength(2);

    await dialog.open();
    expect(loads()).toEqual({ sources: before.sources + 1, tags: before.tags + 1, presets: before.presets + 1 });
    expect(view().sources).toHaveLength(3);
  });

  it("loads once for a burst of events", async () => {
    const { dialog, serverEvents, loads } = setup();
    await dialog.open();
    const before = loads();

    await serverEvents("itemsRemoved", "sourceRemoved", "tagCatalogChanged", "sourceAdded", "sourceUpdated", "resyncRequired", "sourceStateChanged");

    expect(loads()).toEqual({ sources: before.sources + 1, tags: before.tags + 1, presets: before.presets + 1 });
  });

  it("a load that fails keeps what the tab shows, says nothing, and logs one line with only the status or the error's kind", async () => {
    const { dialog, view, server, notices, messages, serverEvents, relayed } = setup();
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    server.sources = THREE_SOURCES;
    server.sourcesStatus = 503;

    await serverEvents("sourceStateChanged");
    expect(relayed()).toEqual(["warn filter=event-load-failed status=503"]);

    server.sourcesStatus = 200;
    server.modelType = "text/html";
    await serverEvents("tagCatalogChanged");
    expect(relayed()).toEqual(["warn filter=event-load-failed status=503", "warn filter=event-load-failed error=UnexpectedResponseError"]);

    expect(notices).toEqual([]);
    expect(messages).toEqual([]);
    expect(view().sources).toHaveLength(2);
    expect(view()).toMatchObject({ unsaved: true });
    expect(view().working.onlyNeverPlayed).toBe(true);
  });
});

describe("presets in a profile", () => {
  /** Kids, showing every source, those added later included, and hiding nothing until a test says. */
  const KIDS: Profile = { ...KIDS_PROFILE, followsAllSources: true, sourceIds: [] };
  const NOTHING_HIDDEN = { hiddenTags: [], hiddenCategoryIds: [], hiddenPresetIds: [] };
  /** Places has Alps and Beach, and Mood has Calm. */
  const TAG_MODEL = {
    categories: [
      { id: "places", name: "Places", sortOrder: 0 },
      { id: "mood", name: "Mood", sortOrder: 1 }
    ],
    tags: [
      { name: "Alps", categoryId: "places" },
      { name: "Beach", categoryId: "places" },
      { name: "Calm", categoryId: "mood" }
    ]
  };
  /** A preset with conditions on Alps, Beach, and Calm, and Mood matched with ANY. */
  const SUNNY: ApiPreset = {
    id: "preset-sunny",
    kind: "filter",
    name: "Sunny",
    filterState: { selectedTags: ["Alps", "Beach"], excludedTags: ["Calm"], categoryLocalMatchModes: { mood: 1 } }
  };

  /** A device on `active`, with `profiles` listed, the default profile first, and the tag model above. */
  function inProfile(active: Profile, presets: ApiPreset[], profiles: Profile[] = [MAIN_PROFILE, active]) {
    const device = setup(presets);
    device.server.tagModel = TAG_MODEL;
    device.store.takeProfiles(profiles, NOTHING_HIDDEN);
    device.store.enterProfile(active.id, profileState());
    return device;
  }

  it("names the active profile on a preset's update, so the server keeps its conditions on what the profile hides", async () => {
    const { dialog, store, server } = setup([FAVORITES, RECENT]);
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    store.enterProfile(KIDS_PROFILE.id, profileState());
    await dialog.open();
    dialog.choosePreset(RECENT.id);
    dialog.loadPreset();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    await dialog.apply();

    const updates = server.requests.filter((request) => request.path === "/api/presets/preset-recent/update");
    expect(updates.map((request) => request.body.profileId)).toEqual([KIDS_PROFILE.id]);
  });

  it("follows the applied preset when the profile shows a hidden tag again, while the tab has no changes of its own", async () => {
    const hiding = { ...KIDS, hiddenTags: ["Beach"] };
    const { dialog, view, store } = inProfile(hiding, [FAVORITES, SUNNY]);
    store.pickHeaderPreset(SUNNY.id);
    await dialog.open();
    expect(view().working.selectedTags).toEqual(["Alps"]);

    store.takeProfiles([MAIN_PROFILE, KIDS], NOTHING_HIDDEN);
    expect(view().working.selectedTags).toEqual(["Alps", "Beach"]);
    expect(view().unsaved).toBe(false);
    expect(view().heading).toBe("Preset: Sunny");

    // A change of the tab's own stays as the user left it.
    store.takeProfiles([MAIN_PROFILE, hiding], NOTHING_HIDDEN);
    dialog.changeGeneral({ onlyKnownLoudness: true });
    store.takeProfiles([MAIN_PROFILE, KIDS], NOTHING_HIDDEN);
    expect(view().working.selectedTags).toEqual(["Alps"]);
    expect(view().working.onlyKnownLoudness).toBe(true);
  });

  it("starts from the applied filter, loads a preset, and clears all without the conditions on hidden tags, naming the preset unmodified", async () => {
    // Kids hides Beach and Mood, so Calm too.
    const { dialog, view, store } = inProfile({ ...KIDS, hiddenTags: ["Beach"], hiddenCategoryIds: ["mood"] }, [FAVORITES, SUNNY]);
    store.pickHeaderPreset(SUNNY.id);
    await dialog.open();
    expect(view().working).toMatchObject({ selectedTags: ["Alps"], excludedTags: [], categoryLocalMatchModes: null });
    expect(view().heading).toBe("Preset: Sunny");
    expect(view().unsaved).toBe(false);

    dialog.choosePreset("");
    dialog.loadPreset();
    expect(view().heading).toBe("Preset: Default");
    dialog.choosePreset(SUNNY.id);
    dialog.loadPreset();
    expect(view().working).toMatchObject({ selectedTags: ["Alps"], excludedTags: [], categoryLocalMatchModes: null });
    expect([view().heading, view().loadDisabled, view().unsaved]).toEqual(["Preset: Sunny", true, false]);

    store.takeProfiles([MAIN_PROFILE, { ...KIDS, hiddenTags: ["Beach"], hiddenCategoryIds: ["mood"], defaultFilter: { selectedTags: ["Beach", "Alps"] } }]);
    dialog.clearAll();
    expect(view().working.selectedTags).toEqual(["Alps"]);
    expect(view().heading).toBe("Preset: Default");
  });

  it("compares filters without the conditions on the tags and sources the profile hides, for the heading, Load, the dots, and the presets that hold a filter", async () => {
    // Kids shows only the first source and hides Beach, so the preset's second source and Beach don't count.
    const kids = { ...KIDS_PROFILE, sourceIds: ["source-1"], hiddenTags: ["Beach"] };
    const sourced: ApiPreset = { id: "preset-sourced", kind: "filter", name: "Sourced", filterState: { selectedTags: ["Alps", "Beach"], includedSourceIds: ["source-1", "source-2"] } };
    // The same filter as the profile sees it.
    const alpsHere: ApiPreset = { id: "preset-alps", kind: "filter", name: "Alps here", filterState: { selectedTags: ["Alps"], includedSourceIds: ["source-1"] } };
    const { dialog, view, store } = inProfile(kids, [FAVORITES, sourced, alpsHere]);
    store.pickHeaderPreset(sourced.id);
    await dialog.open();
    expect(view().sources.map((source) => source.id)).toEqual(["source-1"]);
    expect([view().heading, view().unsaved, view().filterPreset]).toEqual(["Preset: Sourced", false, sourced.id]);
    expect(view().actions.addPreset.reason).toBe('Preset "Sourced" already has this filter.');
    dialog.choosePreset(sourced.id);
    expect(view().loadDisabled).toBe(true);

    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect([view().heading, view().unsaved, view().filterPreset]).toEqual(["Preset: Sourced*", true, null]);
    dialog.changeGeneral({ onlyNeverPlayed: false });
    expect([view().heading, view().unsaved]).toEqual(["Preset: Sourced", false]);
    dialog.loadIntoFilter(alpsHere.id);
    expect(view().working.includedSourceIds).toEqual(["source-1"]);
    expect(view().unsaved).toBe(false);
  });

  it("sends a preset's update only when its filter differs as the profile sees it", async () => {
    const { dialog, view, store, server } = inProfile({ ...KIDS, hiddenTags: ["Beach"] }, [FAVORITES, SUNNY]);
    store.pickHeaderPreset(SUNNY.id);
    await dialog.open();
    dialog.choosePreset(SUNNY.id);
    // Update writes the filter without Beach into Sunny, then back without it once more, which the profile sees as Sunny's.
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    dialog.changeGeneral({ onlyKnownLoudness: false });
    dialog.updatePreset();
    expect(view().presets.find((row) => row.id === SUNNY.id)!.filterState.selectedTags).toEqual(["Alps"]);
    expect([view().presetsChanged, view().unsaved]).toEqual([false, false]);
    // Another change saves the list, without that update.
    dialog.editPreset(FAVORITES.id);
    dialog.typePresetName("Faves");
    dialog.savePresetEdit();
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual([`rename ${FAVORITES.id} Faves`]);

    dialog.choosePreset(SUNNY.id);
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    await dialog.apply();
    expect(server.fakePresets.summaries().slice(1)).toEqual([`update ${SUNNY.id}`]);
  });

  it("lists only the presets the profile shows, keeping the others for the reorder, and shows another device's change to what it hides, keeping the tab's changes", async () => {
    const kids = { ...KIDS, hiddenPresetIds: [RECENT.id] };
    const { dialog, view, store, server } = inProfile(kids, [FAVORITES, RECENT, LONG]);
    await dialog.open();
    expect(view().shownPresets.map((row) => row.name)).toEqual(["Favorites", "Long"]);
    expect(view().presets.map((row) => row.name)).toEqual(["Favorites", "Recent", "Long"]);

    // Recent has this filter, but the profile hides it, so the tab names no preset for it, and Add Preset doesn't name it.
    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect([view().filterPreset, view().actions.addPreset.reason]).toEqual([null, HIDDEN_PRESET_FILTER_REASON]);
    store.takeProfiles([MAIN_PROFILE, { ...kids, hiddenPresetIds: [FAVORITES.id] }]);
    expect(view().shownPresets.map((row) => row.name)).toEqual(["Recent", "Long"]);
    expect([view().unsaved, view().working.onlyNeverPlayed]).toEqual([true, true]);
    expect(view().filterPreset).toBe(RECENT.id);

    // Long to the top goes before Recent, Favorites keeping its place.
    dialog.movePreset(1, 0);
    expect(view().presets.map((row) => row.name)).toEqual(["Favorites", "Long", "Recent"]);
    dialog.discardChanges();
    dialog.movePreset(0, 1);
    expect(view().presets.map((row) => row.name)).toEqual(["Favorites", "Long", "Recent"]);
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual([`reorder ${FAVORITES.id},${LONG.id},${RECENT.id}`]);
  });

  it("tells for each preset whether Update from filter can save into it, checking a hidden preset's filter only where the server stores the tab's", async () => {
    // Kids hides Beach and Recent. Favorites has no condition on Beach, so updating it would store Recent's filter, while
    // Sunny has one, which the server keeps, so it is left to the server.
    const { dialog, view } = inProfile({ ...KIDS, hiddenTags: ["Beach"], hiddenPresetIds: [RECENT.id] }, [FAVORITES, SUNNY, RECENT]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    expect(view().updateFromFilterReasons[FAVORITES.id]).toBe(HIDDEN_PRESET_FILTER_REASON);
    expect(view().updateFromFilterReasons[SUNNY.id]).toBeNull();

    dialog.updateFromFilter(FAVORITES.id);
    expect(view().presets.find((row) => row.id === FAVORITES.id)!.filterState.onlyNeverPlayed).toBe(false);
    dialog.updateFromFilter(SUNNY.id);
    expect(view().presets.find((row) => row.id === SUNNY.id)!.filterState.onlyNeverPlayed).toBe(true);
  });

  it("checks a new or edited preset's name against every preset, saying when only a preset the profile hides has it", async () => {
    const { dialog, view } = inProfile({ ...KIDS, hiddenPresetIds: [RECENT.id] }, [FAVORITES, RECENT, LONG]);
    await dialog.open();
    dialog.typeNewPresetName("recent");
    expect(view().problems.newPresetName).toEqual({ message: HIDDEN_PRESET_NAME_PROBLEM });
    dialog.typeNewPresetName("LONG");
    expect(view().problems.newPresetName).toEqual({ message: PRESET_NAME_PROBLEM });
    dialog.editPreset(LONG.id);
    dialog.typePresetName("Recent ");
    expect(view().presetEditProblem).toEqual({ message: HIDDEN_PRESET_NAME_PROBLEM });
    dialog.typePresetName("favorites");
    expect(view().presetEditProblem).toEqual({ message: PRESET_NAME_PROBLEM });
  });

  it("asks which profiles show a new preset once a second profile exists, creating it as the answer says, and a cancel keeps the name", async () => {
    const lone = setup([FAVORITES]);
    lone.store.takeProfiles([MAIN_PROFILE]);
    await lone.dialog.open();
    lone.dialog.changeGeneral({ onlyNeverPlayed: true });
    lone.dialog.typeNewPresetName("Mine");
    await lone.dialog.addPreset();
    expect(lone.choose).not.toHaveBeenCalled();
    expect(lone.view().presets.map((row) => row.name)).toEqual(["Favorites", "Mine"]);

    const { dialog, view, choose, server } = inProfile(KIDS, [FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.typeNewPresetName(" Mine ");
    choose.mockResolvedValueOnce(null);
    await dialog.addPreset();
    expect(choose.mock.calls.map(([request]) => request)).toEqual([
      { message: 'Which profiles show the new preset "Mine"?', choices: ["Only this profile", "All profiles"] }
    ]);
    expect(view().presets.map((row) => row.name)).toEqual(["Favorites"]);
    expect(view().newPresetName).toBe(" Mine ");

    choose.mockResolvedValueOnce("Only this profile");
    await dialog.addPreset();
    dialog.changeGeneral({ onlyKnownDuration: true });
    dialog.typeNewPresetName("Ours");
    await dialog.addPreset();
    expect(view().presets.map((row) => row.name)).toEqual(["Favorites", "Mine", "Ours"]);
    expect(view().shownPresets.map((row) => row.name)).toEqual(["Favorites", "Mine", "Ours"]);
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["add Mine only kids", "add Ours"]);
  });

  it("holds Edit Preset's Show in until Apply saves it, a choice put back holding nothing, and Discard changes and Clear all drop it", async () => {
    const { dialog, view, server } = inProfile(MAIN_PROFILE, [FAVORITES, RECENT], [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await dialog.open();
    dialog.editPreset(RECENT.id);
    const everywhere = { showsInNewProfiles: true, profileIds: [KIDS.id, TRAVEL_PROFILE.id] };
    expect(view().presetEdit!.showIn).toEqual(everywhere);
    dialog.choosePresetShowIn({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] });
    dialog.savePresetEdit();
    expect([view().presetsChanged, view().unsaved]).toEqual([true, true]);
    dialog.editPreset(RECENT.id);
    expect(view().presetEdit!.showIn).toEqual({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] });
    // Put back as it was saved, in another order.
    dialog.choosePresetShowIn({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id, KIDS.id] });
    dialog.savePresetEdit();
    expect([view().presetsChanged, view().unsaved]).toEqual([false, false]);

    for (const drop of [() => dialog.discardChanges(), () => dialog.clearAll()]) {
      dialog.editPreset(RECENT.id);
      dialog.choosePresetShowIn({ showsInNewProfiles: false, profileIds: [] });
      dialog.savePresetEdit();
      expect(view().presetsChanged).toBe(true);
      drop();
      expect(view().presetsChanged).toBe(false);
      dialog.editPreset(RECENT.id);
      expect(view().presetEdit!.showIn).toEqual(everywhere);
      dialog.cancelPresetEdit();
    }

    dialog.editPreset(RECENT.id);
    dialog.choosePresetShowIn({ showsInNewProfiles: false, profileIds: [KIDS.id] });
    dialog.savePresetEdit();
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual([`visibility ${RECENT.id} kids`]);
    expect(server.fakePresets.writes[0]!.body).toEqual({ changes: [{ kind: "preset", id: RECENT.id, showsInNewProfiles: false, profileIds: [KIDS.id] }], clientId: "client-1" });
    expect([view().presetsChanged, view().unsaved]).toEqual([false, false]);
  });

  it("hides a preset whose held Show in leaves the active profile out until Apply, and a new preset's Show in starts from its creation answer", async () => {
    const { dialog, view, choose, server } = inProfile(KIDS, [FAVORITES, RECENT], [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await dialog.open();
    dialog.editPreset(RECENT.id);
    dialog.choosePresetShowIn({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] });
    dialog.savePresetEdit();
    expect(view().shownPresets.map((row) => row.name)).toEqual(["Favorites"]);
    dialog.discardChanges();
    expect(view().shownPresets.map((row) => row.name)).toEqual(["Favorites", "Recent"]);

    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.typeNewPresetName("Mine");
    choose.mockResolvedValueOnce("Only this profile");
    await dialog.addPreset();
    dialog.changeGeneral({ onlyKnownDuration: true });
    dialog.typeNewPresetName("Ours");
    choose.mockResolvedValueOnce("Only this profile");
    await dialog.addPreset();
    const [mine, ours] = view().presets.slice(2).map((row) => row.id);
    dialog.editPreset(mine!);
    expect(view().presetEdit!.showIn).toEqual({ showsInNewProfiles: false, profileIds: [KIDS.id] });
    dialog.choosePresetShowIn({ showsInNewProfiles: false, profileIds: [KIDS.id, TRAVEL_PROFILE.id] });
    dialog.savePresetEdit();
    // Ours keeps its creation answer's Show in, which its create saves.
    dialog.editPreset(ours!);
    dialog.savePresetEdit();
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual(["add Mine only kids", "add Ours only kids", "visibility preset-3 kids,travel"]);
    expect([view().presetsChanged, view().unsaved]).toEqual([false, false]);
  });

  it("stops Apply at a refused Show in, saying why, keeping it and applying nothing", async () => {
    const { dialog, view, store, server, notices } = inProfile(MAIN_PROFILE, [FAVORITES, RECENT], [MAIN_PROFILE, KIDS]);
    await dialog.open();
    dialog.changeGeneral({ onlyNeverPlayed: true });
    dialog.editPreset(RECENT.id);
    dialog.choosePresetShowIn({ showsInNewProfiles: false, profileIds: [] });
    dialog.savePresetEdit();
    server.fakePresets.writeFailure = { status: 404, error: PRESET_GONE };
    await dialog.apply();
    expect(notices).toEqual([`Saving presets failed: ${PRESET_GONE}`]);
    expect(store.appliedFilter.value.onlyNeverPlayed).toBe(false);
    expect([view().presetsChanged, view().unsaved]).toEqual([true, true]);

    server.fakePresets.writeFailure = null;
    await dialog.apply();
    expect(server.fakePresets.summaries()).toEqual([`visibility ${RECENT.id} none (404)`, `visibility ${RECENT.id} none`]);
    expect(store.appliedFilter.value.onlyNeverPlayed).toBe(true);
  });
});

describe("the profile's default filter", () => {
  /** The filter Update on Default makes the default one here: only files without known loudness. */
  const LOUDNESS = { ...createDefaultFilterState(), onlyKnownLoudness: true };

  it("is what Default loads, and Update on Default writes the filter into it, until Apply saves it into the profile", async () => {
    const { dialog, view, store, server, messages, library } = setup([FAVORITES]);
    store.takeProfiles([MAIN_PROFILE]);
    await dialog.open();
    expect(view().actions.updatePreset).toEqual({ ...DISABLED, reason: DEFAULT_FILTER_ALREADY_REASON });

    dialog.changeGeneral({ onlyKnownLoudness: true });
    expect(view().actions.updatePreset).toEqual({ disabled: false, heldBy: null });
    dialog.updatePreset();
    expect(messages.at(-1)).toBe("Updated Default locally — Apply to save.");
    expect(view()).toMatchObject({ unsaved: true, filterIsDefault: true, heading: "Preset: Default" });
    expect(view().actions.updatePreset).toEqual({ ...DISABLED, reason: DEFAULT_FILTER_ALREADY_REASON });
    // A preset may not hold it, nor the built-in one, which the server refuses.
    expect(view().actions.addPreset).toMatchObject({ disabled: true, reason: DEFAULT_FILTER_PRESET_REASON });
    dialog.changeGeneral({ onlyKnownLoudness: false });
    expect(view().actions.addPreset).toMatchObject({ disabled: true, reason: DEFAULT_FILTER_PRESET_REASON });
    expect(view().heading).toBe("Preset: Default*");
    // The filter is the applied one again, and the default filter's change alone is still one to apply.
    expect(view().unsaved).toBe(true);
    dialog.loadPreset();
    expect(view().working).toEqual(LOUDNESS);

    await dialog.apply();
    expect(server.requests.filter((request) => request.path === "/api/profiles/default/update").map((request) => request.body)).toEqual([
      { defaultFilter: serializeFilterStateForApi(LOUDNESS), clientId: "client-1" }
    ]);
    expect(store.defaultFilter.value).toEqual(LOUDNESS);
    expect(store.appliedFilter.value).toEqual(LOUDNESS);
    expect(store.presetMenu.value.entries[0]!.label).toBe("Default");
    expect(view().unsaved).toBe(false);
    expect(library.commitQuery).toHaveBeenCalled();
  });

  it("goes back to the saved one on Clear all and Discard changes", async () => {
    const { dialog, view, store } = setup([FAVORITES]);
    store.takeProfiles([MAIN_PROFILE]);
    await dialog.open();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    dialog.clearAll();
    expect(view().defaultFilter).toEqual(createDefaultFilterState());
    expect(view().working).toEqual(createDefaultFilterState());
    expect(view().unsaved).toBe(false);

    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    dialog.discardChanges();
    expect(view().defaultFilter).toEqual(createDefaultFilterState());
    expect(view().unsaved).toBe(false);
  });

  it("keeps the change unsaved and applies nothing when the server refuses it, saying why", async () => {
    const { dialog, view, store, server, notices } = setup([FAVORITES]);
    store.takeProfiles([MAIN_PROFILE]);
    server.profileUpdateStatus = 400;
    server.profileUpdateReason = "The default filter isn't a filter the server can read.";
    await dialog.open();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    await dialog.apply();

    expect(notices).toEqual(["Saving the default filter failed: The default filter isn't a filter the server can read."]);
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(view()).toMatchObject({ unsaved: true, defaultFilter: LOUDNESS });
  });

  it.each([
    ["a preset's rename", "/rename", "Saving presets failed: The server didn't answer in time."],
    ["a Show in", "/visibility", "Saving presets failed: The server didn't answer in time."],
    ["the default filter", "/update", "Saving the default filter failed: The server didn't answer in time."]
  ])("stays unsaved with the rest when the server doesn't answer Apply's %s save in time, and Apply can be pressed again", async (_what, path, notice) => {
    const { dialog, view, store, server, notices } = setup([FAVORITES]);
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    await dialog.open();
    dialog.editPreset(FAVORITES.id);
    dialog.typePresetName("Best");
    dialog.choosePresetShowIn({ showsInNewProfiles: false, profileIds: [] });
    dialog.savePresetEdit();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    dialog.updatePreset();
    server.unanswered = path;
    const sent = () => server.requests.filter((request) => request.path.endsWith(path)).length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const applied = dialog.apply();
      await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS - 1);
      void dialog.apply();
      expect([dialog.applying.value, sent(), notices]).toEqual([true, 1, []]);
      await vi.advanceTimersByTimeAsync(1);
      await applied;
    } finally {
      vi.useRealTimers();
    }
    expect([dialog.applying.value, notices, view().unsaved, store.appliedFilter.value.onlyKnownLoudness]).toEqual([false, [notice], true, false]);

    server.unanswered = null;
    await reloaded();
    await dialog.apply();
    expect([dialog.applying.value, view().unsaved, store.appliedFilter.value.onlyKnownLoudness]).toEqual([false, false, true]);
  });

  it("is applied and saved though the presets Apply loads again don't answer in time", async () => {
    const { dialog, store, server, notices, panel } = setup([FAVORITES]);
    const chosen: unknown[] = [];
    store.on("filterChosen", (filter) => chosen.push(filter?.filterState.onlyKnownLoudness));
    await dialog.open();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    server.unanswered = "/api/presets";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const applied = dialog.apply();
      await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS - 1);
      expect([dialog.applying.value, chosen]).toEqual([true, []]);
      await vi.advanceTimersByTimeAsync(1);
      await applied;
    } finally {
      vi.useRealTimers();
    }
    expect([dialog.applying.value, chosen, panel.closeIfOverlay.mock.calls.length, notices]).toEqual([false, [true], 1, []]);
  });

  it("isn't applied while a profile switch is loading", async () => {
    const { dialog, view, store, server } = setup([FAVORITES]);
    await dialog.open();
    dialog.changeGeneral({ onlyKnownLoudness: true });
    const before = server.requests.length;
    store.switchingProfile.value = true;
    await dialog.apply();
    expect([server.requests.length - before, view().unsaved, store.appliedFilter.value.onlyKnownLoudness]).toEqual([0, true, false]);
  });

  it("takes a renamed tag into the tab's default filter and its saved copy, so Default stays Default", async () => {
    const { dialog, view, store } = setup([FAVORITES]);
    store.takeProfiles([{ ...MAIN_PROFILE, defaultFilter: { excludedTags: ["Beach"] } }]);
    await dialog.open();
    dialog.loadPreset();
    expect(view().filterIsDefault).toBe(true);

    dialog.reviseTags((selected, excluded) => {
      excluded.splice(0, excluded.length, ...excluded.map((tag) => (tag === "Beach" ? "Shore" : tag)));
    });
    expect(view().defaultFilter.excludedTags).toEqual(["Shore"]);
    expect(view().savedDefaultFilter.excludedTags).toEqual(["Shore"]);
    expect(view().filterIsDefault).toBe(true);
    expect(view().actions.updatePreset).toEqual({ ...DISABLED, reason: DEFAULT_FILTER_ALREADY_REASON });
  });

  it("takes another device's change as the saved one, and the tab's own while it hasn't changed it", async () => {
    const { dialog, view, store } = setup([FAVORITES]);
    store.takeProfiles([MAIN_PROFILE]);
    await dialog.open();
    store.takeProfiles([{ ...MAIN_PROFILE, defaultFilter: serializeFilterStateForApi(LOUDNESS) }]);
    expect(view()).toMatchObject({ defaultFilter: LOUDNESS, savedDefaultFilter: LOUDNESS });
    // The device was on Default, so its applied filter followed the new default.
    expect(store.appliedFilter.value).toEqual(LOUDNESS);

    const unplayed = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    dialog.changeGeneral({ onlyNeverPlayed: true, onlyKnownLoudness: false });
    dialog.updatePreset();
    store.takeProfiles([MAIN_PROFILE]);
    expect(view()).toMatchObject({ defaultFilter: unplayed, savedDefaultFilter: createDefaultFilterState() });
  });
});

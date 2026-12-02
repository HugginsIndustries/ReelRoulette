import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAYBACK_REQUEST_TIMEOUT_MS } from "../api/serverRequest";
import type { NotifyRequest } from "../notifications/notifications";
import { createValuesTab, DEFAULT_FIXED_REASON } from "../presets/valuesTab";
import { APPLYING_REASON, SWITCHING_REASON } from "../profiles/profiles";
import { createAppStore, type ApiPreset } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { createProfileSaves } from "../state/profileSaves";
import { createProfileValues, readAccepted, readBoolean, type KeptValues } from "../state/profileValues";
import type { MenuItem } from "../ui/menuModel";
import type { FieldProblem } from "../validation/fieldValidation";
import { createFakePresets, type FakePreset } from "./fakePresetServer";
import { memoryStorage } from "./memoryStorage";
import { KIDS_PROFILE, MAIN_PROFILE, profileState } from "./profileFixtures";
import { routePath, type RouteFill } from "../api/routes";
import type { AppApi } from "../state/appApi";

const NOT_SAVED = "The server couldn't write to the library.";
const NIGHT: FakePreset = { id: "night", kind: "settings", name: "Night", values: { dark: true, step: 5 } };
const DAY: FakePreset = { id: "day", kind: "settings", name: "Day", values: { dark: false, step: 10 } };
const OTHER_KIND: FakePreset = { id: "spread", kind: "randomization", name: "Night", values: { dark: true } };

/** The store's own settings, at their defaults, which every preset the tab saves holds too. */
const STORE_SETTINGS = {
  "developer.dontRecordPlays": false,
  "playback.advanceAfter": 10,
  "playback.autoplayMode": "normal",
  "playback.loopStopsAutoplay": true,
  "playback.playBehavior": "insert"
};

interface Sent {
  path: string;
  body: any;
  signal?: AbortSignal | null;
  answer(response: Response): void;
}

afterEach(() => {
  vi.useRealTimers();
});

/**
 * A Settings tab of two settings, `dark`, off by default, and `step`, 5 by default, on a page in Main, whose profile
 * keeps `kept`. The fake server answers each write at once, unless `held` holds the ones to a path.
 */
async function setup(kept: { values?: KeptValues; presetId?: string | null; unchanged?: boolean } = {}, presets: FakePreset[] = [NIGHT, DAY, OTHER_KIND]) {
  const fake = createFakePresets(presets);
  const sent: Sent[] = [];
  const held = new Set<string>();
  const refused = new Set<string>();
  const notices: string[] = [];
  const questions: string[] = [];
  const messages: NotifyRequest[] = [];
  const copied: string[] = [];
  const steps: string[] = [];
  const listeners: Record<string, () => void> = {};
  const values = createProfileValues();
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(memoryStorage()),
    values,
    relay: () => {}
  });
  const dark = values.setting("dark", readBoolean(false));
  const step = values.setting("step", readAccepted(5, (value): value is number => value === 5 || value === 10 || value === 20));
  const answerOf = (path: string, body: any) =>
    Array.from(refused).some((part) => path.endsWith(part))
      ? new Response(JSON.stringify({ error: NOT_SAVED }), { status: 500, headers: { "Content-Type": "application/json" } })
      : (fake.answer("POST", path, body) ?? new Response(null, { status: 200 }));
  const api = {
    post: ((route: string, body?: any, options?: RouteFill & RequestInit) => {
      const path = routePath(route, options);
      if (!Array.from(held).some((part) => path.endsWith(part))) {
        sent.push({ path, body, signal: options?.signal, answer: () => {} });
        return Promise.resolve(answerOf(path, body));
      }
      return new Promise<Response>((answer, fail) => {
        sent.push({ path, body, signal: options?.signal, answer });
        options?.signal?.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")));
      });
    }) as unknown as AppApi["post"]
  };
  const dialogs = {
    notice: async (text: string) => void notices.push(text),
    confirm: async (request: { message: string }) => {
      questions.push(request.message);
      return true;
    },
    choose: async () => null
  };
  const saves = createProfileSaves({ api, dialogs, values, store });
  const connection = {
    async loadPresets() {
      steps.push("load presets");
      store.presets.value = fake.list as ApiPreset[];
      return true;
    },
    on: (event: string, listener: () => void) => void (listeners[event] = listener)
  };
  store.presets.value = fake.list as ApiPreset[];
  const tab = createValuesTab({
    values,
    kind: values.kinds.settings,
    saves,
    store,
    api: api as never,
    connection: connection as never,
    panel: {
      closeIfOverlay: async () => void steps.push("close overlay")
    },
    dialogs: dialogs as never,
    notifications: { notify: (request) => void messages.push(request) },
    copyText: async (text) => void copied.push(text),
    words: { tab: "Settings", holds: "settings", current: "Settings", applied: "Settings applied." },
    valuesPut: () => steps.push("values put"),
    onApplied: () => steps.push("applied")
  });
  store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
  const enter = (id: string, state: typeof kept) => {
    const own = profileState();
    store.enterProfile(id, { ...own, settings: { presetId: state.presetId ?? null, values: state.values ?? {}, unchanged: state.unchanged ?? Object.keys(state.values ?? {}).length === 0 } });
  };
  enter(MAIN_PROFILE.id, kept);
  tab.open();
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const view = () => tab.view.peek();
  return {
    tab,
    values,
    store,
    dark,
    step,
    fake,
    sent,
    notices,
    questions,
    messages,
    copied,
    steps,
    held,
    refused,
    listeners,
    settle,
    view,
    enter: (id: string, state: typeof kept = {}) => enter(id, state),
    held_: () => [dark.value.peek(), step.value.peek()],
    saved: () => [dark.saved.peek(), step.saved.peek()],
    /** The values saves, as sent. */
    valuesSent: () => sent.filter(({ path }) => path.endsWith("/values")).map(({ body }) => body),
    /** The newest request, which the test answers as the server takes it. */
    async land(request = sent.at(-1)!) {
      request.answer(answerOf(request.path, request.body));
      await settle();
    },
    /** Picks an item in a preset row's menu. */
    pick(id: string, label: string): void {
      this.menu(id)[label]!.onPick({} as HTMLElement);
    },
    /** A preset row's menu, by each item's label. */
    menu(id: string): Record<string, MenuItem> {
      return Object.fromEntries(tab.presetGroups(id)!.flat().map((item) => [item.label, item]));
    },
    /** Another device's update of a preset, which the page's list takes. */
    updateElsewhere(id: string, held: KeptValues) {
      fake.list = fake.list.map((preset) => (preset.id === id ? { ...preset, values: held } : preset));
      store.presets.value = fake.list as ApiPreset[];
    },
    add(name: string) {
      tab.typeNewPresetName(name);
      return tab.addPreset();
    }
  };
}

/** A page in one profile, so the question of which profiles show a new preset isn't asked. */
async function setupAlone(...options: Parameters<typeof setup>) {
  const page = await setup(...options);
  page.store.takeProfiles([MAIN_PROFILE]);
  return page;
}

describe("the heading", () => {
  it("names Default, or the first preset with the tab's values, or else the last one, starred", async () => {
    const page = await setup();
    const headings = [page.view().heading];
    page.dark.set(true);
    headings.push(page.view().heading);
    page.step.set(20);
    headings.push(page.view().heading);
    page.dark.set(false);
    page.step.set(10);
    headings.push(page.view().heading);
    page.step.set(5);
    headings.push(page.view().heading);
    // A randomization preset's values never count.
    expect(headings).toEqual(["Preset: Default", "Preset: Night", "Preset: Night*", "Preset: Day", "Preset: Default"]);
    expect(page.view().unsaved).toBe(false);
  });

  it("goes back to the preset the profile remembers, starred while its values differ, or Default* when the profile doesn't show it", async () => {
    const page = await setup({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    expect(page.view().heading).toBe("Preset: Night*");
    page.dark.set(false);
    page.step.set(10);
    expect(page.view().heading).toBe("Preset: Day");
    page.tab.discardChanges();
    expect(page.view().heading).toBe("Preset: Night*");

    page.enter(KIDS_PROFILE.id, { values: { dark: true }, presetId: "gone", unchanged: false });
    expect([page.view().heading, page.view().headingPreset]).toEqual(["Preset: Night", "night"]);
    page.enter(MAIN_PROFILE.id, { values: { step: 20 }, presetId: "gone", unchanged: false });
    expect([page.view().heading, page.view().headingPreset]).toEqual(["Preset: Default*", "gone"]);
  });

  it("shows no star on a preset used unchanged once another device updates it, until something changes, and Load then brings the new values", async () => {
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    page.updateElsewhere("night", { dark: true, step: 20 });
    expect([page.view().heading, page.view().unsaved, page.view().loadDisabled]).toEqual(["Preset: Night", false, false]);

    page.dark.set(false);
    page.step.set(10);
    page.step.set(20);
    expect(page.view().heading).toBe("Preset: Day*");
    page.tab.discardChanges();
    expect(page.view().heading).toBe("Preset: Night");

    // Deleted, it can't be named.
    page.fake.list = [DAY];
    page.store.presets.value = page.fake.list as ApiPreset[];
    expect(page.view().heading).toBe("Preset: Default*");
  });

  it.each(["here", "on another device"])("names a preset added from the same values once its own is deleted %s, and Apply puts the profile on it", async (where) => {
    const page = await setupAlone({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    if (where === "here") {
      await page.tab.deletePreset("night");
    } else {
      page.fake.list = [DAY];
      page.store.presets.value = page.fake.list as ApiPreset[];
    }
    expect(page.view().heading).toBe("Preset: Default*");
    await page.add("Night 2");
    expect(page.view().heading).toBe("Preset: Night 2");
    await page.tab.apply();
    const { id } = page.fake.list.find(({ name }) => name === "Night 2")!;
    expect(page.valuesSent()).toEqual([{ kind: "settings", values: { ...STORE_SETTINGS, dark: true, step: 5 }, replacesAll: true, presetId: id }]);
    expect([page.view().heading, page.values.kinds.settings.preset.peek()]).toEqual(["Preset: Night 2", { id, unchanged: true }]);
    expect(Object.keys(page.menu(id))).not.toContain("Apply");
  });

  it("is Default* once its own is deleted here, and Apply puts the profile on Default with its values as they were", async () => {
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    await page.tab.deletePreset("night");
    await page.tab.apply();
    expect([page.fake.summaries(), page.valuesSent()]).toEqual([["delete night"], [{ kind: "settings", values: { dark: true }, replacesAll: true, presetId: null }]]);
    expect([page.view().heading, page.saved(), page.values.kinds.settings.preset.peek()]).toEqual(["Preset: Default*", [true, 5], { id: null, unchanged: false }]);
  });

  it.each(["Old Night", "Day"])("names the preset given the values the page still shows once another device updates its own, %s here, and Apply puts the profile on it", async (name) => {
    const page = await setupAlone({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    page.updateElsewhere("night", { dark: true, step: 20 });
    if (name === "Day") {
      page.tab.showSection("presets");
      page.tab.choosePreset("day");
      page.tab.updatePreset();
    } else {
      await page.add(name);
    }
    expect(page.view().heading).toBe(`Preset: ${name}`);
    await page.tab.apply();
    const { id } = page.fake.list.find((preset) => preset.name === name)!;
    expect(page.valuesSent()).toEqual([{ kind: "settings", values: { ...STORE_SETTINGS, dark: true, step: 5 }, replacesAll: true, presetId: id }]);
    expect([page.view().heading, page.values.kinds.settings.preset.peek()]).toEqual([`Preset: ${name}`, { id, unchanged: true }]);
    expect([Object.keys(page.menu(id)).includes("Apply"), Object.keys(page.menu("night")).includes("Apply")]).toEqual([false, true]);
  });

  it("keeps no star after this page's own Apply, with changes or a preset's values", async () => {
    const page = await setup({ values: { dark: true, step: 10 }, presetId: "night", unchanged: false });
    page.step.set(5);
    await page.tab.apply();
    expect([page.view().heading, page.values.kinds.settings.preset.peek()]).toEqual(["Preset: Night", { id: "night", unchanged: true }]);
    page.updateElsewhere("night", { dark: true, step: 20 });
    expect(page.view().heading).toBe("Preset: Night");

    page.step.set(10);
    await page.tab.apply();
    expect([page.view().heading, page.values.kinds.settings.preset.peek()]).toEqual(["Preset: Night*", { id: "night", unchanged: false }]);
  });
});

describe("Apply", () => {
  it("saves only the values that changed, says so, closes the panel as the overlay, and does nothing without a change", async () => {
    const page = await setup({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    await page.tab.apply();
    expect(page.sent).toEqual([]);

    page.step.set(10);
    expect([page.view().unsaved, page.saved()]).toEqual([true, [true, 20]]);
    await page.tab.apply();
    expect(page.sent.map(({ path, body }) => [path, body])).toEqual([["/api/profiles/default/values", { kind: "settings", values: { step: 10 } }]]);
    expect([page.view().unsaved, page.saved(), page.notices]).toEqual([false, [true, 10], []]);
    expect(page.messages).toEqual([{ kind: "actions", text: "Settings applied.", key: "settings" }]);
    expect(page.steps).toEqual(["close overlay", "applied"]);
  });

  it("replaces every value after a Load, Default's included, with any change made since, and then saves changes alone again", async () => {
    const page = await setup({ values: { step: 20 } });
    page.tab.showSection("presets");
    page.tab.choosePreset("night");
    page.tab.loadPreset();
    expect([page.held_(), page.saved(), page.steps]).toEqual([[true, 5], [false, 20], ["values put"]]);
    await page.tab.apply();
    page.tab.choosePreset("day");
    page.tab.loadPreset();
    page.step.set(20);
    expect(page.view().heading).toBe("Preset: Day*");
    await page.tab.apply();
    page.step.set(10);
    await page.tab.apply();
    page.tab.choosePreset("");
    page.tab.loadPreset();
    page.dark.set(true);
    page.step.set(20);
    await page.tab.apply();
    expect(page.valuesSent()).toEqual([
      { kind: "settings", values: { dark: true, step: 5 }, replacesAll: true, presetId: "night" },
      { kind: "settings", values: { dark: false, step: 20 }, replacesAll: true, presetId: "day" },
      { kind: "settings", values: { step: 10 } },
      // Night has the first change alone, so the second stars it.
      { kind: "settings", values: { dark: true, step: 20 }, replacesAll: true, presetId: "night" }
    ]);
    expect(page.values.kinds.settings.preset.peek()).toEqual({ id: "night", unchanged: false });

    page.tab.choosePreset("");
    page.tab.loadPreset();
    await page.tab.apply();
    expect(page.valuesSent().at(-1)).toEqual({ kind: "settings", values: {}, replacesAll: true, presetId: null });
    expect(page.values.kinds.settings.preset.peek()).toEqual({ id: null, unchanged: true });
  });

  it("replaces every value after a Load of the preset the profile is on, so it has exactly what the preset holds", async () => {
    const page = await setup({ values: { dark: true, step: 20, retired: 1 }, presetId: "night", unchanged: false });
    page.tab.showSection("presets");
    page.tab.loadPreset();
    expect([page.view().heading, page.view().unsaved]).toEqual(["Preset: Night", true]);
    await page.tab.apply();
    expect(page.valuesSent()).toEqual([{ kind: "settings", values: NIGHT.values, replacesAll: true, presetId: "night" }]);
  });

  it("puts the profile on a preset it adds, with exactly what the preset holds, under the id the server gave it", async () => {
    const page = await setupAlone();
    page.step.set(20);
    await page.add("Late");
    expect([page.view().heading, page.view().unsaved]).toEqual(["Preset: Late", true]);
    await page.tab.apply();
    const id = page.fake.list.at(-1)!.id;
    expect(page.sent.map(({ path, body }) => [path, body])).toEqual([
      ["/api/presets/add", { kind: "settings", name: "Late", values: { ...STORE_SETTINGS, dark: false, step: 20 }, clientId: "client-1" }],
      ["/api/profiles/default/values", { kind: "settings", values: { ...STORE_SETTINGS, dark: false, step: 20 }, replacesAll: true, presetId: id }]
    ]);
    expect([page.view().heading, page.view().chosenPreset, page.values.kinds.settings.preset.peek()]).toEqual(["Preset: Late", id, { id, unchanged: true }]);
  });

  it("replaces every value after Update, of the heading's preset or another, and once changes alone match another preset", async () => {
    const page = await setup({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    page.tab.showSection("presets");
    page.tab.updatePreset();
    expect([page.view().heading, page.view().unsaved]).toEqual(["Preset: Night", true]);
    await page.tab.apply();
    expect(page.sent.map(({ path, body }) => [path, body])).toEqual([
      ["/api/presets/night/update", { values: { ...STORE_SETTINGS, dark: true, step: 20 }, clientId: "client-1" }],
      ["/api/profiles/default/values", { kind: "settings", values: { ...STORE_SETTINGS, dark: true, step: 20 }, replacesAll: true, presetId: "night" }]
    ]);

    page.dark.set(false);
    page.step.set(10);
    await page.tab.apply();
    expect(page.valuesSent().at(-1)).toEqual({ kind: "settings", values: { dark: false, step: 10 }, replacesAll: true, presetId: "day" });
  });

  it("sends only the preset changes when the values are the saved ones", async () => {
    const late: FakePreset = { id: "late", kind: "settings", name: "Late", values: { dark: true, step: 20 } };
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true }, [NIGHT, DAY, late]);
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    page.tab.movePreset(1, 0);
    await page.tab.deletePreset("late");
    expect([page.questions, page.view().heading]).toEqual([['Delete preset "Late"?'], "Preset: Night"]);
    await page.tab.apply();
    expect([page.fake.summaries(), page.valuesSent(), page.messages.map(({ text }) => text)]).toEqual([
      ["delete late", "rename day Noon", "reorder day,night"],
      [],
      ["Settings applied."]
    ]);
  });

  it("counts a change still being typed in a field as unsaved, and takes it before it saves", async () => {
    const page = await setup();
    const typed = signal(false);
    const commit = () => {
      page.step.set(20);
      typed.value = false;
    };
    page.tab.fields.add("step", { problem: signal(null), heldReason: () => "", typed, commit });
    expect(page.view().unsaved).toBe(false);
    typed.value = true;
    expect(page.view().unsaved).toBe(true);
    await page.tab.apply();
    expect([page.valuesSent(), page.view().unsaved]).toEqual([[{ kind: "settings", values: { step: 20 } }], false]);
  });

  it("with only preset changes, leaves no star on a preset used unchanged that another device updated", async () => {
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    page.updateElsewhere("night", { dark: true, step: 20 });
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    await page.tab.apply();
    expect([page.fake.summaries(), page.valuesSent(), page.view().heading]).toEqual([["rename day Noon"], [], "Preset: Night"]);
  });

  it("keeps what another page or device changes in its presets apart from its own changes", async () => {
    const page = await setup();
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    page.updateElsewhere("day", { dark: false, step: 20 });
    expect(page.view().presets.map(({ name, values }) => [name, values])).toEqual([
      ["Night", NIGHT.values],
      ["Noon", { dark: false, step: 20 }]
    ]);
    expect(page.view().savedPresets.map(({ name }) => name)).toEqual(["Night", "Day"]);
  });
});

describe("an Apply that fails", () => {
  it("stops at a refused preset write, saying why, keeping what was saved, and saving no values", async () => {
    const page = await setupAlone({ values: { step: 20 } });
    page.tab.editPreset("night");
    page.tab.typePresetName("Late");
    page.tab.savePresetEdit();
    page.dark.set(true);
    await page.add("Mine");
    page.refused.add("/add");
    await page.tab.apply();
    await page.settle();
    expect([page.notices, page.sent.map(({ path }) => path)]).toEqual([
      [`Saving presets failed: ${NOT_SAVED}`],
      ["/api/presets/night/rename", "/api/presets/add"]
    ]);
    expect([page.view().unsaved, page.view().savedPresets.map(({ name }) => name), page.view().presets.map(({ name }) => name)]).toEqual([
      true,
      ["Late", "Day"],
      ["Late", "Day", "Mine"]
    ]);
    expect([page.held_(), page.saved(), page.messages, page.steps.filter((step) => step !== "load presets")]).toEqual([[true, 20], [false, 20], [], []]);

    page.refused.clear();
    await page.tab.apply();
    expect(page.sent.slice(2).map(({ path }) => path)).toEqual(["/api/presets/add", "/api/profiles/default/values"]);
    expect([page.view().unsaved, page.valuesSent()[0]!.replacesAll]).toEqual([false, true]);
  });

  it("keeps saved preset changes when the values fail, and the next Apply saves the values alone, even ones that equal the saved", async () => {
    const page = await setupAlone({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    await page.add("Late");
    page.refused.add("/values");
    await page.tab.apply();
    expect([page.notices, page.view().heading, page.view().unsaved, page.values.kinds.settings.preset.peek().id]).toEqual([
      [`Saving the settings failed: ${NOT_SAVED}`],
      "Preset: Late",
      true,
      "night"
    ]);
    expect([page.tab.applying.peek(), page.steps.includes("close overlay")]).toEqual([false, false]);

    page.refused.clear();
    await page.tab.apply();
    const id = page.fake.list.at(-1)!.id;
    expect([page.sent.map(({ path }) => path), page.valuesSent()[1], page.view().unsaved]).toEqual([
      ["/api/presets/add", "/api/profiles/default/values", "/api/profiles/default/values"],
      { kind: "settings", values: { ...STORE_SETTINGS, dark: true, step: 20 }, replacesAll: true, presetId: id },
      false
    ]);
  });

  it.each([
    ["a preset write", "/rename", "Saving presets failed: The server didn't answer in time."],
    ["Show in", "/visibility", "Saving presets failed: The server didn't answer in time."],
    ["the values", "/values", "Saving the settings failed: The server didn't answer in time."]
  ])("gives up on %s the server doesn't answer in time, and can be pressed again", async (_what, path, notice) => {
    const page = await setup();
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.choosePresetShowIn({ profileIds: [], showsInNewProfiles: true });
    page.tab.savePresetEdit();
    page.dark.set(true);
    vi.useFakeTimers();
    page.held.add(path);
    const applied = page.tab.apply();
    await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS - 1);
    expect([page.tab.applying.peek(), page.notices]).toEqual([true, []]);
    await vi.advanceTimersByTimeAsync(1);
    await applied;
    expect([page.notices, page.tab.applying.peek(), page.sent.at(-1)!.signal!.aborted, page.view().unsaved, page.saved()]).toEqual([[notice], false, true, true, [false, 5]]);

    page.held.clear();
    vi.useRealTimers();
    await page.tab.apply();
    expect([page.view().unsaved, page.saved()]).toEqual([false, [true, 5]]);
  });

  it("takes the server's list after a preset write it made but didn't answer, without waiting for it", async () => {
    const page = await setup();
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    vi.useFakeTimers();
    page.held.add("/rename");
    const applied = page.tab.apply();
    await vi.advanceTimersByTimeAsync(0);
    page.fake.list = page.fake.list.map((preset) => (preset.id === "day" ? { ...preset, name: "Noon" } : preset));
    await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS);
    await applied;
    expect([page.steps, page.view().presetsChanged, page.view().unsaved]).toEqual([["load presets"], false, false]);
  });
});

describe("while Apply is running", () => {
  it("says so until it ends, however it ends, and does nothing for a second one or a row's", async () => {
    const page = await setup();
    page.dark.set(true);
    page.held.add("/values");
    for (const refused of [true, false]) {
      page.refused.clear();
      if (refused) {
        page.refused.add("/values");
      }
      const before = page.sent.length;
      void page.tab.apply();
      await page.settle();
      void page.tab.apply();
      await page.settle();
      expect([refused, page.tab.applying.peek(), page.sent.length - before]).toEqual([refused, true, 1]);
      await page.land();
      expect([refused, page.tab.applying.peek(), page.view().unsaved]).toEqual([refused, false, refused]);
    }
  });

  it("can't start while a profile switch is loading, nor can a row's, which says so", async () => {
    const page = await setup();
    page.store.switchingProfile.value = true;
    expect(page.menu("night").Apply!.disabledReason).toBe(SWITCHING_REASON);
    page.pick("night", "Apply");
    page.dark.set(true);
    await page.tab.apply();
    expect([page.sent, page.view().unsaved]).toEqual([[], true]);
    page.store.switchingProfile.value = false;
    await page.tab.apply();
    expect(page.valuesSent()).toHaveLength(1);
  });

  it("keeps a change made meanwhile unsaved, whichever save it comes in", async () => {
    const page = await setup();
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    page.dark.set(true);
    page.held.add("/rename").add("/values");
    const applied = page.tab.apply();
    await page.settle();
    page.step.set(10);
    await page.land();
    page.dark.set(false);
    expect(page.valuesSent()).toEqual([{ kind: "settings", values: { dark: true, step: 5 }, replacesAll: true, presetId: "night" }]);
    await page.land();
    await applied;
    expect([page.saved(), page.held_(), page.view().unsaved]).toEqual([[true, 5], [false, 10], true]);
  });

  it.each(["Apply", "a row's Apply"])("%s disables every item in a preset row's menu but Copy name, saying so, until it ends", async (which) => {
    const page = await setup();
    const reasons = () => Object.values(page.menu("day")).filter((item) => item.label !== "Copy name").map((item) => item.disabledReason ?? null);
    page.held.add("/values");
    if (which === "Apply") {
      page.dark.set(true);
      void page.tab.apply();
    } else {
      page.pick("night", "Apply");
    }
    await page.settle();
    expect(reasons()).toEqual(Array(5).fill(APPLYING_REASON));
    expect(page.menu("day")["Copy name"]!.disabledReason).toBeUndefined();
    await page.land();
    expect(reasons()).not.toContain(APPLYING_REASON);
  });

  it("keeps one of each preset when the list comes with a new one before its answer does", async () => {
    const page = await setupAlone();
    page.step.set(20);
    await page.add("Late");
    page.held.add("/add").add("/values");
    const applied = page.tab.apply();
    await page.settle();
    const added = { id: "late", ...page.sent[0]!.body };
    page.fake.list = [...page.fake.list, added];
    page.store.presets.value = page.fake.list as ApiPreset[];
    page.sent[0]!.answer(new Response(JSON.stringify(added), { status: 200, headers: { "Content-Type": "application/json" } }));
    await page.settle();
    expect([page.view().presets.map(({ id }) => id), page.valuesSent()[0]!.presetId]).toEqual([["night", "day", "late"], "late"]);
    await page.land();
    await applied;
    await page.settle();
    expect([page.view().presets.map(({ id }) => id), page.view().unsaved]).toEqual([["night", "day", "late"], false]);
  });

  it("saves a value saved at once meanwhile as it is then, after it or before it", async () => {
    // Before Apply's turn: Apply waits for it, and saves nothing that puts it back.
    const before = await setup();
    before.dark.set(true);
    before.step.set(10);
    before.held.add("/values");
    before.dark.save(false);
    const second = before.tab.apply();
    await before.settle();
    expect(before.valuesSent()).toEqual([{ kind: "settings", values: { dark: false } }]);
    await before.land();
    await before.land();
    await second;
    expect([before.valuesSent().slice(1), before.saved(), before.view().unsaved]).toEqual([
      [{ kind: "settings", values: { dark: false, step: 10 }, replacesAll: true, presetId: "day" }],
      [false, 10],
      false
    ]);

    // While Apply is on its preset writes, before its values: they go as it is now.
    const during = await setup({ values: { step: 20 } });
    during.tab.editPreset("day");
    during.tab.typePresetName("Noon");
    during.tab.savePresetEdit();
    during.dark.set(true);
    during.held.add("/rename");
    const applied = during.tab.apply();
    await during.settle();
    during.dark.save(false);
    await during.settle();
    await during.land(during.sent.find(({ path }) => path.endsWith("/rename")));
    await applied;
    expect([during.valuesSent(), during.saved(), during.view().unsaved]).toEqual([[{ kind: "settings", values: { dark: false } }], [false, 20], false]);
  });

  it.each([
    ["a preset write", "/rename"],
    ["Show in", "/visibility"],
    ["the values", "/values"]
  ])("stops without a word once the page has other values, as %s lands or fails", async (_what, path) => {
    for (const fails of [false, true]) {
      const page = await setup();
      page.tab.editPreset("day");
      page.tab.typePresetName("Noon");
      page.tab.choosePresetShowIn({ profileIds: [], showsInNewProfiles: true });
      page.tab.savePresetEdit();
      page.dark.set(true);
      page.held.add(path);
      const applied = page.tab.apply();
      await page.settle();
      const before = page.sent.length;
      page.enter(KIDS_PROFILE.id, { values: { step: 20 } });
      if (fails) {
        page.refused.add(path);
      }
      await page.land();
      await applied;
      expect([fails, page.tab.applying.peek(), page.sent.length, page.notices, page.messages, page.steps]).toEqual([fails, false, before, [], [], []]);
      expect([page.held_(), page.saved(), page.view().unsaved, page.view().presets.map(({ name }) => name)]).toEqual([
        [false, 20],
        [false, 20],
        false,
        ["Night", "Day"]
      ]);
    }
  });

  it("sends nothing more once its profile is gone, before the page has another's values", async () => {
    const page = await setup();
    page.enter(KIDS_PROFILE.id);
    page.tab.editPreset("day");
    page.tab.typePresetName("Noon");
    page.tab.savePresetEdit();
    page.dark.set(true);
    page.held.add("/rename");
    const applied = page.tab.apply();
    await page.settle();
    page.store.takeProfiles([MAIN_PROFILE]);
    await page.land();
    await applied;
    expect([page.valuesSent(), page.notices, page.messages]).toEqual([[], [], []]);
  });
});

describe("Discard changes", () => {
  it("puts back the saved values and presets without asking, within the press", async () => {
    const page = await setupAlone({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    page.tab.showSection("presets");
    page.tab.choosePreset("day");
    page.tab.loadPreset();
    await page.add("Copy of Day");
    page.step.set(5);
    await page.add("Mine");
    page.steps.length = 0;
    const revision = page.values.revision.peek();
    page.tab.discardChanges();
    expect([page.held_(), page.view().unsaved, page.view().heading, page.view().chosenPreset]).toEqual([[true, 20], false, "Preset: Night*", "night"]);
    expect([page.view().presets.map(({ name }) => name), page.questions, page.sent, page.steps]).toEqual([["Night", "Day"], [], [], ["values put"]]);
    expect(page.values.revision.peek()).toBeGreaterThan(revision);

    // The Load is gone with it, so a change alone is saved alone.
    page.step.set(5);
    page.dark.set(false);
    page.dark.set(true);
    page.step.set(10);
    await page.tab.apply();
    expect(page.valuesSent()).toEqual([{ kind: "settings", values: { step: 10 } }]);
  });

  it("comes with another profile's values, and a hidden tab keeps its changes", async () => {
    const page = await setup();
    page.dark.set(true);
    page.tab.typeNewPresetName("Mine");
    page.tab.close();
    page.tab.open();
    expect([page.held_(), page.view().unsaved, page.view().newPresetName]).toEqual([[true, 5], true, "Mine"]);
    page.enter(KIDS_PROFILE.id, { values: { dark: false, step: 10 }, presetId: "day", unchanged: true });
    expect([page.held_(), page.view().unsaved, page.view().heading, page.view().newPresetName]).toEqual([[false, 10], false, "Preset: Day", ""]);
  });
});

describe("the presets' actions", () => {
  it("are disabled for values Default, another preset, or a hidden one has, saying so, and Update on Default always is", async () => {
    const page = await setupAlone();
    page.tab.typeNewPresetName("Mine");
    const reasons = () => [page.view().actions.addPreset.reason, page.view().actions.updatePreset.reason];
    expect(reasons()).toEqual(["Change the settings to save them as a preset.", DEFAULT_FIXED_REASON]);
    page.tab.choosePreset("day");
    expect(reasons()).toEqual(Array(2).fill("Change the settings to save them as a preset."));
    page.dark.set(true);
    expect([...reasons(), page.view().ownPreset]).toEqual([...Array(2).fill('Preset "Night" already has these settings.'), "night"]);

    page.store.takeProfiles([MAIN_PROFILE, { ...KIDS_PROFILE, hiddenPresetIds: ["night"] }]);
    page.enter(KIDS_PROFILE.id, { values: { dark: true } });
    page.tab.typeNewPresetName("Mine");
    page.tab.choosePreset("day");
    expect([page.view().heading, page.view().shownPresets.map(({ name }) => name), ...reasons()]).toEqual([
      "Preset: Default*",
      ["Day"],
      ...Array(2).fill("A preset this profile hides already has these settings.")
    ]);
    page.step.set(20);
    expect([...reasons(), page.view().actions.addPreset.disabled]).toEqual([undefined, undefined, false]);
    page.tab.typeNewPresetName("night");
    expect([page.view().newPresetNameProblem?.message, page.view().actions.addPreset.disabled]).toEqual(["Use a name no other preset has. A preset this profile hides has it.", true]);
    page.tab.typeNewPresetName("Default");
    expect(page.view().newPresetNameProblem?.message).toBe("Use a name no other preset has.");
  });

  it("Load does nothing for values the tab has, and Choose Preset starts over as the section comes into view", async () => {
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    page.tab.showSection("presets");
    expect([page.view().chosenPreset, page.view().loadDisabled]).toEqual(["night", true]);
    page.tab.loadPreset();
    expect(page.steps).toEqual([]);
    page.tab.choosePreset("day");
    expect(page.view().loadDisabled).toBe(false);
    page.tab.showSection("values");
    page.tab.showSection("presets");
    expect(page.view().chosenPreset).toBe("night");
  });

  it("are held by the first of the tab's fields with a problem, which they move to, once what is typed in each is taken", async () => {
    const page = await setupAlone();
    const problem = signal<FieldProblem | null>(null);
    const committed: string[] = [];
    const remove = page.tab.fields.add("step", { problem: signal(null), heldReason: () => "", commit: () => void committed.push("step") });
    page.tab.fields.add("width", { problem, heldReason: (ending) => `Correct the width ${ending}.` });
    const moves: string[] = [];
    page.tab.fields.reveal.attach("width", () => moves.push(page.tab.section.peek()));
    page.step.set(20);
    page.tab.showSection("presets");
    page.tab.typeNewPresetName("Mine");
    page.tab.choosePreset("night");
    problem.value = { message: "Use 1." };
    expect(page.view().actions).toEqual({
      apply: { disabled: false, heldBy: "width" },
      addPreset: { disabled: false, heldBy: "width" },
      updatePreset: { disabled: false, heldBy: "width" }
    });
    expect([page.view().updateReasons.night, page.tab.fields.heldReason("width", "to apply")]).toEqual(["Correct the width first.", "Correct the width to apply."]);

    for (const act of [() => page.tab.apply(), () => page.tab.addPreset(), () => page.tab.updatePreset()]) {
      page.tab.showSection("presets");
      page.tab.choosePreset("night");
      await act();
    }
    expect([moves, committed, page.sent, page.view().presetsChanged]).toEqual([["values", "values", "values"], ["step", "step", "step"], [], false]);

    problem.value = null;
    remove();
    await page.tab.apply();
    expect([committed.length, page.saved()]).toEqual([3, [false, 20]]);
  });

  it("Apply says why in a notice while presets would take each other's names", async () => {
    const page = await setup();
    for (const [id, name] of [["night", "Day"], ["day", "Night"]] as const) {
      page.tab.editPreset(id);
      page.tab.typePresetName(id === "night" ? "Between" : name);
      page.tab.savePresetEdit();
    }
    page.tab.editPreset("night");
    page.tab.typePresetName("Day");
    page.tab.savePresetEdit();
    await page.tab.apply();
    expect([page.sent, page.notices]).toEqual([[], ["Presets \"Day\" and \"Night\" would take each other's names. Apply in two steps: give one of them another name, apply, then rename it."]]);
  });
});

describe("a preset row's menu", () => {
  it("has Apply while the profile isn't on the preset without a star, and Load into and Update from while the tab hasn't its values", async () => {
    const page = await setup({ values: { dark: true, step: 5 }, presetId: "night", unchanged: true });
    const labels = (id: string) => new Set(Object.keys(page.menu(id)));
    const every = new Set(["Apply", "Load into settings", "Update from settings", "Edit…", "Copy name", "Delete…"]);
    expect([labels("night"), labels("day")]).toEqual([new Set(["Edit…", "Copy name", "Delete…"]), every]);
    expect(page.menu("day")["Update from settings"]!.disabledReason).toBe('Preset "Night" already has these settings.');
    // Another device's update leaves the profile on it.
    page.updateElsewhere("night", { dark: true, step: 20 });
    expect(labels("night")).toEqual(new Set(["Load into settings", "Update from settings", "Edit…", "Copy name", "Delete…"]));
    page.pick("night", "Copy name");
    expect(page.copied).toEqual(["Night"]);

    page.step.set(10);
    expect(page.menu("day").Apply!.disabledReason).toBe("Apply or discard the Settings tab's changes first");
    page.pick("day", "Apply");
    await page.settle();
    expect(page.sent).toEqual([]);
    expect(page.tab.presetGroups("gone")).toBeNull();
    // The saved values decide, though the tab's are Day's.
    page.dark.set(false);
    expect([page.view().heading, labels("night").has("Apply"), labels("day").has("Apply")]).toEqual(["Preset: Day", false, true]);

    const starred = await setup({ values: { dark: true, step: 20 }, presetId: "night", unchanged: false });
    expect(new Set(Object.keys(starred.menu("night")))).toEqual(every);
  });

  it("Apply saves every one of the preset's values in one save, and then they take effect, with no popup and the panel open", async () => {
    const page = await setup({ values: { step: 20 } });
    page.held.add("/values");
    page.pick("night", "Apply");
    await page.settle();
    expect([page.sent.map(({ path, body }) => [path, body]), page.held_()]).toEqual([
      [["/api/profiles/default/values", { kind: "settings", values: NIGHT.values, replacesAll: true, presetId: "night" }]],
      [false, 20]
    ]);
    expect([page.menu("day").Apply!.disabledReason, page.tab.applying.peek()]).toEqual([APPLYING_REASON, true]);
    page.pick("day", "Apply");
    await page.settle();
    expect(page.sent).toHaveLength(1);
    await page.land();
    expect([page.tab.applying.peek(), page.held_(), page.saved(), page.view().heading, page.view().unsaved]).toEqual([false, [true, 5], [true, 5], "Preset: Night", false]);
    expect([page.messages, page.steps, page.notices, page.values.kinds.settings.preset.peek()]).toEqual([[], ["applied"], [], { id: "night", unchanged: true }]);
  });

  it("Apply that fails says why and changes nothing, and a change made meanwhile stays, unsaved", async () => {
    const page = await setup({ values: { step: 20 } });
    page.refused.add("/values");
    page.pick("night", "Apply");
    await page.settle();
    expect([page.notices, page.held_(), page.saved(), page.view().heading, page.steps]).toEqual([
      [`Saving the settings failed: ${NOT_SAVED}`],
      [false, 20],
      [false, 20],
      "Preset: Default*",
      []
    ]);

    page.refused.clear();
    page.held.add("/values");
    page.pick("night", "Apply");
    await page.settle();
    page.step.set(10);
    await page.land();
    expect([page.held_(), page.saved(), page.view().heading, page.view().unsaved]).toEqual([[true, 10], [true, 5], "Preset: Night*", true]);
  });

  it("Apply changes nothing once the page has other values", async () => {
    const page = await setup();
    page.held.add("/values");
    page.pick("night", "Apply");
    await page.settle();
    page.enter(KIDS_PROFILE.id, { values: { step: 20 } });
    await page.land();
    expect([page.held_(), page.saved(), page.steps]).toEqual([[false, 20], [false, 20], []]);
  });

  it("Load into, Update from, Edit…, and Delete… work as the tab's own controls, until Apply", async () => {
    const page = await setup();
    page.pick("night", "Load into settings");
    expect([page.held_(), page.view().heading]).toEqual([[true, 5], "Preset: Night"]);
    page.step.set(20);
    page.pick("day", "Update from settings");
    expect([page.view().heading, page.messages.map(({ text, logText }) => [text, logText])]).toEqual([
      "Preset: Day",
      [['Updated preset "Day" locally — Apply to save.', "Updated preset locally — Apply to save."]]
    ]);
    page.pick("night", "Edit…");
    expect(page.view().presetEdit).toMatchObject({ id: "night", name: "Night" });
    page.tab.cancelPresetEdit();
    page.pick("night", "Delete…");
    await page.settle();
    expect([page.questions, page.view().presets.map(({ name }) => name), page.sent]).toEqual([['Delete preset "Night"?'], ["Day"], []]);
  });
});

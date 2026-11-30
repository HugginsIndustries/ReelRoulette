// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FakePreset, FakePresets } from "../fakePresetServer";
import {
  buttonIn,
  click,
  closeNotices,
  COMPATIBLE_VERSION,
  contextMenuShown,
  copiedBy,
  dialogWith,
  FakeServer,
  FakeWebAudio,
  findDialog,
  flush,
  json,
  keepPresets,
  keepSetting,
  keptState,
  KIDS_PROFILE,
  MAIN_PROFILE,
  menuItemIn,
  menuLabels,
  mountPage,
  mountWithServices,
  openNotices,
  pageReady,
  pointerDown,
  pointerMove,
  pointerUp,
  popupsShown,
  profileList,
  randomAnswer,
  resetPage,
  rightClick,
  setViewport,
  settle,
  stubRowLayout,
  tapPage,
  type MountedPage
} from "./pageHarness";

const VIDEO = {
  id: "/media/videos/holiday clip.mp4",
  itemId: "item-video",
  displayName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

const KIDS = { ...KIDS_PROFILE, followsAllSources: true, sourceIds: [] };
const TRAVEL = { ...KIDS, id: "travel", name: "Travel" };
const CATALOG = {
  categories: [{ id: "people", name: "People", sortOrder: 0 }],
  tags: [{ name: "Alice", categoryId: "people" }],
  tagCounts: [],
  itemCount: 0
};
const VALUES = `/api/profiles/${MAIN_PROFILE.id}/values`;
const NOT_SAVED = "The server couldn't write to the library.";

/** One of the two tabs, with a checkbox of it that is off by default, and its presets. */
interface Tab {
  name: "Settings" | "Randomization";
  prefix: "settings" | "randomization";
  holds: "settings" | "options";
  /** As its Presets section names what it holds. */
  current: "Settings" | "Options";
  box: string;
  /** The checkbox's name as the profile keeps it. */
  value: string;
  /** Another checkbox that is off by default, and its name as the profile keeps it. */
  other: string;
  otherValue: string;
  applied: string;
  failed: string;
  presets: [FakePreset, FakePreset];
}

const SETTINGS: Tab = {
  name: "Settings",
  prefix: "settings",
  holds: "settings",
  current: "Settings",
  box: "Show file names on tiles",
  value: "appearance.tileNames",
  other: "Show seconds",
  otherValue: "appearance.showSeconds",
  applied: "Settings applied.",
  failed: "Saving the settings failed",
  presets: [
    { id: "night", kind: "settings", name: "Night", values: { "appearance.tileNames": true } },
    { id: "day", kind: "settings", name: "Day", values: { "playback.advanceAfter": 42 } }
  ]
};

const RANDOMIZATION: Tab = {
  name: "Randomization",
  prefix: "randomization",
  holds: "options",
  current: "Options",
  box: "Newly added",
  value: "favorNewlyAdded",
  other: "Higher rated",
  otherValue: "favorHigherRated",
  applied: "Randomization options applied.",
  failed: "Saving the randomization options failed",
  presets: [
    { id: "new", kind: "randomization", name: "Night", values: { favorNewlyAdded: true } },
    { id: "even", kind: "randomization", name: "Day", values: { favorLessPlayed: true } }
  ]
};

const TABS = [SETTINGS, RANDOMIZATION];

function serverWith(setup: (server: FakeServer) => void = () => {}): FakeServer {
  const server = new FakeServer();
  server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, KIDS, TRAVEL])));
  server.on("GET", "/api/sources", () => json([]));
  server.on("POST", "/api/tag-editor/model", () => json(CATALOG));
  server.on("POST", "/api/random", () => randomAnswer(VIDEO));
  setup(server);
  return server;
}

async function mount(server = serverWith(), webAudio?: FakeWebAudio): Promise<MountedPage> {
  const page = mountPage({ server, webAudio });
  await pageReady(server);
  await flush();
  return page;
}

/** A page with the tab's presets, showing the tab. */
async function mountTab(tab: Tab): Promise<{ page: MountedPage; server: FakeServer; presets: FakePresets }> {
  const server = serverWith();
  const presets = keepPresets(tab.presets, server);
  const page = await mount(server);
  await openTab(tab);
  return { page, server, presets };
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

async function openPanelTab(name: string): Promise<void> {
  if (byId("panel").hidden) {
    await click(byId("panel-btn"));
  }
  await click(byId(`panel-tab-${name.toLowerCase()}`));
}

async function openTab(tab: Tab): Promise<void> {
  await openPanelTab(tab.name);
}

function tabPage(tab: Tab): HTMLElement {
  return byId(`${tab.prefix}-tab`);
}

function heading(tab: Tab): string {
  return tabPage(tab).querySelector("h2")!.textContent!;
}

function button(tab: Tab, name: string): HTMLButtonElement {
  return within(tabPage(tab)).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
}

/** Whether Discard changes and Apply can be pressed. */
function pending(tab: Tab): boolean[] {
  return [button(tab, "Discard changes"), button(tab, "Apply")].map((each) => !each.disabled);
}

async function apply(tab: Tab): Promise<void> {
  await click(button(tab, "Apply"));
}

async function discard(tab: Tab): Promise<void> {
  await click(button(tab, "Discard changes"));
}

function box(tab: Tab, name = tab.box): HTMLInputElement {
  return within(tabPage(tab)).getByRole("checkbox", { name: new RegExp(`^${name}`), hidden: true }) as HTMLInputElement;
}

/** Shows the tab's own section, or its Presets. */
async function showSection(tab: Tab, name: string): Promise<void> {
  await click(within(tabPage(tab)).getByRole("tab", { name, hidden: true }));
}

/** Which of the tab's sections show. */
function sectionsShown(tab: Tab): string[] {
  return [
    ...(byId(`${tab.prefix}-body`).hidden ? [] : [tab.name]),
    ...(byId(`${tab.prefix}-presets`).hidden ? [] : ["Presets"])
  ];
}

function choosePreset(tab: Tab): HTMLSelectElement {
  return within(tabPage(tab)).getByRole("combobox", { name: "Choose preset", hidden: true }) as HTMLSelectElement;
}

async function choose(tab: Tab, name: string): Promise<void> {
  const option = Array.from(choosePreset(tab).options).find((each) => each.textContent === name)!;
  fireEvent.change(choosePreset(tab), { target: { value: option.value } });
  await flush();
}

/** Chooses a preset, or Default, and loads it into the tab. */
async function load(tab: Tab, name: string): Promise<void> {
  await choose(tab, name);
  await click(button(tab, name === "Default" ? "Load Default" : "Load preset"));
}

async function typeNewPreset(tab: Tab, name: string): Promise<void> {
  fireEvent.input(within(tabPage(tab)).getByRole("textbox", { name: "New preset name", hidden: true }), { target: { value: name } });
  await flush();
}

/** Adds a preset from what the tab holds, for every profile. */
async function addPreset(tab: Tab, name: string): Promise<void> {
  await typeNewPreset(tab, name);
  await click(button(tab, "Add preset"));
  await click(buttonIn(dialogWith(`Which profiles show the new preset "${name}"?`), "All profiles"));
}

function presetRows(tab: Tab): string[] {
  return Array.from(tabPage(tab).querySelectorAll(".preset-name")).map((name) => name.textContent!);
}

async function openPresetMenu(tab: Tab, name: string): Promise<HTMLElement> {
  const row = Array.from(tabPage(tab).querySelectorAll(".preset-name")).find((each) => each.textContent === name)!;
  rightClick(row);
  await flush();
  return contextMenuShown()!;
}

async function pickInMenu(tab: Tab, name: string, item: string): Promise<void> {
  await click(menuItemIn(await openPresetMenu(tab, name), item));
}

/** The values saves the page sent to the profile's route, as each sends them. */
function valuesSent(server: FakeServer, path = VALUES): any[] {
  return server.requests("POST", path).map((call) => call.body);
}

/** The values saved, which hold every value the kind has, with only those that aren't at their defaults. */
function holding(values: Record<string, unknown>): unknown {
  return expect.objectContaining(values);
}

async function openPicker(): Promise<void> {
  if (byId("profile-picker").hidden) {
    await click(byId("profile-btn"));
  }
}

async function chooseProfile(name: string): Promise<void> {
  await openPicker();
  await click(Array.from(document.querySelectorAll("#profile-picker .profile-choose")).find((row) => row.textContent?.includes(name))!);
}

function profileShown(): string {
  return byId("profile-btn").title;
}

beforeEach(() => {
  resetPage();
  // The device has shown Main before.
  localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: MAIN_PROFILE.id, name: MAIN_PROFILE.name }));
});

describe.each(TABS)("the $name tab", (tab) => {
  it("names its preset, starred while it differs, with Apply and Discard changes only while there are changes, after one put back too", async () => {
    await mountTab(tab);
    const state = () => [heading(tab), ...pending(tab)];
    expect(state()).toEqual(["Preset: Default", false, false]);
    expect(sectionsShown(tab)).toEqual([tab.name]);

    await click(box(tab, tab.other));
    expect(state()).toEqual(["Preset: Default*", true, true]);
    await click(box(tab, tab.other));
    expect(state()).toEqual(["Preset: Default", false, false]);

    // Night has this change alone.
    await click(box(tab));
    expect(state()).toEqual(["Preset: Night", true, true]);
    await discard(tab);
    expect([state(), box(tab).checked, popupsShown(), findDialog("Discard changes?")]).toEqual([["Preset: Default", false, false], false, [], null]);
  });

  it("saves its changes with Apply, saying so, which closes the panel over a phone's screen and leaves it open beside the player", async () => {
    const { server } = await mountTab(tab);
    await click(box(tab));
    expect(valuesSent(server)).toEqual([]);
    await apply(tab);
    expect([popupsShown(), byId("panel").hidden, heading(tab), ...pending(tab)]).toEqual([[tab.applied], false, "Preset: Night", false, false]);

    setViewport({ width: 600, height: 800 });
    await settle();
    await click(box(tab));
    server.on("POST", VALUES, () => json({ error: NOT_SAVED }, 500));
    await apply(tab);
    expect([openNotices(), byId("panel").hidden, box(tab).checked, ...pending(tab)]).toEqual([[`${tab.failed}: ${NOT_SAVED}`], false, false, true, true]);
    await closeNotices();
    server.on("POST", VALUES, () => new Response(null, { status: 200 }));
    await apply(tab);
    expect([openNotices(), byId("panel").hidden, ...pending(tab)]).toEqual([[], true, false, false]);
  });

  it("asks Discard changes? on a profile switch while it holds changes, Cancel keeping them, and Discard shows the new profile's values", async () => {
    await mountTab(tab);
    await click(box(tab));
    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect([profileShown(), box(tab).checked, ...pending(tab)]).toEqual(["Profile: Main", true, true, true]);

    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    await settle();
    expect([profileShown(), box(tab).checked, ...pending(tab), keptState().settings.values, keptState().randomization.values]).toEqual(["Profile: Kids", false, false, false, {}, {}]);
  });

  it("asks Discard changes? before the update notice's reload while it holds changes", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = serverWith();
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await openTab(tab);
    await click(box(tab));
    store.differentBuild.value = true;
    await flush();
    await click(byId("player-indicator"));
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect([reloadPage.mock.calls.length, box(tab).checked]).toEqual([0, true]);
    await click(byId("player-indicator"));
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("loads a preset, or Default, into the tab, which Apply saves whole, so the profile is on it", async () => {
    const { server } = await mountTab(tab);
    const [night] = tab.presets;
    keptState()[tab.prefix].values = { retired: 1 };
    await showSection(tab, "Presets");
    expect(sectionsShown(tab)).toEqual(["Presets"]);
    expect([choosePreset(tab).value, button(tab, "Load Default").disabled]).toEqual(["", true]);
    expect(Array.from(choosePreset(tab).options, (option) => option.textContent)).toEqual(["Default", "Night", "Day"]);

    await load(tab, "Night");
    expect([heading(tab), box(tab).checked, button(tab, "Load preset").disabled, valuesSent(server)]).toEqual(["Preset: Night", true, true, []]);
    await apply(tab);
    expect(valuesSent(server)).toEqual([{ kind: tab.prefix, values: night.values, replacesAll: true, presetId: night.id }]);
    expect([keptState()[tab.prefix].values, heading(tab), ...pending(tab)]).toEqual([night.values, "Preset: Night", false, false]);

    await load(tab, "Default");
    expect([heading(tab), box(tab).checked, ...pending(tab)]).toEqual(["Preset: Default", false, true, true]);
    await apply(tab);
    expect(valuesSent(server).at(-1)).toEqual({ kind: tab.prefix, values: {}, replacesAll: true, presetId: null });
  });

  it("updates a preset from what the tab holds, but not Default, and Add asks which profiles show the new one, each until Apply", async () => {
    const { server, presets } = await mountTab(tab);
    const [, day] = tab.presets;
    await showSection(tab, "Presets");
    expect(within(tabPage(tab)).getByRole("heading", { name: `Create New Preset From Current ${tab.current}`, hidden: true })).toBeTruthy();
    const update = () => within(tabPage(tab)).getByRole("button", { name: /^Update (preset|Default)$/, hidden: true }) as HTMLButtonElement;
    expect([update().disabled, update().title]).toEqual([true, "Default can't be changed."]);
    await choose(tab, "Night");
    expect([update().disabled, update().title]).toEqual([true, `Change the ${tab.holds} to save them as a preset.`]);
    await typeNewPreset(tab, "Mine");
    expect([button(tab, "Add preset").disabled, button(tab, "Add preset").title]).toEqual([true, `Change the ${tab.holds} to save them as a preset.`]);

    await click(box(tab));
    expect([update().disabled, update().title, button(tab, "Add preset").title]).toEqual([true, ...Array(2).fill(`Preset "Night" already has these ${tab.holds}.`)]);
    await click(box(tab, tab.other));
    const both = { [tab.value]: true, [tab.otherValue]: true };
    await choose(tab, "Day");
    await click(update());
    expect([heading(tab), presets.summaries()]).toEqual(["Preset: Day", []]);

    await click(box(tab));
    await click(button(tab, "Add preset"));
    await click(buttonIn(dialogWith('Which profiles show the new preset "Mine"?'), "Only this profile"));
    expect([heading(tab), presetRows(tab), presets.summaries(), valuesSent(server)]).toEqual(["Preset: Mine", ["Night", "Day", "Mine"], [], []]);

    await apply(tab);
    expect(presets.summaries()).toEqual([`update ${day.id}`, `add Mine only ${MAIN_PROFILE.id}`]);
    expect([presets.writes[0]!.body.values, presets.writes[1]!.body]).toEqual([holding(both), expect.objectContaining({ kind: tab.prefix, values: holding({ [tab.value]: false }) })]);
    expect(valuesSent(server)).toEqual([{ kind: tab.prefix, values: presets.writes[1]!.body.values, replacesAll: true, presetId: "preset-3" }]);
    expect([heading(tab), choosePreset(tab).selectedOptions[0]!.textContent, ...pending(tab)]).toEqual(["Preset: Mine", "Mine", false, false]);
  });

  it("reorders, renames, hides in profiles, and deletes presets, each until Apply, which Discard changes drops", async () => {
    const { server, presets } = await mountTab(tab);
    const [night, day] = tab.presets;
    stubRowLayout(`#${tab.prefix}-tab .preset-row`, () => 40);
    await showSection(tab, "Presets");
    const changeAll = async () => {
      pointerDown(button(tab, "Reorder Day"), 60);
      await pointerMove(50);
      await pointerMove(10);
      await pointerUp();
      await pickInMenu(tab, "Night", "Edit…");
      const edit = dialogWith("Edit Preset");
      fireEvent.input(within(edit).getByLabelText("Preset Name"), { target: { value: "Late" } });
      await click(within(edit).getByRole("checkbox", { name: /Kids$/ }));
      await click(buttonIn(edit, "Save"));
    };
    await changeAll();
    expect([presetRows(tab), ...pending(tab)]).toEqual([["Day", "Late"], true, true]);
    await discard(tab);
    expect([presetRows(tab), ...pending(tab), presets.summaries()]).toEqual([["Night", "Day"], false, false, []]);

    await changeAll();
    await apply(tab);
    expect(presets.summaries()).toEqual([`rename ${night.id} Late`, `reorder ${day.id},${night.id}`, `visibility ${night.id} travel later`]);
    await pickInMenu(tab, "Late", "Delete…");
    await click(buttonIn(dialogWith('Delete preset "Late"?'), "Delete"));
    expect([presetRows(tab), presets.summaries()]).toEqual([["Day"], expect.not.arrayContaining([`delete ${night.id}`])]);
    await apply(tab);
    expect([presets.summaries().at(-1), valuesSent(server), ...pending(tab)]).toEqual([`delete ${night.id}`, [], false, false]);
  });

  it("applies a preset from its row's menu at once, leaving the panel open without a popup, and not while the tab holds changes", async () => {
    setViewport({ width: 600, height: 800 });
    const { server } = await mountTab(tab);
    const [night] = tab.presets;
    const every = new Set(["Apply", `Load into ${tab.holds}`, `Update from ${tab.holds}`, "Edit…", "Copy name", "Delete…"]);
    await showSection(tab, "Presets");
    expect(menuLabels(await openPresetMenu(tab, "Night"))).toEqual(every);
    server.on("POST", VALUES, () => json({ error: NOT_SAVED }, 500));
    await pickInMenu(tab, "Night", "Apply");
    expect([openNotices(), heading(tab), box(tab).checked, ...pending(tab)]).toEqual([[`${tab.failed}: ${NOT_SAVED}`], "Preset: Default", false, false, false]);
    await closeNotices();

    server.on("POST", VALUES, () => new Response(null, { status: 200 }));
    await pickInMenu(tab, "Night", "Apply");
    expect(valuesSent(server).at(-1)).toEqual({ kind: tab.prefix, values: night.values, replacesAll: true, presetId: night.id });
    expect([heading(tab), box(tab).checked, ...pending(tab), byId("panel").hidden, popupsShown()]).toEqual(["Preset: Night", true, false, false, false, []]);
    expect(menuLabels(await openPresetMenu(tab, "Night"))).toEqual(new Set(["Edit…", "Copy name", "Delete…"]));
    expect(await copiedBy("Copy name")).toEqual(["Night"]);

    await pickInMenu(tab, "Day", `Load into ${tab.holds}`);
    expect([heading(tab), box(tab).checked]).toEqual(["Preset: Day", false]);
    const item = menuItemIn(await openPresetMenu(tab, "Day"), "Apply");
    expect([item.disabled, item.title]).toEqual([true, `Apply or discard the ${tab.name} tab's changes first`]);
  });

  it("puts a profile on the preset it adds on Default, so the profile takes another profile's update of it", async () => {
    const server = serverWith();
    const presets = keepPresets([], server);
    await mount(server);
    await openTab(tab);
    await click(box(tab));
    await showSection(tab, "Presets");
    await addPreset(tab, "Night");
    await apply(tab);
    expect([presets.summaries(), keptState()[tab.prefix].presetId, heading(tab)]).toEqual([["add Night"], "preset-1", "Preset: Night"]);

    await chooseProfile("Kids");
    await settle();
    await load(tab, "Night");
    await click(box(tab, tab.other));
    await click(button(tab, "Update preset"));
    await apply(tab);
    expect([presets.summaries().at(-1), heading(tab), profileShown()]).toEqual(["update preset-1", "Preset: Night", "Profile: Kids"]);

    const shown = () => [profileShown(), heading(tab), box(tab).checked, box(tab, tab.other).checked, ...pending(tab)];
    await chooseProfile("Main");
    await settle();
    expect(shown()).toEqual(["Profile: Main", "Preset: Night", true, true, false, false]);
  });
});

describe("Settings applied.", () => {
  it("leaves the server's default-settings warning up", async () => {
    const server = serverWith((fake) => fake.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, settingsMessage: "The server couldn't read core-settings.json." })));
    await mount(server);
    const warning = expect.stringContaining("Running with default settings");
    expect(popupsShown()).toEqual([warning]);
    await openTab(SETTINGS);
    await click(box(SETTINGS));
    await apply(SETTINGS);
    expect(new Set(popupsShown())).toEqual(new Set([warning, "Settings applied."]));
  });
});

describe("a changed setting", () => {
  it("previews at once, as a loaded preset does, and Discard changes or a reload puts the saved one back, while the next load's theme stays the saved one", async () => {
    keepSetting("appearance.theme", "light");
    const server = serverWith();
    keepPresets([{ id: "dark", kind: "settings", name: "Dark", values: { "appearance.theme": "dark", "appearance.tileNames": true } }], server);
    const first = await mount(server);
    await openTab(SETTINGS);
    const shown = () => ({
      light: document.documentElement.classList.contains("theme-light"),
      tileNames: byId("library-overlay").classList.contains("show-tile-names"),
      startup: localStorage.getItem("rr_device.startup.theme")
    });
    const saved = { light: true, tileNames: false, startup: JSON.stringify("light") };
    const previewed = { light: false, tileNames: true, startup: JSON.stringify("light") };
    expect(shown()).toEqual(saved);
    await click(within(tabPage(SETTINGS)).getByRole("radio", { name: "Dark", hidden: true }));
    await click(box(SETTINGS));
    expect(shown()).toEqual(previewed);
    await discard(SETTINGS);
    expect(shown()).toEqual(saved);

    await showSection(SETTINGS, "Presets");
    await load(SETTINGS, "Dark");
    expect(shown()).toEqual(previewed);
    first.unmount();
    await mount();
    expect([shown(), valuesSent(server)]).toEqual([saved, []]);

    await openTab(SETTINGS);
    await click(within(tabPage(SETTINGS)).getByRole("radio", { name: "Dark", hidden: true }));
    await apply(SETTINGS);
    expect(shown()).toEqual({ light: false, tileNames: false, startup: JSON.stringify("dark") });
  });

  it("previews Don't record plays, so no play is counted while it's on", async () => {
    const server = serverWith();
    await mount(server);
    await openTab(SETTINGS);
    const counted = () => server.requests("POST", "/api/record-playback").length;
    await click(box(SETTINGS, "Don't record plays"));
    await click(screen.getByRole("button", { name: "Random" }));
    await settle();
    expect([server.requests("POST", "/api/random").length, counted()]).toEqual([1, 0]);
    await discard(SETTINGS);
    await click(screen.getByRole("button", { name: "Random" }));
    await waitFor(() => expect(counted()).toBe(1));
  });
});

describe("a field with a problem", () => {
  it("in Randomization, By category with no category, holds the tab's actions, which show it from Presets", async () => {
    const { server, presets } = await mountTab(RANDOMIZATION);
    const byCategory = () => within(tabPage(RANDOMIZATION)).getByRole("radio", { name: /^By category/, hidden: true }) as HTMLInputElement;
    await click(box(RANDOMIZATION, "Spread by tags"));
    await click(byCategory());
    await waitFor(() => expect(within(tabPage(RANDOMIZATION)).getByRole("checkbox", { name: "People", hidden: true })).toBeTruthy());
    // It shows as it takes focus, within the press, so the browser brings it into view.
    const shownAtFocus: string[][] = [];
    byCategory().addEventListener("focus", () => shownAtFocus.push(sectionsShown(RANDOMIZATION)));
    for (const [name, title] of [
      ["Apply", "Choose at least one category to apply."],
      ["Add preset", "Choose at least one category first."],
      ["Update preset", "Choose at least one category first."]
    ] as const) {
      await showSection(RANDOMIZATION, "Presets");
      await choose(RANDOMIZATION, "Night");
      await typeNewPreset(RANDOMIZATION, "Mine");
      (document.activeElement as HTMLElement | null)?.blur();
      const action = button(RANDOMIZATION, name);
      expect([name, action.disabled, action.title]).toEqual([name, false, title]);
      fireEvent.click(action);
      expect([name, document.activeElement === byCategory(), shownAtFocus.splice(0)]).toEqual([name, true, [["Randomization"]]]);
      await flush();
      expect([name, sectionsShown(RANDOMIZATION), findDialog("Which profiles show the new preset \"Mine\"?")]).toEqual([name, ["Randomization"], null]);
    }
    expect([presets.summaries(), valuesSent(server)]).toEqual([[], []]);

    await click(within(tabPage(RANDOMIZATION)).getByRole("checkbox", { name: "People", hidden: true }));
    await apply(RANDOMIZATION);
    expect(valuesSent(server)).toEqual([{ kind: "randomization", values: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people"] } }]);
  });

  it("in Settings, a number that isn't valid, holds Apply while it's typed, opening the settings around it", async () => {
    const { server } = await mountTab(SETTINGS);
    await click(box(SETTINGS));
    const boost = byId<HTMLInputElement>("settings-loudness-boost");
    const around = boost.closest("details")!;
    around.open = true;
    boost.focus();
    fireEvent.input(boost, { target: { value: "99" } });
    around.open = false;
    await flush();
    expect(button(SETTINGS, "Apply").title).toBe("Correct the boost limit to apply.");
    await apply(SETTINGS);
    expect([valuesSent(server), around.open, document.activeElement]).toEqual([[], true, boost]);
  });
});

describe("the Settings tab's own section", () => {
  it.each([
    ["H", "settings-shortcuts"],
    ["the bell's Notification settings", "settings-popups-more"]
  ])("shows in place of its Presets when %s opens what is in it", async (asked, opened) => {
    await mountTab(SETTINGS);
    await showSection(SETTINGS, "Presets");
    await openPanelTab("Library");
    if (asked === "H") {
      fireEvent.keyDown(document.body, { key: "h" });
      await flush();
    } else {
      await click(byId("notify-btn"));
      await click(within(byId("notify-list")).getByRole("button", { name: "Notification settings" }));
    }
    expect([byId("panel-page-settings").hidden, sectionsShown(SETTINGS), byId<HTMLDetailsElement>(opened).open]).toEqual([false, ["Settings"], true]);
  });
});

describe("while Apply is running", () => {
  /** A tab with a change that its Apply is saving, until `release`. */
  async function applying(profileId = MAIN_PROFILE.id) {
    const server = serverWith();
    const mounted = await mount(server);
    if (profileId !== MAIN_PROFILE.id) {
      await chooseProfile("Kids");
    }
    await openTab(SETTINGS);
    await click(box(SETTINGS));
    const letGo = server.hold("POST", `/api/profiles/${profileId}/values`);
    await apply(SETTINGS);
    return {
      server,
      page: mounted,
      async release() {
        letGo();
        await flush();
        await flush();
      }
    };
  }

  it("edits still work and stay unsaved", async () => {
    const { server, release } = await applying();
    await click(box(SETTINGS, "Show seconds"));
    await release();
    expect([valuesSent(server), popupsShown(), ...pending(SETTINGS)]).toEqual([[{ kind: "settings", values: { "appearance.tileNames": true } }], ["Settings applied."], true, true]);
    await apply(SETTINGS);
    expect(valuesSent(server).at(-1)).toEqual({ kind: "settings", values: { "appearance.showSeconds": true } });
  });

  it("the update notice's reload asks about its changes at once, and doesn't wait for it", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = serverWith();
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await openTab(SETTINGS);
    await click(box(SETTINGS));
    server.hold("POST", VALUES);
    await apply(SETTINGS);
    store.differentBuild.value = true;
    await flush();
    await click(byId("player-indicator"));
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("the profile's deletion on another device moves the page on, and its answer then changes nothing and says nothing", async () => {
    const { server, page, release } = await applying(KIDS.id);
    server.on("POST", "/api/profiles/kids/values", () => json({ error: "No profile has that id." }, 404));
    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, TRAVEL]), clientId: "another-client" });
    await flush();
    expect([profileShown(), findDialog("Discard changes?")]).toEqual(["Profile: Main", null]);
    await release();
    expect([openNotices(), box(SETTINGS).checked, ...pending(SETTINGS), keptState().settings.values]).toEqual([[], false, false, false, {}]);
  });
});

describe("Apply and a profile switch, which block each other", () => {
  /** Each of the three tabs, with a change to make in it and the request its Apply then waits for. */
  const ALL_TABS = [
    { name: "Filter", change: () => byId("filter-fav"), waitsFor: ["GET", "/api/presets"] },
    { name: "Settings", change: () => box(SETTINGS), waitsFor: ["POST", VALUES] },
    { name: "Randomization", change: () => box(RANDOMIZATION), waitsFor: ["POST", VALUES] }
  ] as const;
  type AnyTab = (typeof ALL_TABS)[number]["name"];

  /** The tab's Apply and Discard changes, each as whether it is disabled and its tooltip. */
  function footer(name: AnyTab): unknown[] {
    return ["apply", "discard"].map((action) => byId<HTMLButtonElement>(`${name.toLowerCase()}-${action}-btn`)).map((each) => [each.disabled, each.title]);
  }

  async function profileChoices(): Promise<unknown[]> {
    await openPicker();
    return Array.from(document.querySelectorAll<HTMLButtonElement>("#profile-picker .profile-choose"), (each) => [each.disabled, each.title]);
  }

  it.each(ALL_TABS)("$name's Apply disables itself, Discard changes, and the picker's profiles, saying so, until it ends", async ({ name, change, waitsFor }) => {
    const server = serverWith();
    await mount(server);
    await openPanelTab(name);
    await click(change());
    expect(footer(name)).toEqual([[false, "Apply"], [false, "Discard changes"]]);
    const release = server.hold(waitsFor[0], waitsFor[1]);
    await click(byId(`${name.toLowerCase()}-apply-btn`));
    expect(footer(name)).toEqual(Array(2).fill([true, "Saving changes…"]));
    expect(await profileChoices()).toEqual(Array(3).fill([true, "Saving changes…"]));
    await chooseProfile("Kids");
    expect(server.requests("GET", "/api/profiles/kids/state")).toEqual([]);

    release();
    await settle();
    expect(footer(name)).toEqual([[true, "Apply"], [true, "Discard changes"]]);
    expect(await profileChoices()).toEqual(Array(3).fill([false, ""]));
    await chooseProfile("Kids");
    await settle();
    expect(profileShown()).toBe("Profile: Kids");
  });

  it.each(ALL_TABS)("$name's Apply also disables Load, Update, Add, the drag handles, and the preset rows' menus, saying so, until it ends", async ({ name, change, waitsFor }) => {
    const server = serverWith();
    const filterPreset: FakePreset = { id: "unrated", kind: "filter", name: "Night", filterState: { onlyUnrated: true } };
    keepPresets([filterPreset, SETTINGS.presets[0], RANDOMIZATION.presets[0]], server);
    await mount(server);
    await openPanelTab(name);
    const root = () => byId(name === "Filter" ? "filter-dialog" : `${name.toLowerCase()}-tab`);
    const choose = () => within(root()).getByRole("combobox", { name: "Choose preset" }) as HTMLSelectElement;
    const newName = () => within(root()).getByRole("textbox", { name: "New preset name" }) as HTMLInputElement;
    const row = () => Array.from(root().querySelectorAll(".preset-name")).find((each) => each.textContent === "Night")!.closest(".preset-row")!;
    /** Load, Update, Add, and the drag handle, each as its tooltip while it's disabled, or null. */
    const blocked = () =>
      [...["load-preset", "update-preset", "add-preset"].map((id) => byId<HTMLButtonElement>(`${name.toLowerCase()}-${id}-btn`)), row().querySelector("button")!].map(
        (each) => (each.disabled ? each.title : null)
      );
    // Not what the preset holds, so each of them can be used.
    await click(name === "Filter" ? change() : box(name === "Settings" ? SETTINGS : RANDOMIZATION, name === "Settings" ? "Show seconds" : "Higher rated"));
    await click(within(root()).getByRole("tab", { name: "Presets" }));
    fireEvent.change(choose(), { target: { value: choose().options[1]!.value } });
    fireEvent.input(newName(), { target: { value: "Mine" } });
    await flush();
    expect(blocked()).toEqual([null, null, null, null]);

    const release = server.hold(waitsFor[0], waitsFor[1]);
    await click(byId(`${name.toLowerCase()}-apply-btn`));
    expect(blocked()).toEqual(Array(4).fill("Saving changes…"));
    rightClick(row().querySelector(".preset-name")!);
    await flush();
    const copy = menuItemIn(contextMenuShown()!, "Copy name");
    expect(copy.disabled).toBe(false);
    const items = Array.from(contextMenuShown()!.querySelectorAll("button")).filter((item) => item !== copy);
    expect(items.length).toBeGreaterThan(2);
    expect(items.map((item) => [item.disabled, item.title])).toEqual(Array(items.length).fill([true, "Saving changes…"]));
    // Choosing a preset and typing a name change nothing that is being saved.
    expect([choose().disabled, newName().disabled]).toEqual([false, false]);

    release();
    await settle();
    expect(blocked().includes("Saving changes…")).toBe(false);
  });

  it("Filter's Apply also disables Clear all filters, saying so, until it ends", async () => {
    const server = serverWith();
    await mount(server);
    await openPanelTab("Filter");
    await click(byId("filter-fav"));
    const clearAll = () => [byId<HTMLButtonElement>("filter-clear-all-btn").disabled, byId("filter-clear-all-btn").title];
    expect(clearAll()).toEqual([false, "Clear all filters"]);
    const release = server.hold("GET", "/api/presets");
    await click(byId("filter-apply-btn"));
    expect(clearAll()).toEqual([true, "Saving changes…"]);
    release();
    await settle();
    expect(clearAll()).toEqual([false, "Clear all filters"]);
  });

  it("an Apply that fails lets the picker be used again", async () => {
    const server = serverWith((fake) => fake.on("POST", VALUES, () => json({ error: NOT_SAVED }, 500)));
    await mount(server);
    await openTab(SETTINGS);
    await click(box(SETTINGS));
    await apply(SETTINGS);
    expect(await profileChoices()).toEqual(Array(3).fill([false, ""]));
  });

  it.each(ALL_TABS)("$name's Apply is disabled, saying so, while a switch is loading, until it's dropped or done", async ({ name, change }) => {
    const server = serverWith();
    await mount(server);
    await openPanelTab(name);
    const release = server.hold("GET", "/api/profiles/kids/state");
    await chooseProfile("Kids");
    await click(change());
    expect(footer(name)).toEqual([[true, "Switching profile…"], [false, "Discard changes"]]);
    await chooseProfile("Main");
    expect(footer(name)).toEqual([[false, "Apply"], [false, "Discard changes"]]);
    await click(byId(`${name.toLowerCase()}-discard-btn`));

    await chooseProfile("Kids");
    release();
    await settle();
    expect([profileShown(), footer(name)]).toEqual(["Profile: Kids", [[true, "Apply"], [true, "Discard changes"]]]);
  });

  it("a switch that fails lets Apply be used again", async () => {
    const server = serverWith((fake) => fake.on("GET", "/api/profiles/kids/state", () => json({ error: "The library isn't open." }, 503)));
    await mount(server);
    await openTab(SETTINGS);
    await chooseProfile("Kids");
    await settle();
    expect(openNotices()).toEqual(["Switching profile failed: The library isn't open."]);
    await closeNotices();
    await click(box(SETTINGS));
    expect(footer("Settings")).toEqual([[false, "Apply"], [false, "Discard changes"]]);
  });
});

describe("Enhanced audio turned back on", () => {
  /** A page whose stage has played the video, with Enhanced audio then off. */
  async function turnedOff(saved: boolean): Promise<MountedPage> {
    const server = serverWith();
    keepPresets([{ id: "quiet", kind: "settings", name: "Quiet", values: { "audio.volumeStep": 1 } }], server);
    if (saved) {
      keepSetting("audio.enhanced", false);
    }
    const mounted = await mount(server);
    await tapPage();
    await openTab(SETTINGS);
    if (!saved) {
      await click(box(SETTINGS, "Enhanced audio"));
    }
    expect([mounted.webAudio.contexts.map(({ state }) => state), box(SETTINGS, "Enhanced audio").checked]).toEqual([saved ? [] : ["closed"], false]);
    return mounted;
  }

  it("by Discard changes starts its stage in the same press", async () => {
    const { webAudio } = await turnedOff(false);
    fireEvent.click(button(SETTINGS, "Discard changes"));
    expect([webAudio.contexts.length, webAudio.contexts[1]?.routed]).toEqual([2, [byId("video")]]);
    await flush();
    expect([webAudio.contexts[1]!.state, box(SETTINGS, "Enhanced audio").checked]).toEqual(["running", true]);
  });

  it.each([
    ["Load", () => button(SETTINGS, "Load preset")],
    ["Load into settings", () => menuItemIn(contextMenuShown()!, "Load into settings")]
  ])("by %s starts its stage in the same press", async (name, pressed) => {
    const { webAudio } = await turnedOff(true);
    await showSection(SETTINGS, "Presets");
    if (name === "Load") {
      await choose(SETTINGS, "Quiet");
    } else {
      await openPresetMenu(SETTINGS, "Quiet");
    }
    fireEvent.click(pressed());
    expect([webAudio.contexts.length, webAudio.contexts[0]?.routed]).toEqual([1, [byId("video")]]);
    await flush();
    expect([webAudio.contexts[0]!.state, box(SETTINGS, "Enhanced audio").checked, heading(SETTINGS)]).toEqual(["running", true, "Preset: Quiet"]);
  });
});

describe("Turn off Enhanced audio", () => {
  /** A page whose stage can't start, with a change and a loaded preset waiting, and the notice that says so. */
  async function cannotStart() {
    const webAudio = new FakeWebAudio();
    webAudio.unavailable = true;
    const server = serverWith();
    keepPresets(SETTINGS.presets, server);
    const mounted = await mount(server, webAudio);
    await openTab(SETTINGS);
    await showSection(SETTINGS, "Presets");
    await load(SETTINGS, "Day");
    await click(box(SETTINGS, "Show seconds"));
    // The stage is tried on a press.
    await tapPage();
    const turnOff = () => click(screen.getByRole("button", { name: "Turn off Enhanced audio" }));
    return { page: mounted, server, webAudio, turnOff };
  }

  it("saves only that at once, leaving the tab's changes and its loaded preset to Apply", async () => {
    const { server, turnOff } = await cannotStart();
    await turnOff();
    expect(valuesSent(server)).toEqual([{ kind: "settings", values: { "audio.enhanced": false } }]);
    expect([keptState().settings, box(SETTINGS, "Enhanced audio").checked, heading(SETTINGS), ...pending(SETTINGS), popupsShown()]).toEqual([
      expect.objectContaining({ values: { "audio.enhanced": false }, presetId: null }),
      false,
      "Preset: Day*",
      true,
      true,
      []
    ]);

    await apply(SETTINGS);
    expect(valuesSent(server).at(-1)).toEqual({
      kind: "settings",
      values: { "playback.advanceAfter": 42, "appearance.showSeconds": true, "audio.enhanced": false },
      replacesAll: true,
      presetId: "day"
    });
  });

  it("stays as an unsaved change when it can't be saved, whose notice says why, and Discard changes turns it back on and tries the stage again", async () => {
    const { server, webAudio, turnOff } = await cannotStart();
    await discard(SETTINGS);
    server.on("POST", VALUES, () => json({ error: NOT_SAVED }, 500));
    await turnOff();
    expect([openNotices(), valuesSent(server).length, box(SETTINGS, "Enhanced audio").checked, ...pending(SETTINGS)]).toEqual([
      [`Saving the settings failed: ${NOT_SAVED}`],
      1,
      false,
      true,
      true
    ]);
    await closeNotices();

    webAudio.unavailable = false;
    fireEvent.click(button(SETTINGS, "Discard changes"));
    expect(webAudio.contexts).toHaveLength(1);
    await flush();
    expect([valuesSent(server).length, box(SETTINGS, "Enhanced audio").checked, ...pending(SETTINGS)]).toEqual([1, true, false, false]);
  });
});

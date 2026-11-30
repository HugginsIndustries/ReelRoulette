// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it } from "vitest";
import { createDefaultFilterState, serializeFilterStateForApi } from "../../filter/filterStateModel";
import type { KeptFilter } from "../../state/appStore";
import {
  buttonIn,
  click,
  closeNotices,
  COMPATIBLE_VERSION,
  dialogWith,
  FakeServer,
  json,
  keepFilter,
  keepRandomOptions,
  keepSetting,
  keptSetting,
  keptState,
  KIDS_PROFILE,
  MAIN_PROFILE,
  mountPage,
  openNotices,
  pageReady,
  profileList,
  randomAnswer,
  resetPage,
  selectedPresetLabel,
  settle,
  status,
  type FetchCall,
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

const STATE = `/api/profiles/${MAIN_PROFILE.id}/state`;
const NOT_OPEN = "The library isn't open.";

type Tab = "Library" | "Tags" | "Stats" | "Filter" | "Randomization" | "Settings";

/** A current filter that differs from the default one, with no preset. */
const UNRATED: KeptFilter = { filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), onlyUnrated: true }), presetId: null, unchanged: false };

function serverWith(setup: (server: FakeServer) => void = () => {}): FakeServer {
  const server = new FakeServer();
  server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...KIDS_PROFILE, followsAllSources: true, sourceIds: [] }])));
  server.on("GET", "/api/sources", () => json([]));
  server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
  server.on("POST", "/api/random", () => randomAnswer(VIDEO));
  setup(server);
  return server;
}

async function mount(server: FakeServer): Promise<MountedPage> {
  const page = mountPage({ server });
  await pageReady(server);
  await settle();
  return page;
}

function panelPage(name: Tab): HTMLElement {
  return document.getElementById(`panel-page-${name.toLowerCase()}`)!;
}

async function openTab(name: Tab): Promise<void> {
  if (document.getElementById("panel")!.hidden) {
    await click(document.getElementById("panel-btn")!);
  }
  const tablist = document.getElementById("panel")!.querySelector(".panel-tablist") as HTMLElement;
  await click(within(tablist).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true }));
  await settle();
}

function field(tab: Tab, role: string, name: string): HTMLInputElement {
  return within(panelPage(tab)).getByRole(role, { name, hidden: true }) as HTMLInputElement;
}

function playerButton(name: string): HTMLButtonElement {
  return within(document.getElementById("media-container")!).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
}

function volume(): HTMLInputElement {
  return within(document.getElementById("media-container")!).getByRole("slider", { name: "Volume", hidden: true }) as HTMLInputElement;
}

async function pressPlay(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Random" }));
  await settle();
}

/** Saves the Settings or the Randomization tab's changes. */
async function apply(tab: "settings" | "randomization"): Promise<void> {
  await click(document.getElementById(`${tab}-apply-btn`)!);
}

async function chooseProfile(name: string): Promise<void> {
  await click(document.getElementById("profile-btn")!);
  await click(Array.from(document.querySelectorAll<HTMLElement>("#profile-picker .profile-choose")).find((row) => row.textContent?.includes(name))!);
  await settle();
}

function indicatorText(): string {
  return document.getElementById("player-indicator")?.textContent ?? "";
}

function counted(server: FakeServer): number {
  return server.requests("POST", "/api/record-playback").length;
}

/** The saves of what a profile keeps, as each names it. */
function saves(server: FakeServer): unknown[] {
  return server.calls.filter((call) => /^\/api\/profiles\/[^/]+\/(values|filter)$/.test(call.path)).map((call) => [call.path, call.body]);
}

beforeEach(() => {
  resetPage();
  // The device has shown Main before.
  localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: MAIN_PROFILE.id, name: MAIN_PROFILE.name }));
});

describe("the first play", () => {
  it("waits for the profile's values, however often it is asked for, with Loading…, and then uses them", async () => {
    keepRandomOptions({ shuffle: false, rememberPlaysForDays: null });
    keepFilter(UNRATED);
    let answer: () => void = () => {};
    const server = serverWith((fake) => fake.on("GET", STATE, () => new Promise<Response>((resolve) => (answer = () => resolve(json(keptState()))))));
    await mount(server);
    await pressPlay();
    await pressPlay();
    await waitFor(() => expect(indicatorText()).toContain("Loading…"));
    expect([server.requests("POST", "/api/random"), server.requests("POST", "/api/library/query"), counted(server)]).toEqual([[], [], 0]);

    answer();
    await waitFor(() => expect(counted(server)).toBe(1));
    expect(server.requests("GET", STATE)).toHaveLength(1);
    expect(server.requests("POST", "/api/random").map((call) => call.body)).toEqual([
      expect.objectContaining({
        profileId: MAIN_PROFILE.id,
        filterState: expect.objectContaining({ onlyUnrated: true }),
        options: expect.objectContaining({ shuffle: false, rememberPlaysForDays: null })
      })
    ]);
    expect(server.requests("POST", "/api/library/query").map((call) => call.body.filterState.onlyUnrated)).toEqual([true]);
  });

  it("plays though the values it waited for set Auto-Pause to Always, with the panel open beside the player, which Auto-Pause follows from then on", async () => {
    keepSetting("panel.autoPause", "always");
    localStorage.setItem("rr_device.panel.open", "true");
    const server = serverWith();
    const release = server.hold("GET", STATE);
    await mount(server);
    await pressPlay();
    expect(server.requests("POST", "/api/random")).toEqual([]);
    release();
    const video = () => document.getElementById("video") as HTMLVideoElement;
    await waitFor(() => expect(video().src).toContain("item-video"));
    await settle();
    expect([document.getElementById("panel")!.hidden, video().paused]).toEqual([false, false]);

    await click(document.getElementById("panel-close-btn")!);
    expect(video().paused).toBe(false);
    await click(document.getElementById("panel-btn")!);
    await waitFor(() => expect(video().paused).toBe(true));
  });

  it("isn't counted when the values it waited for say not to record plays", async () => {
    keepSetting("developer.dontRecordPlays", true);
    const server = serverWith();
    mountPage({ server });
    // Asked for before anything has loaded.
    fireEvent.click(screen.getByRole("button", { name: "Random" }));
    await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain("item-video"));
    await settle();
    expect([server.requests("POST", "/api/random").length, counted(server)]).toEqual([1, 0]);
  });

  const failures: [string, (call: FetchCall) => Response, string][] = [
    ["refused", () => json({ error: NOT_OPEN }, 503), `Profile load failed: ${NOT_OPEN}`],
    [
      "not sent",
      () => {
        throw new TypeError("Failed to fetch");
      },
      "Profile load failed: Couldn't reach the server."
    ]
  ];
  it.each(failures)("doesn't start, and nothing is counted, while the read of the values is %s, says why, and tries again when asked again", async (_name, failed, notice) => {
    const server = serverWith((fake) => fake.on("GET", STATE, failed));
    await mount(server);
    // The page's own read failed quietly.
    expect([server.requests("GET", STATE).length, openNotices()]).toEqual([1, []]);

    await pressPlay();
    expect(openNotices()).toEqual([notice]);
    expect(server.requests("GET", STATE)).toHaveLength(2);
    expect(indicatorText()).not.toContain("Loading…");
    expect([server.requests("POST", "/api/random"), server.requests("POST", "/api/library/query"), counted(server)]).toEqual([[], [], 0]);
    await closeNotices();

    server.on("GET", STATE, () => json(keptState()));
    await pressPlay();
    await waitFor(() => expect(counted(server)).toBe(1));
    expect(openNotices()).toEqual([]);
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));
  });

  it("shows only the pairing prompt when the read of the values is answered with 401", async () => {
    const server = serverWith((fake) => fake.on("GET", STATE, () => status(401)));
    await mount(server);
    await pressPlay();
    expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex");
    expect([openNotices(), server.requests("POST", "/api/random"), counted(server)]).toEqual([[], [], 0]);
  });
});

describe("the tabs, while the profile's values can't be read", () => {
  it.each(["Library", "Filter", "Randomization", "Settings"] as const)("%s says why in place of its contents, and reads them again as it opens", async (name) => {
    const server = serverWith((fake) => fake.on("GET", STATE, () => json({ error: NOT_OPEN }, 503)));
    await mount(server);
    await openTab(name);
    const reads = server.requests("GET", STATE).length;
    expect(reads).toBeGreaterThan(1);
    expect(within(panelPage(name)).getByText(`Profile load failed: ${NOT_OPEN}`)).toBeTruthy();
    expect(openNotices()).toEqual([]);
    // Nothing there can change what the profile keeps: only the library's search and sort are left, which it doesn't.
    const controls = Array.from(panelPage(name).querySelectorAll<HTMLInputElement>("input:not(:disabled), select:not(:disabled)"));
    expect(controls.filter((control) => !/search|sort/.test(control.id)).map((control) => control.id)).toEqual([]);
    expect(panelPage(name).querySelector("#library-random-line, #library-filter-summary:not([hidden])")).toBeNull();

    server.on("GET", STATE, () => json(keptState()));
    await openTab("Tags");
    await openTab(name);
    await waitFor(() => expect(within(panelPage(name)).queryByText(`Profile load failed: ${NOT_OPEN}`)).toBeNull());
    expect(server.requests("GET", STATE)).toHaveLength(reads + 1);
    expect(panelPage(name).querySelectorAll("input:not(:disabled), select:not(:disabled)").length).toBeGreaterThan(2);
  });

  it.each<[string, (fake: FakeServer) => unknown, RegExp]>([
    ["the read fails", (fake) => fake.on("GET", STATE, () => json({ error: NOT_OPEN }, 503)), /^Profile load failed: The library isn't open\.$/],
    ["the server is incompatible", (fake) => fake.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, apiVersion: "3" })), /API version/],
    [
      "the server has no library",
      (fake) => fake.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, libraryState: "newer", libraryMessage: NOT_OPEN })),
      /^Running without a library\. The library isn't open\.$/
    ]
  ])("Settings still shows the keyboard shortcuts and Diagnostics, with the reason, when %s", async (_why, setup, reason) => {
    const server = serverWith(setup);
    mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version").length).toBeGreaterThan(0));
    await settle();
    await openTab("Settings");
    expect(within(panelPage("Settings")).getByText(reason)).toBeTruthy();
    const headings = Array.from(panelPage("Settings").querySelectorAll("h3"), (heading) => heading.textContent);
    expect(new Set(headings)).toEqual(new Set(["Keyboard shortcuts", "Diagnostics"]));
  });

  it("the Filter tab starts from the profile's filter once they are read", async () => {
    keepFilter(UNRATED);
    const server = serverWith((fake) => fake.on("GET", STATE, () => json({ error: NOT_OPEN }, 503)));
    const page = await mount(server);
    await openTab("Filter");
    server.on("GET", STATE, () => json(keptState()));
    page.stream().emit("resyncRequired", 4, { reason: "gap" });
    await waitFor(() => expect(field("Filter", "checkbox", "Only unrated").checked).toBe(true));
    expect(within(panelPage("Filter")).getByRole("heading", { name: "Preset: Default*", hidden: true })).toBeTruthy();
  });

  it("the Tags tab keeps its unsaved changes once they are read", async () => {
    const server = serverWith((fake) => {
      fake.on("GET", STATE, () => json({ error: NOT_OPEN }, 503));
      fake.on("POST", "/api/tag-editor/model", () => json({ categories: [{ id: "places", name: "Places", sortOrder: 0 }], tags: [{ name: "Beach", categoryId: "places" }], tagCounts: [], itemCount: 0 }));
    });
    const page = await mount(server);
    await openTab("Tags");
    fireEvent.input(panelPage("Tags").querySelector<HTMLInputElement>("#tag-editor-new-tag")!, { target: { value: "Shore" } });
    await settle();

    server.on("GET", STATE, () => json(keptState()));
    page.stream().emit("resyncRequired", 4, { reason: "gap" });
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));
    expect(panelPage("Tags").querySelector<HTMLInputElement>("#tag-editor-new-tag")!.value).toBe("Shore");
  });
});

describe("another profile chosen before any values have been read", () => {
  const CATALOG = { categories: [{ id: "places", name: "Places", sortOrder: 0 }], tags: [{ name: "Beach", categoryId: "places" }], tagCounts: [], itemCount: 0 };
  /** A page whose own profile's values can't be read. */
  const unread = () =>
    serverWith((fake) => {
      fake.on("GET", STATE, () => json({ error: NOT_OPEN }, 503));
      fake.on("POST", "/api/tag-editor/model", () => json(CATALOG));
    });

  it("drops the Tags tab's changes, which its question asked about, and loads the Stats tab's totals again", async () => {
    const server = unread();
    await mount(server);
    await openTab("Stats");
    await openTab("Tags");
    const newTag = panelPage("Tags").querySelector<HTMLInputElement>("#tag-editor-new-tag")!;
    fireEvent.input(newTag, { target: { value: "Shore" } });
    await settle();
    await click(within(panelPage("Tags")).getByRole("button", { name: "Add tag" }));
    await click(buttonIn(dialogWith('Which profiles show the new tag "Shore"?'), "All profiles"));
    expect(panelPage("Tags").textContent).toContain("Shore");
    await openTab("Stats");
    const loads = () => server.requests("GET", "/api/library/stats").map((call) => new URL(call.url).searchParams.get("profileId"));
    await waitFor(() => expect(loads().at(-1)).not.toBe(KIDS_PROFILE.id));

    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    await waitFor(() => expect(loads().at(-1)).toBe(KIDS_PROFILE.id));
    await openTab("Tags");
    expect(panelPage("Tags").textContent).not.toContain("Shore");
  });

  it("loads the Randomization tab's cycle and its categories, which it doesn't leave to the Tags tab's own load", async () => {
    keepRandomOptions({ spreadByTags: true, tagSpread: "byCategory" }, KIDS_PROFILE.id);
    const server = unread();
    let tagsTabLoads = 1;
    server.on("POST", "/api/tag-editor/model", () => (tagsTabLoads-- > 0 ? json({ error: NOT_OPEN }, 503) : json(CATALOG)));
    await mount(server);
    await openTab("Randomization");
    expect([server.requests("POST", "/api/random/cycle"), server.requests("POST", "/api/tag-editor/model")]).toEqual([[], []]);
    await chooseProfile("Kids");
    await waitFor(() => expect(server.requests("POST", "/api/random/cycle").at(-1)?.body.profileId).toBe(KIDS_PROFILE.id));
    await waitFor(() => expect(document.getElementById("randomization-category-list")?.textContent).toContain("Places"));
  });
});

describe("another page's changes to what the profile keeps", () => {
  /** Another page on Main keeps its own setting, option, and filter. */
  function changeElsewhere(): void {
    keepSetting("playback.autoplayMode", "timer");
    keepRandomOptions({ favorNewlyAdded: true });
    keepFilter(UNRATED);
  }

  async function shown(): Promise<unknown[]> {
    await openTab("Settings");
    await openTab("Randomization");
    await openTab("Library");
    return [field("Settings", "radio", "Timer").checked, field("Randomization", "checkbox", "Newly added").checked, selectedPresetLabel()];
  }

  it("show after a reload, and not before, whatever the server sends, and this page's Apply keeps them", async () => {
    const server = serverWith();
    const page = await mount(server);
    changeElsewhere();
    page.stream().emit("profilesChanged", 4, { ...profileList([MAIN_PROFILE, KIDS_PROFILE]), clientId: "another-client" });
    page.stream().emit("resyncRequired", 5, { reason: "gap" });
    page.stream().fail();
    page.stream().open();
    await settle();
    expect(await shown()).toEqual([false, false, "Default"]);
    expect(server.requests("GET", STATE)).toHaveLength(1);

    await openTab("Settings");
    await click(field("Settings", "checkbox", "Show file names on tiles"));
    await apply("settings");
    await click(field("Randomization", "checkbox", "Less played"));
    await apply("randomization");
    expect([keptState().settings.values, keptState().randomization.values, keptState().filter]).toEqual([
      { "playback.autoplayMode": "timer", "appearance.tileNames": true },
      { favorNewlyAdded: true, favorLessPlayed: true },
      UNRATED
    ]);
    page.unmount();

    await mount(serverWith());
    expect(await shown()).toEqual([true, true, "Default*"]);
  });

  it("show after switching to another profile and back", async () => {
    const server = serverWith();
    await mount(server);
    changeElsewhere();
    await chooseProfile("Kids");
    expect(await shown()).toEqual([false, false, "Default"]);
    await chooseProfile("Main");
    expect(await shown()).toEqual([true, true, "Default*"]);
    expect(saves(server)).toEqual([]);
  });
});

describe("switching profile", () => {
  it("shows the new profile's settings, options, and filter, and keeps this device's volume, Mute, Autoplay, Loop, panel width, and row height", async () => {
    keepSetting("appearance.theme", "light", KIDS_PROFILE.id);
    keepSetting("playback.advanceAfter", 42, KIDS_PROFILE.id);
    keepRandomOptions({ shuffle: false }, KIDS_PROFILE.id);
    keepFilter(UNRATED, KIDS_PROFILE.id);
    localStorage.setItem("rr_device.panel.width", "512");
    localStorage.setItem("rr_device.library.rowHeight", "240");
    const server = serverWith();
    await mount(server);
    for (const name of ["Autoplay", "Loop", "Mute"]) {
      await click(playerButton(name));
    }
    fireEvent.input(volume(), { target: { value: "40" } });
    await click(playerButton("Mute"));
    const device = () => Object.entries({ ...localStorage }).filter(([key]) => !/^rr_device\.(profiles\.active|startup\.theme|panel\.(open|tab))$/.test(key));
    const before = device();
    await openTab("Settings");

    await chooseProfile("Kids");
    expect(document.documentElement.classList.contains("theme-light")).toBe(true);
    expect(field("Settings", "textbox", "Advance after").value).toBe("42");
    expect(field("Randomization", "checkbox", "Shuffle").checked).toBe(false);
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body).toMatchObject({ profileId: "kids", filterState: { onlyUnrated: true } }));

    for (const name of ["Autoplay", "Loop", "Mute"]) {
      expect([name, playerButton(name).classList.contains("active")]).toEqual([name, true]);
    }
    expect(device()).toEqual(before);
    expect(Object.fromEntries(before)).toMatchObject({ "rr_device.panel.width": "512", "rr_device.library.rowHeight": "240", "rr_device.player.volume": "40", "rr_device.player.muted": "true" });
    expect(saves(server)).toEqual([]);

    await chooseProfile("Main");
    expect([document.documentElement.classList.contains("theme-dark"), field("Settings", "textbox", "Advance after").value]).toEqual([true, "10"]);
  });

  it("asks to discard a number still being typed, and then never saves it in the new profile", async () => {
    keepSetting("playback.advanceAfter", 42, KIDS_PROFILE.id);
    const server = serverWith();
    await mount(server);
    await openTab("Settings");
    const advanceAfter = () => field("Settings", "textbox", "Advance after");
    advanceAfter().focus();
    fireEvent.input(advanceAfter(), { target: { value: "77" } });

    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    await settle();
    expect(advanceAfter().value).toBe("42");
    fireEvent.blur(advanceAfter());
    await settle();
    expect([keptSetting("playback.advanceAfter", KIDS_PROFILE.id), saves(server)]).toEqual([42, []]);
  });

  it("stays on the profile, saying why, with all of its values, filter, and cycle, when the new one's values can't be read", async () => {
    keepSetting("appearance.theme", "light");
    keepSetting("playback.advanceAfter", 33);
    keepRandomOptions({ shuffle: false });
    keepFilter(UNRATED);
    keepSetting("appearance.theme", "dark", KIDS_PROFILE.id);
    keepSetting("playback.advanceAfter", 42, KIDS_PROFILE.id);
    const server = serverWith((fake) => {
      fake.on("GET", `/api/profiles/${KIDS_PROFILE.id}/state`, () => json({ error: NOT_OPEN }, 503));
      fake.on("POST", "/api/random/cycle", (call) => json(call.body.profileId === MAIN_PROFILE.id ? { picked: 3, eligible: 10, remaining: 7 } : { picked: 0, eligible: 2, remaining: 2 }));
    });
    await mount(server);
    await openTab("Settings");
    await openTab("Randomization");
    const shown = () => ({
      profile: document.getElementById("profile-btn")!.title,
      kept: JSON.parse(localStorage.getItem("rr_device.profiles.active")!).id,
      light: document.documentElement.classList.contains("theme-light"),
      advanceAfter: field("Settings", "textbox", "Advance after").value,
      shuffle: field("Randomization", "checkbox", "Shuffle").checked,
      filter: selectedPresetLabel(),
      cycle: [...panelPage("Randomization").querySelectorAll(".stat-card .value")].map((value) => value.textContent)
    });
    const before = shown();
    expect(before).toEqual({ profile: "Profile: Main", kept: MAIN_PROFILE.id, light: true, advanceAfter: "33", shuffle: false, filter: "Default*", cycle: ["3", "10", "7"] });

    await chooseProfile("Kids");
    expect(openNotices()).toEqual([`Switching profile failed: ${NOT_OPEN}`]);
    expect(shown()).toEqual(before);

    // Nothing was asked for the new profile, and a pick still uses the old one's filter and options.
    await closeNotices();
    await pressPlay();
    expect(server.requests("POST", "/api/random").map((call) => call.body)).toEqual([
      expect.objectContaining({ profileId: MAIN_PROFILE.id, filterState: expect.objectContaining({ onlyUnrated: true }), options: expect.objectContaining({ shuffle: false }) })
    ]);
    expect(server.calls.filter((call) => call.body?.profileId === KIDS_PROFILE.id)).toEqual([]);
    expect(saves(server)).toEqual([]);
  });
});

describe("an Apply that can't be saved", () => {
  it("says why and leaves the changes unsaved and previewing, until the next Apply sends them all", async () => {
    const path = `/api/profiles/${MAIN_PROFILE.id}/values`;
    const server = serverWith((fake) => fake.on("POST", path, () => json({ error: "The server couldn't write to the library." }, 500)));
    await mount(server);
    await openTab("Settings");
    await click(field("Settings", "checkbox", "Show file names on tiles"));
    await apply("settings");
    expect(openNotices()).toEqual(["Saving the settings failed: The server couldn't write to the library."]);
    expect(field("Settings", "checkbox", "Show file names on tiles").checked).toBe(true);
    expect(document.getElementById("library-overlay")!.classList.contains("show-tile-names")).toBe(true);
    await closeNotices();

    server.on("POST", path, () => status(200));
    await click(field("Settings", "radio", "Timer"));
    expect(server.requests("POST", path)).toHaveLength(1);
    await apply("settings");
    expect(server.requests("POST", path).at(-1)!.body).toEqual({ kind: "settings", values: { "appearance.tileNames": true, "playback.autoplayMode": "timer" } });
    expect([openNotices(), (document.getElementById("settings-apply-btn") as HTMLButtonElement).disabled]).toEqual([[], true]);
  });
});

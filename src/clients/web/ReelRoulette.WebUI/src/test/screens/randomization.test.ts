// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it } from "vitest";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import {
  chooseProfile,
  click,
  FakeServer,
  json,
  keepPresets,
  keepRandomOptions,
  keptState,
  MAIN_PROFILE,
  type MountedPage,
  mountPage,
  mountWithServices,
  openNotices,
  pageReady,
  panelElement,
  popupsShown,
  profileList,
  randomAnswer,
  resetPage,
  settle,
  status,
  TRAVEL_PROFILE,
  VERSION_ANSWER
} from "./pageHarness";

const VIDEO = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};

/** A tag catalog with People and Places, each with a tag, and Moods, without one. */
const CATALOG = {
  categories: [
    { id: "places", name: "Places", sortOrder: 1 },
    { id: "people", name: "People", sortOrder: 0 },
    { id: "moods", name: "Moods", sortOrder: 2 }
  ],
  tags: [
    { id: "t-beach", name: "Beach", categoryId: "places" },
    { id: "t-alice", name: "Alice", categoryId: "people" }
  ],
  tagCounts: [],
  itemCount: 0
};

const DEFAULT_REQUEST_OPTIONS = {
  shuffle: true,
  rememberPlaysForDays: 30,
  spreadByFolder: true,
  spreadByTags: "off",
  favorLessPlayed: false,
  favorNewlyAdded: false,
  favorNewlyCreated: false,
  favorHigherRated: false
};

/** A server that picks the video, with these cycle numbers, and lists the catalog. */
function serverPicking(cycle = { picked: 1, eligible: 10, remaining: 9 }): FakeServer {
  const server = new FakeServer().startsSessionsFor(VIDEO);
  server.on("POST", "/api/random", () => randomAnswer(VIDEO, cycle));
  server.on("POST", "/api/tag-editor/model", () => json(CATALOG));
  return server;
}

async function mount(server: FakeServer): Promise<MountedPage> {
  const page = mountPage({ server });
  await pageReady(server);
  await settle();
  return page;
}


/** Opens the panel on the Randomization tab from the tab row. */
async function openTab(): Promise<void> {
  if (panelElement().hidden) {
    await click(document.getElementById("right-panel-btn")!);
  }
  await click(document.getElementById("panel-tab-randomization")!);
}

function tab(): HTMLElement {
  return document.getElementById("randomization-tab")!;
}

function checkbox(label: string): HTMLInputElement {
  return within(tab()).getByRole("checkbox", { name: new RegExp(`^${label}`), hidden: true }) as HTMLInputElement;
}

function radio(label: string): HTMLInputElement {
  return within(tab()).getByRole("radio", { name: new RegExp(`^${label}`), hidden: true }) as HTMLInputElement;
}

function windowSelect(): HTMLSelectElement {
  return document.getElementById("randomization-window") as HTMLSelectElement;
}

function resetButton(): HTMLButtonElement {
  return document.getElementById("randomization-reset") as HTMLButtonElement;
}

function applyButton(): HTMLButtonElement {
  return document.getElementById("randomization-apply-btn") as HTMLButtonElement;
}

/** Saves the tab's changes. */
async function apply(): Promise<void> {
  await click(applyButton());
}

function cycleCard(): HTMLDetailsElement {
  return document.getElementById("randomization-cycle") as HTMLDetailsElement;
}

function cycleBody(): HTMLElement {
  return document.getElementById("randomization-cycle-body")!;
}

function cards(): Record<string, string> {
  return Object.fromEntries([...cycleBody().querySelectorAll(".stat-card")].map((card) => [card.querySelector(".label")?.textContent ?? "", card.querySelector(".value")?.textContent ?? ""]));
}

function cycleMessage(): string | null {
  return cycleBody().querySelector(".filter-hint")?.textContent ?? null;
}

function categoryLabels(): string[] {
  return [...document.querySelectorAll("#randomization-category-list label")].map((label) => label.textContent?.trim() ?? "");
}

function categoryBox(name: string): HTMLInputElement {
  return [...document.querySelectorAll<HTMLLabelElement>("#randomization-category-list label")].find((label) => label.textContent?.trim() === name)!.querySelector("input")!;
}

function byCategoryIcon(): HTMLElement | null {
  return radio("By category").closest(".vfield")?.querySelector<HTMLElement>(".vfield-icon:not(.is-fading-out)") ?? null;
}

function randomLine(): string {
  return document.querySelector("#library-random-line .library-line-text")?.textContent ?? "";
}

function cycleReads(server: FakeServer) {
  return server.requests("POST", "/api/random/cycle");
}

function picks(server: FakeServer) {
  return server.requests("POST", "/api/random");
}

/** Picks with the player's Random button and waits for the pick's answer. */
async function pickRandom(server: FakeServer): Promise<void> {
  const before = picks(server).length;
  await click(screen.getByRole("button", { name: "Random" }));
  await waitFor(() => expect(picks(server)).toHaveLength(before + 1));
  await settle();
}

function deviceKeys(): string[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith("rr_device."))
    .sort();
}

beforeEach(() => {
  resetPage();
});

describe("Randomization tab", () => {
  it("has its title and heading, and Shuffle cycle, Shuffle, Spread, and Favor with their defaults", async () => {
    await mount(serverPicking());
    await openTab();

    const tabButton = document.getElementById("panel-tab-randomization")!;
    expect(tabButton.title).toBe("Randomization");
    expect(tab().querySelector("h2")!.textContent).toBe("Preset: Default");
    expect(checkbox("Shuffle").checked).toBe(true);
    expect(new Set([...windowSelect().options].map((option) => option.textContent))).toEqual(new Set(["1 day", "7 days", "30 days", "90 days", "Until everything has played"]));
    expect(windowSelect().value).toBe("30");
    expect(resetButton().disabled).toBe(false);
    expect(checkbox("Spread by folder").checked).toBe(true);
    expect(checkbox("Spread by tags").checked).toBe(false);
    expect((document.getElementById("randomization-tag-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect([radio("All tags").checked, radio("By category").checked]).toEqual([true, false]);
    expect(document.getElementById("randomization-categories")!.hidden).toBe(true);
    expect(["Less played", "Newly added", "Newly created", "Higher rated"].map((label) => checkbox(label).checked)).toEqual([false, false, false, false]);
    expect(within(tab()).getByText("Apply saves these options in this profile, and random picks use them from then on.")).toBeTruthy();
  });

  it("applies the options together, then sends them with each pick, names them on the Random line, and keeps them after a page refresh", async () => {
    const server = serverPicking();
    const page = await mount(server);
    await openTab();

    await click(checkbox("Shuffle"));
    fireEvent.change(windowSelect(), { target: { value: "all" } });
    await settle();
    await click(checkbox("Spread by folder"));
    await click(checkbox("Spread by tags"));
    await click(radio("By category"));
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    await click(categoryBox("Places"));
    await click(checkbox("Less played"));
    await click(checkbox("Higher rated"));

    const sent = {
      shuffle: false,
      rememberPlaysForDays: null,
      spreadByFolder: false,
      spreadByTags: "byCategory",
      spreadCategoryIds: ["places"],
      favorLessPlayed: true,
      favorNewlyAdded: false,
      favorNewlyCreated: false,
      favorHigherRated: true
    };
    // Until Apply, picks, the Random line, and the cycle use the options the profile has.
    const reads = cycleReads(server).length;
    await pickRandom(server);
    expect([picks(server).at(-1)!.body.options, randomLine(), cycleReads(server).length]).toEqual([
      DEFAULT_REQUEST_OPTIONS,
      "Random: Shuffle · Spread by folder",
      reads
    ]);

    await apply();
    expect([popupsShown(), cycleReads(server).at(-1)!.body.options, cycleReads(server).length]).toEqual([["Randomization options applied."], sent, reads + 1]);
    await pickRandom(server);
    expect(picks(server).at(-1)!.body.options).toEqual(sent);
    expect(randomLine()).toBe("Random: Spread by Places · Favor less played and higher rated");

    page.unmount();
    const again = serverPicking();
    await mount(again);
    await openTab();
    expect(checkbox("Shuffle").checked).toBe(false);
    expect(windowSelect().value).toBe("all");
    expect([checkbox("Spread by folder").checked, checkbox("Spread by tags").checked, radio("By category").checked]).toEqual([false, true, true]);
    await waitFor(() => expect(categoryBox("Places").checked).toBe(true));
    expect(categoryBox("People").checked).toBe(false);
    expect(["Less played", "Newly added", "Newly created", "Higher rated"].map((label) => checkbox(label).checked)).toEqual([true, false, false, true]);
    await pickRandom(again);
    expect(picks(again).at(-1)!.body.options).toEqual(sent);
  });

  it("sends the item of every entry in the queue with each pick, the played ones included, for the pick to avoid", async () => {
    const server = serverPicking();
    await mount(server);
    await pickRandom(server);
    await pickRandom(server);
    expect(picks(server).map((call) => call.body.queueItemIds)).toEqual([[], [VIDEO.itemId]]);
  });

  it("sends the defaults, and keeps an option in the profile once Apply saves it, and nothing on this device", async () => {
    const server = serverPicking();
    await mount(server);
    const before = deviceKeys();
    await openTab();
    await pickRandom(server);
    expect(picks(server)[0]!.body.options).toEqual(DEFAULT_REQUEST_OPTIONS);
    expect(deviceKeys()).toEqual([...before, "rr_device.panel.layout"].sort());

    expect(keptState().randomization.values).toEqual({});

    await click(checkbox("Newly added"));
    expect(keptState().randomization.values).toEqual({});
    await apply();
    expect(keptState().randomization.values).toEqual({ favorNewlyAdded: true });
    expect(deviceKeys()).toEqual([...before, "rr_device.notifications.recent", "rr_device.panel.layout"].sort());
  });
});

describe("cycle card", () => {
  it("reads the cycle once each time the tab opens, with the pick's filter and options, and shows its numbers as cards", async () => {
    const server = serverPicking();
    server.on("POST", "/api/random/cycle", () => json({ picked: 1234, eligible: 49402, remaining: 48168 }));
    await mount(server);
    await openTab();

    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "1,234", "Eligible now": "49,402", Remaining: "48,168" }));
    expect(cycleReads(server)).toHaveLength(1);
    expect(cycleReads(server)[0]!.body).toMatchObject({ profileId: "default", filterState: expect.any(Object), options: DEFAULT_REQUEST_OPTIONS });

    await click(document.getElementById("panel-tab-settings")!);
    await openTab();
    expect(cycleReads(server)).toHaveLength(2);
  });

  it("follows each pick's answer, and reads the cycle again once Apply saves a change", async () => {
    const server = serverPicking({ picked: 5, eligible: 10, remaining: 5 });
    await mount(server);
    await openTab();
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "0", "Eligible now": "0", Remaining: "0" }));

    await pickRandom(server);
    expect(cards()).toEqual({ "Picked this cycle": "5", "Eligible now": "10", Remaining: "5" });
    expect(cycleReads(server)).toHaveLength(1);

    server.on("POST", "/api/random/cycle", () => json({ picked: 2, eligible: 10, remaining: 8 }));
    await click(checkbox("Shuffle"));
    fireEvent.change(windowSelect(), { target: { value: "1" } });
    await settle();
    expect([cards()["Picked this cycle"], cycleReads(server).length]).toEqual(["5", 1]);
    await apply();
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "2", "Eligible now": "10", Remaining: "8" }));
    expect(cycleReads(server)).toHaveLength(2);
    expect(cycleReads(server)[1]!.body.options).toMatchObject({ shuffle: false, rememberPlaysForDays: 1 });
  });

  it("reads the cycle again when any device on the profile picks or resets, once for a burst, and not for another profile or a hidden tab", async () => {
    const server = serverPicking();
    const page = await mount(server);
    await openTab();
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "0", "Eligible now": "0", Remaining: "0" }));

    server.on("POST", "/api/random/cycle", () => json({ picked: 7, eligible: 10, remaining: 3 }));
    page.stream().emit("randomCycleChanged", 1, { profileId: "default", itemIds: ["item-picked"] });
    page.stream().emit("randomCycleChanged", 2, { profileId: "default", itemIds: [] });
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "7", "Eligible now": "10", Remaining: "3" }));
    expect(cycleReads(server)).toHaveLength(2);

    const gathered = () => new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS + 50));
    page.stream().emit("randomCycleChanged", 3, { profileId: "travel", itemIds: ["item-picked"] });
    await gathered();
    expect(cycleReads(server)).toHaveLength(2);

    await click(document.getElementById("panel-tab-settings")!);
    page.stream().emit("randomCycleChanged", 4, { profileId: "default", itemIds: [] });
    await gathered();
    expect(cycleReads(server)).toHaveLength(2);
  });

  it("starts over with a profile switch, and drops the numbers asked for the profile before, the tab hidden or not", async () => {
    const server = serverPicking();
    server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE])));
    const answers: ((response: Response) => void)[] = [];
    server.on("POST", "/api/random/cycle", () => new Promise<Response>((resolve) => answers.push(resolve)));
    await mount(server);
    await openTab();
    await waitFor(() => expect(answers).toHaveLength(1));

    // Hidden, the tab reads nothing for the profile it switches to.
    await click(document.getElementById("panel-tab-settings")!);
    await chooseProfile("Travel");
    answers[0]!(json({ picked: 9, eligible: 10, remaining: 1 }));
    await settle();
    await openTab();
    expect(cards()).toEqual({});
    expect(answers).toHaveLength(2);

    await chooseProfile("Main");
    expect(answers).toHaveLength(3);
    answers[2]!(json({ picked: 2, eligible: 5, remaining: 3 }));
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "2", "Eligible now": "5", Remaining: "3" }));
    answers[1]!(json({ picked: 9, eligible: 10, remaining: 1 }));
    await settle();
    expect(cards()).toEqual({ "Picked this cycle": "2", "Eligible now": "5", Remaining: "3" });

    // The numbers shown are Main's, so they go with the switch, before Travel's come.
    await chooseProfile("Travel");
    expect(cards()).toEqual({});
  });

  it("drops a pick's numbers that answer after a profile switch", async () => {
    const server = serverPicking();
    server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE])));
    server.on("POST", "/api/random/cycle", () => json({ picked: 2, eligible: 5, remaining: 3 }));
    let answerPick!: (response: Response) => void;
    server.on("POST", "/api/random", () => new Promise<Response>((resolve) => (answerPick = resolve)));
    await mount(server);
    await openTab();
    await click(screen.getByRole("button", { name: "Random" }));
    await waitFor(() => expect(picks(server)).toHaveLength(1));

    await chooseProfile("Travel");
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "2", "Eligible now": "5", Remaining: "3" }));

    answerPick(json({ item: null, cycle: { picked: 9, eligible: 10, remaining: 1 } }));
    await settle();
    expect(cards()).toEqual({ "Picked this cycle": "2", "Eligible now": "5", Remaining: "3" });
  });

  it("is open by default, and keeps on this device whether it is open", async () => {
    const page = await mount(serverPicking());
    await openTab();
    expect(cycleCard().open).toBe(true);
    expect(localStorage.getItem("rr_device.randomization.cycleOpen")).toBeNull();

    cycleCard().open = false;
    fireEvent(cycleCard(), new Event("toggle"));
    await settle();
    expect(localStorage.getItem("rr_device.randomization.cycleOpen")).toBe("false");

    page.unmount();
    await mount(serverPicking());
    await openTab();
    expect(cycleCard().open).toBe(false);
  });

  it("says so in place of the cards when the cycle can't be read, until a pick brings new numbers", async () => {
    const server = serverPicking();
    server.on("POST", "/api/random/cycle", () => status(500));
    await mount(server);
    await openTab();
    await waitFor(() => expect(cycleMessage()).toBe("Shuffle cycle load failed."));
    expect(cards()).toEqual({});
    expect(server.logLines()).toContain("status=Shuffle cycle load failed (HTTP 500). hasCurrent=false attempt=0");

    server.on("POST", "/api/random/cycle", () => {
      throw new TypeError("Failed to fetch");
    });
    await click(document.getElementById("panel-tab-settings")!);
    await openTab();
    await waitFor(() => expect(cycleMessage()).toBe("Shuffle cycle load failed: Couldn't reach the server."));

    await pickRandom(server);
    expect(cycleMessage()).toBeNull();
    expect(cards()).toEqual({ "Picked this cycle": "1", "Eligible now": "10", Remaining: "9" });
  });

  it("reads the cycle and the tag catalog again when the server asks for a resync, as after a restart, while the tab shows", async () => {
    const server = serverPicking();
    server.on("POST", "/api/random/cycle", () => json({ picked: 5, eligible: 10, remaining: 5 }));
    const page = await mount(server);
    await openTab();
    await click(checkbox("Spread by tags"));
    await click(radio("By category"));
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    expect(cards()).toEqual({ "Picked this cycle": "5", "Eligible now": "10", Remaining: "5" });

    // A restart clears the server's memory, and the resync the stream then asks for drops the tag catalog.
    server.on("POST", "/api/random/cycle", () => json({ picked: 0, eligible: 10, remaining: 10 }));
    page.stream().emit("resyncRequired", 30, { reason: "gap" });
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "0", "Eligible now": "10", Remaining: "10" }));
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    expect(cycleReads(server)).toHaveLength(2);
    // The tab loads the catalog the resync dropped once, and the resync's catalog step, which a missed delete needs and
    // which waits for the presets to reload, takes that one.
    await waitFor(() => expect(server.requests("GET", "/api/presets")).toHaveLength(2));
    await settle();
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(2);
  });

  it("shows the server's message while it runs without a library, reads nothing, and Reset now says why it can't reset", async () => {
    const server = serverPicking();
    const { store } = await mountWithServices(server);
    store.libraryState.value = "newer";
    store.libraryMessage.value = "The catalog was saved by a newer version.";
    await openTab();
    expect(cycleMessage()).toBe("Running without a library. The catalog was saved by a newer version.");
    expect([resetButton().disabled, resetButton().title]).toEqual([true, "Cannot reset: the server is running without a library."]);
    await click(resetButton());
    expect(server.requests("POST", "/api/random/reset")).toHaveLength(0);
    expect(cycleReads(server)).toHaveLength(0);
  });

  it("reads the cycle once the server opens its library while the tab shows", async () => {
    const message = "The catalog was saved by a newer version of ReelRoulette and was left unchanged.";
    const server = serverPicking();
    let version: object = { ...VERSION_ANSWER, libraryState: "newer", libraryMessage: message };
    server.on("GET", "/api/version", () => json(version));
    server.on("POST", "/api/random/cycle", () => json({ picked: 0, eligible: 10, remaining: 10 }));
    const page = mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version")).toHaveLength(1));
    await settle();
    await openTab();
    await waitFor(() => expect(tab().querySelector("#randomization-body")!.textContent).toBe(`Running without a library. ${message}`));
    expect(cycleReads(server)).toHaveLength(0);

    // The server opens its library; the event stream opening has the page check again.
    version = VERSION_ANSWER;
    page.stream().open();
    await waitFor(() => expect(cards()).toEqual({ "Picked this cycle": "0", "Eligible now": "10", Remaining: "10" }));
    expect(cycleMessage()).toBeNull();
    expect(cycleReads(server)).toHaveLength(1);
  });

  it("shows nothing while the server asks for pairing, and Reset now says why it can't reset", async () => {
    const server = serverPicking();
    server.on("POST", "/api/random/cycle", () => status(401));
    await mount(server);
    await openTab();
    await waitFor(() => expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex"));
    await settle();
    expect(cycleBody().textContent).toBe("");
    expect([resetButton().disabled, resetButton().title]).toEqual([true, "Cannot reset: this device isn't paired."]);
    expect(server.logLines().some((line) => line.startsWith("status=Shuffle cycle load failed"))).toBe(false);
  });
});

describe("Reset now", () => {
  it("starts the active profile's cycle over at once, keeping the tab's unsaved changes, says so in a popup, and reads it again", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: "travel", name: "Travel" }));
    const server = serverPicking();
    server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE])));
    await mount(server);
    await openTab();
    await waitFor(() => expect(cycleReads(server)).toHaveLength(1));
    await click(checkbox("Newly added"));

    await click(resetButton());
    await waitFor(() => expect(popupsShown()).toEqual(["Shuffle memory cleared."]));
    expect(server.requests("POST", "/api/random/reset").map((call) => call.body)).toEqual([{ profileId: "travel" }]);
    expect(openNotices()).toEqual([]);
    await waitFor(() => expect(cycleReads(server)).toHaveLength(2));
    expect([checkbox("Newly added").checked, applyButton().disabled, keptState("travel").randomization.values]).toEqual([true, false, {}]);
  });

  it("says what failed when the reset does", async () => {
    const server = serverPicking();
    server.on("POST", "/api/random/reset", () => {
      throw new TypeError("Failed to fetch");
    });
    await mount(server);
    await openTab();

    await click(resetButton());
    await waitFor(() => expect(openNotices()).toEqual(["Shuffle reset failed: Couldn't reach the server."]));
    expect(popupsShown()).toEqual([]);
  });
});

describe("Spread by tags", () => {
  it("disables All tags and By category while it is off, and shows By category's list only while By category is chosen", async () => {
    await mount(serverPicking());
    await openTab();
    const fields = document.getElementById("randomization-tag-fields") as HTMLFieldSetElement;
    expect(fields.disabled).toBe(true);

    await click(checkbox("Spread by tags"));
    expect(fields.disabled).toBe(false);
    expect(document.getElementById("randomization-categories")!.hidden).toBe(true);
    await click(radio("By category"));
    expect(document.getElementById("randomization-categories")!.hidden).toBe(false);
    await click(checkbox("Spread by tags"));
    expect(fields.disabled).toBe(true);
  });

  it("lists the categories with tags in the tag catalog's order, loading the catalog once, and keeps a chosen one by id when it is renamed", async () => {
    const server = serverPicking();
    const page = await mount(server);
    await openTab();
    await click(checkbox("Spread by tags"));
    await click(radio("By category"));
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);

    await click(categoryBox("Places"));
    await click(categoryBox("People"));
    // One order however they were chosen, so presets can compare the options.
    await apply();
    expect(keptState().randomization.values.spreadCategoryIds).toEqual(["people", "places"]);
    await click(categoryBox("Places"));
    await apply();
    expect(randomLine()).toBe("Random: Shuffle · Spread by folder and People");
    const renamed = { reason: "category", tags: CATALOG.tags, merges: [], categories: CATALOG.categories.map((category) => (category.id === "people" ? { ...category, name: "Friends" } : category)) };
    page.stream().emit("tagCatalogChanged", 1, renamed);
    await settle();
    expect(categoryLabels()).toEqual(["Friends", "Places"]);
    expect(categoryBox("Friends").checked).toBe(true);
    expect(randomLine()).toBe("Random: Shuffle · Spread by folder and Friends");
  });

  it("takes a deleted category out of the chosen ones and its presets, as the server does, staying on its preset with no change to apply or load", async () => {
    const spread = { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people", "places"] };
    const server = serverPicking();
    const presets = keepPresets([{ id: "preset-spread", kind: "randomization", name: "Spread", values: spread }], server);
    keepRandomOptions(spread);
    keptState().randomization.presetId = "preset-spread";
    const page = await mount(server);
    await openTab();
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    const heading = () => tab().querySelector("h2")!.textContent;
    /** Whether Discard changes, Apply, and the Presets section's Load, on Spread, can be pressed. */
    const pending = () =>
      [
        within(tab()).getByRole("button", { name: "Discard changes", hidden: true }),
        applyButton(),
        within(tab()).getByRole("button", { name: "Load preset", hidden: true })
      ].map((each) => !(each as HTMLButtonElement).disabled);
    await click(within(tab()).getByRole("tab", { name: "Presets", hidden: true }));
    expect(within(tab()).getByRole<HTMLSelectElement>("combobox", { name: "Choose preset", hidden: true }).selectedOptions[0]!.textContent).toBe("Spread");
    expect([heading(), ...pending()]).toEqual(["Preset: Spread", false, false, false]);

    // People deleted, moving Alice to Uncategorized, which the server takes out of the preset and the options it keeps.
    const deleted = {
      reason: "category",
      categories: [...CATALOG.categories.filter((category) => category.id !== "people"), { id: "uncategorized", name: "Uncategorized", sortOrder: 2147483647 }],
      tags: CATALOG.tags.map((tag) => (tag.categoryId === "people" ? { ...tag, categoryId: "uncategorized" } : tag)),
      merges: []
    };
    presets.list = [{ ...presets.list[0]!, values: { ...spread, spreadCategoryIds: ["places"] } }];
    keepRandomOptions({ spreadCategoryIds: ["places"] });
    server.on("POST", "/api/tag-editor/model", () => json({ ...CATALOG, ...deleted }));
    page.stream().emit("tagCatalogChanged", 1, deleted);
    await waitFor(() => expect(categoryLabels()).toEqual(["Places", "Uncategorized"]));
    expect([categoryBox("Places").checked, categoryBox("Uncategorized").checked]).toEqual([true, false]);
    expect([heading(), ...pending()]).toEqual(["Preset: Spread", false, false, false]);

    // Another device's preset change loads the presets as the server keeps them, which the tab's options still are.
    page.stream().emit("presetCatalogChanged", 2, { presetId: null, clientId: "another-client" });
    await waitFor(() => expect(server.requests("GET", "/api/presets").length).toBeGreaterThan(1));
    await settle();
    expect([heading(), ...pending()]).toEqual(["Preset: Spread", false, false, false]);
  });

  it("leaves out of the list and the Random line the categories the active profile hides, and those whose tags it hides", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: TRAVEL_PROFILE.id, name: TRAVEL_PROFILE.name }));
    for (const profile of [TRAVEL_PROFILE, MAIN_PROFILE]) {
      keepRandomOptions({ spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people", "places"] }, profile.id);
    }
    const server = serverPicking();
    server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenCategoryIds: ["people"] }])));
    const page = await mount(server);
    await openTab();
    await waitFor(() => expect(categoryLabels()).toEqual(["Places"]));
    expect(categoryBox("Places").checked).toBe(true);
    expect(randomLine()).toBe("Random: Shuffle · Spread by folder and Places");

    // A hidden tag takes its category's only tag.
    page.stream().emit("profilesChanged", 1, { ...profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenTagIds: ["t-beach"] }]), clientId: "another-client" });
    await settle();
    expect(categoryLabels()).toEqual(["People"]);
    expect(randomLine()).toBe("Random: Shuffle · Spread by folder and People");

    await chooseProfile("Main");
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    expect(randomLine()).toBe("Random: Shuffle · Spread by folder, People, and Places");
  });

  it("flags By category with no category chosen, and lets it be once one is", async () => {
    await mount(serverPicking());
    await openTab();
    await click(checkbox("Spread by tags"));
    expect(byCategoryIcon()).toBeNull();

    await click(radio("By category"));
    await waitFor(() => expect(categoryLabels()).toEqual(["People", "Places"]));
    expect(byCategoryIcon()).not.toBeNull();
    fireEvent.focus(radio("By category"));
    await settle();
    expect(document.body.textContent).toContain("Choose at least one category.");

    await click(categoryBox("Places"));
    await waitFor(() => expect(byCategoryIcon()).toBeNull());
  });

  it("says when there are no tags yet, and what failed when the tags can't load", async () => {
    const empty = serverPicking();
    empty.on("POST", "/api/tag-editor/model", () => json({ categories: [{ id: "moods", name: "Moods", sortOrder: 0 }], tags: [], tagCounts: [], itemCount: 0 }));
    const page = await mount(empty);
    await openTab();
    await click(checkbox("Spread by tags"));
    await click(radio("By category"));
    await waitFor(() => expect(document.getElementById("randomization-categories")!.textContent).toBe("No tags yet. Add them in the Tags tab."));
    page.unmount();

    const failing = serverPicking();
    failing.on("POST", "/api/tag-editor/model", () => status(500));
    await mount(failing);
    await openTab();
    await waitFor(() => expect(document.getElementById("randomization-categories")!.textContent).toBe("Tag load failed."));
    expect(failing.logLines()).toContain("status=Tag load failed (HTTP 500). hasCurrent=false attempt=0");
  });
});

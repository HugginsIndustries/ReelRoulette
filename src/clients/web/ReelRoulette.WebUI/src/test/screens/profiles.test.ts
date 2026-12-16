// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_PLAYLISTS, PLAYLISTS_LOAD_FAILED } from "../../playlists/playlistWords";
import { LIST_LOADING_TEXT } from "../../state/appStore";
import { oklab } from "../../profiles/profileColors";
import { DEFAULT_PROFILE_SHOWS_ALL, type Profile } from "../../profiles/profileModel";
import type { NewProfiles } from "../../profiles/profileVisibility";
import { keepPlaylists, type FakePlaylist } from "../fakePlaylistServer";
import { NOTHING_HIDDEN } from "../profileFixtures";
import { formatSelectionCount } from "../../selection/selection";
import {
  buttonIn,
  chooseProfile,
  click,
  closeNotices,
  contextMenuShown,
  copiedBy,
  dialogWith,
  FakeServer,
  type FetchCall,
  findDialog,
  fingerPress,
  json,
  KIDS_PROFILE,
  MAIN_PROFILE,
  menuItemIn,
  menuLabels,
  type MountedPage,
  mountPage,
  openNotices,
  pageReady,
  panelCloseButton,
  panelElement,
  popupsShown,
  profileList,
  randomAnswer,
  resetPage,
  rightClick,
  selectedPresetLabel,
  settle,
  setViewport,
  status,
  stubCoarsePointer,
  TRAVEL_PROFILE
} from "./pageHarness";

/** The sources the fake server lists: Kids shows only Videos, and Archive is turned off on the server. */
const SOURCES = [
  { id: "videos", displayName: "Videos", rootPath: "/media/videos", isEnabled: true },
  { id: "photos", displayName: "Photos", rootPath: "/media/photos", isEnabled: true },
  { id: "archive", displayName: "Archive", rootPath: "/media/archive", isEnabled: false }
];

const VIDEO_ITEM = {
  id: "/media/videos/holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};

/**
 * The profiles as the fake server keeps them, which its profile routes change as the server's do, and what a profile
 * added later would hide.
 */
interface FakeProfiles {
  list: Profile[];
  newProfiles: NewProfiles;
}

/**
 * Serves the profiles and their routes, and the sources, as the server does, keeping the profiles in `list`. A new
 * profile hides what `newProfiles` lists, unless its create names what it hides.
 */
function serveProfiles(server: FakeServer, initial: Profile[], newProfiles: NewProfiles = NOTHING_HIDDEN): FakeProfiles {
  const profiles: FakeProfiles = { list: initial.map((profile) => ({ ...profile })), newProfiles };
  let next = 1;
  const taken = (name: string, ownId: string | null) =>
    profiles.list.some((profile) => profile.id !== ownId && profile.name.toLowerCase() === name.trim().toLowerCase());
  server.on("GET", "/api/profiles", () => json(profileList(profiles.list, profiles.newProfiles)));
  server.on("GET", "/api/sources", () => json(SOURCES));
  server.on("POST", "/api/profiles/add", (call) => {
    if (taken(call.body.name, null)) {
      return json({ error: `Another profile is already named "${call.body.name.trim()}".` }, 409);
    }
    const follows = call.body.followsAllSources !== false;
    const profile: Profile = {
      id: `profile-${next++}`,
      name: call.body.name.trim(),
      color: call.body.color.toLowerCase(),
      isDefault: false,
      followsAllSources: follows,
      sourceIds: follows ? [] : call.body.sourceIds,
      defaultFilter: profiles.list[0]!.defaultFilter,
      hiddenTagIds: call.body.hiddenTagIds ?? profiles.newProfiles.hiddenTagIds,
      hiddenCategoryIds: call.body.hiddenCategoryIds ?? profiles.newProfiles.hiddenCategoryIds,
      hiddenPresetIds: call.body.hiddenPresetIds ?? profiles.newProfiles.hiddenPresetIds,
      hiddenPlaylistIds: call.body.hiddenPlaylistIds ?? profiles.newProfiles.hiddenPlaylistIds
    };
    profiles.list.push(profile);
    return json(profile);
  });
  server.fallback((call) => {
    const route = /^\/api\/profiles\/([^/]+)\/(update|delete)$/.exec(call.path);
    if (!route || call.method !== "POST") {
      return null;
    }
    const index = profiles.list.findIndex((profile) => profile.id === decodeURIComponent(route[1]!));
    if (index < 0) {
      return json({ error: "No profile has that id." }, 404);
    }
    if (route[2] === "delete") {
      profiles.list.splice(index, 1);
      return new Response(null, { status: 200 });
    }
    const own = profiles.list[index]!;
    if (call.body.name != null && taken(call.body.name, own.id)) {
      return json({ error: `Another profile is already named "${call.body.name.trim()}".` }, 409);
    }
    const follows = call.body.followsAllSources ?? own.followsAllSources;
    const updated: Profile = {
      ...own,
      name: call.body.name?.trim() ?? own.name,
      color: call.body.color?.toLowerCase() ?? own.color,
      followsAllSources: follows,
      sourceIds: follows ? [] : (call.body.sourceIds ?? own.sourceIds),
      defaultFilter: call.body.defaultFilter ?? own.defaultFilter,
      hiddenTagIds: call.body.hiddenTagIds ?? own.hiddenTagIds,
      hiddenCategoryIds: call.body.hiddenCategoryIds ?? own.hiddenCategoryIds,
      hiddenPresetIds: call.body.hiddenPresetIds ?? own.hiddenPresetIds,
      hiddenPlaylistIds: call.body.hiddenPlaylistIds ?? own.hiddenPlaylistIds
    };
    profiles.list[index] = updated;
    return json(updated);
  });
  return profiles;
}

interface ProfilesPage {
  page: MountedPage;
  server: FakeServer;
  profiles: FakeProfiles;
}

/**
 * Mounts the page against `initial` profiles, what a profile added later would hide, and the sources above, and waits
 * for the profile button.
 */
async function mountProfiles(
  initial: Profile[] = [MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE],
  setup: (server: FakeServer) => void = () => {},
  newProfiles?: NewProfiles
): Promise<ProfilesPage> {
  const server = new FakeServer();
  server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
  server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
  const profiles = serveProfiles(server, initial, newProfiles);
  setup(server);
  const page = mountPage({ server });
  await pageReady(server);
  await waitFor(() => expect(profileButton()).not.toBeNull());
  await settle();
  return { page, server, profiles };
}


/** A press outside everything open, on the player. */
async function pressOutside(): Promise<void> {
  fireEvent.pointerDown(document.getElementById("media-container")!, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
  await settle();
}

function profileButton(): HTMLButtonElement | null {
  return document.getElementById("profile-btn") as HTMLButtonElement | null;
}

function picker(): HTMLElement {
  return document.getElementById("profile-picker")!;
}

function pickerOpen(): boolean {
  return !picker().hidden;
}

async function openPicker(): Promise<void> {
  if (!pickerOpen()) {
    await click(profileButton()!);
  }
  expect(pickerOpen()).toBe(true);
}

/** The picker's profiles, in its order. */
function pickerNames(): string[] {
  return Array.from(picker().querySelectorAll(".profile-name")).map((name) => name.textContent ?? "");
}

function profileRow(name: string): HTMLElement {
  const row = Array.from(picker().querySelectorAll<HTMLElement>(".profile-row")).find((each) => each.querySelector(".profile-name")?.textContent === name);
  if (!row) {
    throw new Error(`No row for ${name}.`);
  }
  return row;
}

/** The profile the picker checks as the active one. */
function checkedProfile(): string | null {
  const row = Array.from(picker().querySelectorAll<HTMLElement>(".profile-row")).find((each) => each.querySelector(".profile-check"));
  return row?.querySelector(".profile-name")?.textContent ?? null;
}

/** The circle's letter and the letter's color, as the button shows the active profile. */
function buttonCircle(): { letter: string; letterColor: string; color: string } {
  const circle = profileButton()!.querySelector<HTMLElement>(".profile-circle")!;
  return {
    letter: circle.textContent ?? "",
    letterColor: circle.style.getPropertyValue("--profile-letter"),
    color: circle.style.getPropertyValue("--profile-color")
  };
}

function profileDialog(): HTMLDialogElement {
  return (findDialog("Add Profile") ?? findDialog("Edit Profile"))!;
}

function nameField(): HTMLInputElement {
  return within(profileDialog()).getByLabelText("Name") as HTMLInputElement;
}

async function typeName(text: string): Promise<void> {
  fireEvent.input(nameField(), { target: { value: text } });
  await settle();
}

function saveButton(): HTMLButtonElement {
  return buttonIn(profileDialog(), "Save");
}

function dialogTab(name: "General" | "Sources" | "Tags" | "Presets" | "Playlists"): HTMLButtonElement {
  return within(profileDialog()).getByRole("tab", { name }) as HTMLButtonElement;
}

/** Whether a dialog tab shows the red badge of a flagged field. */
function tabFlagged(name: "General" | "Sources"): boolean {
  return !!dialogTab(name).querySelector(".section-problem:not(.is-fading-out)");
}

/** The color the color button shows, as its hex value. */
function shownColor(): string {
  return profileDialog().querySelector(".profile-color-value")!.textContent ?? "";
}

function sourceBox(name: string): HTMLInputElement {
  return within(profileDialog()).getByLabelText(new RegExp(`^${name} \\(`)) as HTMLInputElement;
}

function radio(name: "All sources" | "Only these sources"): HTMLInputElement {
  return within(profileDialog()).getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement;
}

/** The OKLab distance between two colors. */
function distance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The requests' `profileId`, from the body or, for a GET, the query. */
function profileIds(calls: FetchCall[]): (string | null)[] {
  return calls.map((call) => (call.method === "GET" ? new URL(call.url).searchParams.get("profileId") : (call.body?.profileId ?? null)));
}

function panelTab(name: "Library" | "Queue" | "Tags" | "Filter" | "Info" | "Randomization"): HTMLButtonElement {
  const tablist = panelElement().querySelector(".panel-tablist") as HTMLElement;
  return within(tablist).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true }) as HTMLButtonElement;
}

async function openPanelTab(name: "Library" | "Queue" | "Tags" | "Filter" | "Info" | "Randomization"): Promise<void> {
  if (panelElement().hidden) {
    await click(document.getElementById("right-panel-btn")!);
  }
  await click(panelTab(name));
}

beforeEach(() => {
  resetPage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the profile button and its picker", () => {
  it("shows once the profile list loads, as the active profile's circle and first letter, dark on a light color and white on a dark one", async () => {
    const server = new FakeServer();
    let answer: (response: Response) => void = () => {};
    server.on("GET", "/api/profiles", () => new Promise<Response>((resolve) => (answer = resolve)));
    mountPage({ server });
    await pageReady(server);
    expect(profileButton()).toBeNull();

    answer(json(profileList([MAIN_PROFILE, KIDS_PROFILE])));
    await waitFor(() => expect(profileButton()).not.toBeNull());
    expect(profileButton()!.title).toBe("Profile: Main");
    expect(buttonCircle()).toEqual({ letter: "M", letterColor: "#1a1a1a", color: "#ef7f22" });

    await chooseProfile("Kids");
    expect(profileButton()!.title).toBe("Profile: Kids");
    expect(buttonCircle()).toEqual({ letter: "K", letterColor: "#ffffff", color: "#3e7bfa" });
  });

  it("lists the default profile first and the others alphabetically, ignoring case, checking the active one", async () => {
    const zeta = { ...TRAVEL_PROFILE, id: "zeta", name: "zeta" };
    const alpha = { ...TRAVEL_PROFILE, id: "alpha", name: "Alpha" };
    const beta = { ...TRAVEL_PROFILE, id: "beta", name: "beta" };
    await mountProfiles([MAIN_PROFILE, zeta, alpha, beta]);

    await openPicker();
    expect(pickerNames()).toEqual(["Main", "Alpha", "beta", "zeta"]);
    expect(checkedProfile()).toBe("Main");
    expect(within(picker()).getByRole("heading", { name: "Profiles" })).toBeTruthy();
  });

  it("closes on its Close, the button, a choice, and a press outside it, but stays open while a row's menu is used", async () => {
    await mountProfiles();
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Close" }));
    expect(pickerOpen()).toBe(false);

    await openPicker();
    await click(profileButton()!);
    expect(pickerOpen()).toBe(false);

    await chooseProfile("Travel");
    expect(pickerOpen()).toBe(false);

    await openPicker();
    expect(rightClick(profileRow("Kids"))).toBe(false);
    await settle();
    fireEvent.pointerDown(menuItemIn(contextMenuShown()!, "Edit…"), { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
    await settle();
    expect(pickerOpen()).toBe(true);
    await pressOutside();
    expect(pickerOpen()).toBe(false);
  });

  it("never shows together with the bell's list", async () => {
    await mountProfiles();
    const list = document.getElementById("notify-list")!;
    const bell = document.getElementById("notify-btn")!;
    await openPicker();
    // A press on the bell is a press outside the picker.
    fireEvent.pointerDown(bell, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
    await click(bell);
    expect([pickerOpen(), list.hidden]).toEqual([false, false]);
    fireEvent.pointerDown(profileButton()!, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
    await click(profileButton()!);
    expect([pickerOpen(), list.hidden]).toEqual([true, true]);
  });

  it("closes as the panel opens over the screen, but not as it opens beside the player", async () => {
    await mountProfiles();
    await openPicker();
    await click(document.getElementById("right-panel-btn")!);
    expect(pickerOpen()).toBe(true);
    await click(panelCloseButton());

    setViewport({ width: 600, height: 800 });
    await settle();
    await openPicker();
    await click(document.getElementById("right-panel-btn")!);
    expect(pickerOpen()).toBe(false);
  });

  it("closes as the page goes fullscreen, and as a phone turns on its side, where the header hides", async () => {
    await mountProfiles();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await openPicker();
    await click(screen.getByRole("button", { name: "Fullscreen" }));
    expect(pickerOpen()).toBe(false);
    await click(screen.getByRole("button", { name: "Fullscreen" }));

    stubCoarsePointer();
    setViewport({ width: 800, height: 900 });
    await settle();
    await openPicker();
    setViewport({ width: 900, height: 400 });
    await settle();
    expect(pickerOpen()).toBe(false);
  });

  it("stays open under Add Profile and Edit Profile, its list showing their changes, and saving a new profile doesn't switch to it", async () => {
    await mountProfiles();
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    expect(pickerOpen()).toBe(true);
    await typeName("Holidays");
    fireEvent.pointerDown(saveButton(), { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
    await click(saveButton());

    await waitFor(() => expect(findDialog("Add Profile")).toBeNull());
    expect(pickerOpen()).toBe(true);
    expect(pickerNames()).toEqual(["Main", "Holidays", "Kids", "Travel"]);
    expect(checkedProfile()).toBe("Main");
    expect(popupsShown()).toEqual(['Profile "Holidays" added.']);

    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await typeName("Children");
    await click(saveButton());
    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    expect(pickerNames()).toEqual(["Main", "Children", "Holidays", "Travel"]);
    expect(popupsShown()).toEqual(['Profile "Children" saved.']);
  });
});

describe("a picker row's menu", () => {
  it("has Edit…, which opens Edit Profile, Copy name, and Delete…, which asks first, and opens on a long press on the name", async () => {
    const { profiles } = await mountProfiles();
    await openPicker();
    expect(rightClick(profileRow("Kids"))).toBe(false);
    await settle();
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Edit…", "Copy name", "Delete…"]));
    await click(menuItemIn(contextMenuShown()!, "Edit…"));
    expect(findDialog("Edit Profile")).not.toBeNull();
    expect(nameField().value).toBe("Kids");
    await click(buttonIn(profileDialog(), "Cancel"));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fingerPress(profileRow("Travel").querySelector(".profile-name")!, 600);
    vi.useRealTimers();
    await settle();
    await click(menuItemIn(contextMenuShown()!, "Delete…"));
    const question = dialogWith('Delete profile "Travel"?');
    await click(buttonIn(question, "Cancel"));
    expect(profiles.list.map((profile) => profile.name)).toEqual(["Main", "Kids", "Travel"]);

    expect(rightClick(profileRow("Travel"))).toBe(false);
    await settle();
    await click(menuItemIn(contextMenuShown()!, "Delete…"));
    await click(buttonIn(dialogWith('Delete profile "Travel"?'), "Delete"));
    await waitFor(() => expect(pickerNames()).toEqual(["Main", "Kids"]));
    expect(profiles.list.map((profile) => profile.name)).toEqual(["Main", "Kids"]);
    expect(popupsShown()).toEqual(['Profile "Travel" deleted.']);
    expect(pickerOpen()).toBe(true);

    rightClick(profileRow("Kids"));
    await settle();
    expect([await copiedBy("Copy name"), pickerOpen()]).toEqual([["Kids"], true]);
  });

  it("has Delete… disabled on the default profile, saying why", async () => {
    await mountProfiles();
    await openPicker();
    expect(rightClick(profileRow("Main"))).toBe(false);
    await settle();
    const remove = menuItemIn(contextMenuShown()!, "Delete…");
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe("The default profile can't be deleted");
  });
});

describe("Add Profile and Edit Profile", () => {
  it("adds a profile with its name, color, and chosen sources", async () => {
    const { server } = await mountProfiles();
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    expect(radio("All sources").checked).toBe(true);
    await typeName("  Clips  ");
    await click(dialogTab("Sources"));
    await click(radio("Only these sources"));
    await click(sourceBox("Photos"));
    await click(sourceBox("Archive"));
    await click(saveButton());

    await waitFor(() => expect(findDialog("Add Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/add")[0]!.body;
    expect(body).toMatchObject({ name: "Clips", followsAllSources: false, sourceIds: ["videos"] });
    expect(body.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("flags a name another profile has, ignoring case, which holds Save, and disables Save while the name is empty", async () => {
    await mountProfiles();
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    expect(saveButton().disabled).toBe(true);
    expect(tabFlagged("General")).toBe(false);

    await typeName("kids");
    expect(saveButton().disabled).toBe(true);
    expect(profileDialog().querySelector(".vfield-tip")?.textContent).toBe("Use a name no other profile has.");
    expect(tabFlagged("General")).toBe(true);
    await typeName("Kidz");
    expect(saveButton().disabled).toBe(false);

    // Edit Profile takes the profile's own name in another case.
    await click(buttonIn(profileDialog(), "Cancel"));
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await typeName("KIDS");
    expect(saveButton().disabled).toBe(false);
  });

  it("flags Only these sources while none is checked, and lets a source turned off on the server be chosen", async () => {
    await mountProfiles();
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Sources"));
    expect(radio("Only these sources").checked).toBe(true);
    expect([sourceBox("Videos").checked, sourceBox("Photos").checked, sourceBox("Archive").checked]).toEqual([true, false, false]);
    expect(sourceBox("Archive").disabled).toBe(false);
    expect(sourceBox("Archive").closest("label")!.title).toBe("This source is turned off on the server");

    await click(sourceBox("Videos"));
    expect(tabFlagged("Sources")).toBe(true);
    expect(saveButton().disabled).toBe(true);
    expect(profileDialog().querySelector(".vfield-tip")?.textContent).toBe("Check at least one source.");
    await click(sourceBox("Archive"));
    expect(tabFlagged("Sources")).toBe(false);
    expect(saveButton().disabled).toBe(false);
  });

  it("lists a source added, renamed, or removed on the server in an open dialog's Sources, keeping its checks", async () => {
    let sources = SOURCES;
    const { page } = await mountProfiles(undefined, (server) => {
      server.on("GET", "/api/sources", () => json(sources));
    });
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Sources"));
    await click(sourceBox("Photos"));
    const phone = { id: "phone", displayName: "Phone", rootPath: "/media/phone", isEnabled: true };

    sources = [...SOURCES, phone];
    page.stream().emit("sourceAdded", 40, { source: phone });
    await waitFor(() => expect(sourceBox("Phone").checked).toBe(false));

    const renamed = { ...SOURCES[0]!, displayName: "Clips" };
    sources = [renamed, ...SOURCES.slice(1), phone];
    page.stream().emit("sourceUpdated", 41, { source: renamed });
    await waitFor(() => expect(sourceBox("Clips").checked).toBe(true));
    expect(within(profileDialog()).queryByLabelText(/^Videos \(/)).toBeNull();

    sources = [renamed, SOURCES[1]!, phone];
    page.stream().emit("sourceRemoved", 42, { sourceId: "archive" });
    await waitFor(() => expect(within(profileDialog()).queryByLabelText(/^Archive \(/)).toBeNull());
    expect([sourceBox("Clips").checked, sourceBox("Photos").checked, sourceBox("Phone").checked]).toEqual([true, true, false]);
  });

  it("changes a profile, refusing a write the server refuses with its reason and staying open", async () => {
    const { server, profiles } = await mountProfiles();
    await openPicker();
    await click(within(profileRow("Travel")).getByRole("button", { name: "Edit Travel" }));
    // Another device takes the name meanwhile.
    profiles.list.push({ ...TRAVEL_PROFILE, id: "other", name: "Trips" });
    await typeName("Trips");
    await click(saveButton());

    await waitFor(() => expect(openNotices()).toEqual(['Saving the profile failed: Another profile is already named "Trips".']));
    expect(findDialog("Edit Profile")).not.toBeNull();
    expect(server.requests("POST", "/api/profiles/travel/update")[0]!.body).toMatchObject({ name: "Trips", followsAllSources: true });
  });

  it("gives the default profile's dialog no tabs, only its name and color, saying it shows everything, and no Delete", async () => {
    const { server } = await mountProfiles();
    await openPicker();
    await click(within(profileRow("Main")).getByRole("button", { name: "Edit Main" }));
    expect(within(profileDialog()).queryAllByRole("tab")).toEqual([]);
    expect(within(profileDialog()).getByText(DEFAULT_PROFILE_SHOWS_ALL)).toBeTruthy();
    expect(within(profileDialog()).queryByRole("button", { name: "Delete" })).toBeNull();

    await typeName("Everything");
    await click(saveButton());
    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/default/update")[0]!.body;
    expect(body).toEqual({ name: "Everything", color: "#ef7f22", clientId: expect.any(String) });
  });

  it("deletes a profile from Edit Profile's Delete after asking", async () => {
    const { profiles } = await mountProfiles();
    await openPicker();
    await click(within(profileRow("Travel")).getByRole("button", { name: "Edit Travel" }));
    await click(buttonIn(profileDialog(), "Delete"));
    await click(buttonIn(dialogWith('Delete profile "Travel"?'), "Delete"));
    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    expect(profiles.list.map((profile) => profile.name)).toEqual(["Main", "Kids"]);
    expect(popupsShown()).toEqual(['Profile "Travel" deleted.']);
  });

  it("opens Add Profile with a random color clearly apart from the other profiles', which the color picker's random button picks too", async () => {
    await mountProfiles();
    /** Random colors, each as `Math.random` gives the fraction a pick reads it from. */
    const tries = (colors: string[]) => colors.map((color) => parseInt(color.slice(1), 16) / 0x1000000);
    let next: number[] = [];
    vi.spyOn(Math, "random").mockImplementation(() => next.shift() ?? 0.5);
    // Kids' blue and Main's orange are taken, so the green comes next.
    next = tries(["#3e7bfa", "#ef7f22", "#30a46c"]);
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    expect(shownColor()).toBe("#30a46c");
    for (const profile of [MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE]) {
      expect(distance(shownColor(), profile.color)).toBeGreaterThanOrEqual(0.12);
    }

    // The green shown is taken too, so the violet comes next.
    await click(profileDialog().querySelector(".profile-color-btn")!);
    next = tries(["#30a46c", "#8e4ec6"]);
    await click(within(profileDialog()).getByRole("button", { name: "Random color" }));
    expect(shownColor()).toBe("#8e4ec6");
  });

  it("takes the most distinct of 20 random colors when none is clearly apart", async () => {
    // Every try but the third lands on Kids' blue; the third, orange, is still close to Main's.
    const tries = Array.from({ length: 20 }, (_, index) => (index === 2 ? 0xee7f22 : 0x3e7bfa) / 0x1000000);
    let call = 0;
    vi.spyOn(Math, "random").mockImplementation(() => tries[call++ % tries.length]!);
    await mountProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    call = 0;
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    expect(shownColor()).toBe("#ee7f22");
  });

  it("sets the color from the color picker's quick picks and hex field, and marks General while the hex field is flagged", async () => {
    const { server } = await mountProfiles();
    await openPicker();
    await click(within(profileRow("Travel")).getByRole("button", { name: "Edit Travel" }));
    await click(profileDialog().querySelector(".profile-color-btn")!);
    await click(within(profileDialog()).getByRole("button", { name: "#30a46c" }));
    expect(shownColor()).toBe("#30a46c");

    const hex = within(profileDialog()).getByLabelText("Color as a hex value");
    fireEvent.input(hex, { target: { value: "zz" } });
    await settle();
    expect(tabFlagged("General")).toBe(true);
    expect(saveButton().disabled).toBe(true);
    fireEvent.input(hex, { target: { value: "8E4EC6" } });
    await settle();
    expect(tabFlagged("General")).toBe(false);
    await click(saveButton());
    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    expect(server.requests("POST", "/api/profiles/travel/update")[0]!.body.color).toBe("#8e4ec6");
  });
});

/** The tag catalog the Tags tab lists: Places, People, and Weather, without tags, in their saved order, then Uncategorized. */
const TAG_CATALOG = {
  categories: [
    { id: "people", name: "People", sortOrder: 1 },
    { id: "uncategorized", name: "Uncategorized", sortOrder: 2147483647 },
    { id: "weather", name: "Weather", sortOrder: 2 },
    { id: "places", name: "Places", sortOrder: 0 }
  ],
  tags: [
    { id: "t-mountains", name: "Mountains", categoryId: "places" },
    { id: "t-beach", name: "Beach", categoryId: "places" },
    { id: "t-bob", name: "Bob", categoryId: "people" },
    { id: "t-alice", name: "Alice", categoryId: "people" },
    { id: "t-loose", name: "Loose", categoryId: "uncategorized" }
  ],
  tagCounts: [],
  itemCount: 0
};

const PRESETS = [
  { id: "preset-dogs", kind: "filter" as const, name: "Dogs", filterState: { includedTagIds: ["t-dogs"] } },
  { id: "preset-cats", kind: "filter" as const, name: "Cats", filterState: { includedTagIds: ["t-cats"] } }
];

/** Serves the tag catalog and the presets above. */
function serveTagsAndPresets(server: FakeServer): void {
  server.on("POST", "/api/tag-editor/model", () => json(TAG_CATALOG));
  server.on("GET", "/api/presets", () => json(PRESETS));
}

function tagsPage(): HTMLElement {
  return within(profileDialog()).getByText("A category's tags show only while the category does.").closest(".profile-page") as HTMLElement;
}

/** The Tags tab's categories, in its order. */
function tagCategoryNames(): string[] {
  return Array.from(tagsPage().querySelectorAll(".profile-tag-head > label")).map((label) => label.textContent?.trim() ?? "");
}

/** The Tags tab's checkbox for the category or tag `name`. */
function tagCheck(name: string): HTMLInputElement {
  return within(tagsPage()).getByLabelText(name) as HTMLInputElement;
}

/** Whether the tags of the category `name` are disabled. */
function tagsDisabled(name: string): boolean {
  return tagCheck(name).closest(".profile-tag-category")!.querySelector("fieldset")!.disabled;
}

/** Whether each of the Tags tab's categories and tags `names` is checked. */
function tagChecks(names: string[]): Record<string, boolean> {
  return Object.fromEntries(names.map((name) => [name, tagCheck(name).checked]));
}

/** The Presets tab, where each kind's presets are a group. */
function presetPage(): HTMLElement {
  return profileDialog().querySelector(".profile-check-list")!.parentElement!;
}

const PLAYLISTS: FakePlaylist[] = [
  { id: "road", name: "Road", filterPresetId: null, itemIds: ["item-1"] },
  { id: "trip", name: "Trip", filterPresetId: null, itemIds: ["item-2"] },
  { id: "night", name: "Night", filterPresetId: null, itemIds: [] }
];

/** The page showing, as the Playlists tab once it's chosen. */
function shownPage(): HTMLElement {
  return profileDialog().querySelector<HTMLElement>(".profile-page:not([hidden])")!;
}

/** The Playlists tab's playlists, in its order, and whether each is checked. */
function playlistChecks(): Record<string, boolean> {
  return Object.fromEntries(Array.from(shownPage().querySelectorAll("label")).map((label) => [label.textContent!.trim(), label.querySelector("input")!.checked]));
}

function presetCheck(name: string): HTMLInputElement {
  return within(presetPage()).getByLabelText(name) as HTMLInputElement;
}

describe("Add Profile and Edit Profile's Tags, Presets, and Playlists", () => {
  it("check what the profile shows, a tag it hides unchecked, and save what is left unchecked as what it hides", async () => {
    const kids = { ...KIDS_PROFILE, hiddenTagIds: ["t-beach"], hiddenCategoryIds: ["people"], hiddenPresetIds: ["preset-cats"] };
    const { server } = await mountProfiles([MAIN_PROFILE, kids, TRAVEL_PROFILE], serveTagsAndPresets);
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Tags"));
    await waitFor(() => expect(tagCategoryNames()).toEqual(["Places", "People", "Weather", "Uncategorized"]));
    expect(tagChecks(["People", "Alice", "Bob", "Places", "Beach", "Mountains", "Uncategorized", "Loose"])).toEqual({
      People: false,
      Alice: true,
      Bob: true,
      Places: true,
      Beach: false,
      Mountains: true,
      Uncategorized: true,
      Loose: true
    });
    expect([tagsDisabled("People"), tagsDisabled("Places")]).toEqual([true, false]);

    // A category's tags keep their checks while it is off.
    await click(tagCheck("People"));
    expect(tagsDisabled("People")).toBe(false);
    await click(tagCheck("Alice"));
    await click(tagCheck("People"));
    expect(tagsDisabled("People")).toBe(true);
    expect(tagChecks(["Alice", "Bob"])).toEqual({ Alice: false, Bob: true });
    await click(tagCheck("People"));
    expect(tagChecks(["People", "Alice", "Bob"])).toEqual({ People: true, Alice: false, Bob: true });

    await click(tagCheck("Beach"));
    await click(tagCheck("Mountains"));
    await click(tagCheck("Uncategorized"));
    await click(dialogTab("Presets"));
    expect([presetCheck("Dogs").checked, presetCheck("Cats").checked]).toEqual([true, false]);
    await click(presetCheck("Dogs"));
    await click(presetCheck("Cats"));
    await click(saveButton());

    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/kids/update")[0]!.body;
    expect([...body.hiddenTagIds].sort()).toEqual(["t-alice", "t-mountains"]);
    expect(body.hiddenCategoryIds).toEqual(["uncategorized"]);
    expect(body.hiddenPresetIds).toEqual(["preset-dogs"]);
  });

  it("list the presets of each kind under its heading, none for a kind without any, all covered by Select all, Select none, and a save", async () => {
    const night = { id: "preset-night", kind: "settings", name: "Night", values: { "appearance.theme": "dark" } };
    const even = { id: "preset-even", kind: "randomization", name: "Even", values: { favorLessPlayed: true } };
    const kids = { ...KIDS_PROFILE, hiddenPresetIds: ["preset-cats", night.id] };
    let listed: unknown[] = [...PRESETS, night, even];
    const { server, page } = await mountProfiles([MAIN_PROFILE, kids], (fake) => {
      serveTagsAndPresets(fake);
      fake.on("GET", "/api/presets", () => json(listed));
    });
    /** Each heading, with its presets and whether each is checked. */
    const groups = () =>
      Object.fromEntries(
        Array.from(profileDialog().querySelectorAll(".profile-check-list")).map((group) => [
          group.firstElementChild!.textContent,
          Object.fromEntries(Array.from(group.querySelectorAll("label")).map((label) => [label.textContent!.trim(), label.querySelector("input")!.checked]))
        ])
      );
    const edit = async () => {
      await openPicker();
      await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
      await click(dialogTab("Presets"));
    };
    await edit();
    const filterPresets = Object.fromEntries(PRESETS.map(({ id, name }) => [name, id !== "preset-cats"]));
    expect(groups()).toEqual({ "Filter presets": filterPresets, "Settings presets": { Night: false }, "Randomization presets": { Even: true } });

    await click(within(presetPage()).getByRole("button", { name: "Select none" }));
    expect(Object.values(groups()).flatMap((group) => Object.values(group))).toEqual(Array(PRESETS.length + 2).fill(false));
    await click(within(presetPage()).getByRole("button", { name: "Select all" }));
    expect(Object.values(groups()).flatMap((group) => Object.values(group))).toEqual(Array(PRESETS.length + 2).fill(true));
    await click(presetCheck("Night"));
    await click(presetCheck("Even"));
    await click(saveButton());
    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    expect(new Set(server.requests("POST", "/api/profiles/kids/update")[0]!.body.hiddenPresetIds)).toEqual(new Set([night.id, even.id]));

    listed = [night];
    page.stream().emit("presetCatalogChanged", 9, { presetId: null, clientId: "another-client" });
    await waitFor(() => expect(server.requests("GET", "/api/presets").length).toBeGreaterThan(1));
    await settle();
    await edit();
    expect(Object.keys(groups())).toEqual(["Settings presets"]);
  });

  it("check or uncheck every category, tag, and preset with Select all and Select none, each disabled while it would change nothing", async () => {
    const kids = { ...KIDS_PROFILE, hiddenTagIds: ["t-beach"] };
    const { server } = await mountProfiles([MAIN_PROFILE, kids, TRAVEL_PROFILE], serveTagsAndPresets);
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Tags"));
    await waitFor(() => expect(tagCategoryNames()).toEqual(["Places", "People", "Weather", "Uncategorized"]));
    const pageButton = (page: HTMLElement, name: string) => within(page).getByRole("button", { name }) as HTMLButtonElement;
    expect([pageButton(tagsPage(), "Select all").disabled, pageButton(tagsPage(), "Select none").disabled]).toEqual([false, false]);

    await click(pageButton(tagsPage(), "Select none"));
    expect(Object.values(tagChecks(["Places", "Beach", "People", "Alice", "Uncategorized", "Loose"]))).toEqual([false, false, false, false, false, false]);
    expect([pageButton(tagsPage(), "Select all").disabled, pageButton(tagsPage(), "Select none").disabled]).toEqual([false, true]);
    await click(pageButton(tagsPage(), "Select all"));
    expect(Object.values(tagChecks(["Places", "Beach", "People", "Alice", "Uncategorized", "Loose"]))).toEqual([true, true, true, true, true, true]);
    expect([pageButton(tagsPage(), "Select all").disabled, pageButton(tagsPage(), "Select none").disabled]).toEqual([true, false]);

    await click(dialogTab("Presets"));
    const presetsPage = presetCheck("Dogs").closest(".profile-page") as HTMLElement;
    await click(pageButton(presetsPage, "Select none"));
    expect([presetCheck("Dogs").checked, presetCheck("Cats").checked]).toEqual([false, false]);
    expect(pageButton(presetsPage, "Select none").disabled).toBe(true);
    await click(saveButton());

    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/kids/update")[0]!.body;
    expect([body.hiddenTagIds, body.hiddenCategoryIds, [...body.hiddenPresetIds].sort()]).toEqual([[], [], ["preset-cats", "preset-dogs"]]);
  });

  it("check or uncheck one category's tags with its own Select all and Select none, each disabled while it would change nothing or the category is unchecked", async () => {
    const kids = { ...KIDS_PROFILE, hiddenTagIds: ["t-beach"] };
    const { server } = await mountProfiles([MAIN_PROFILE, kids, TRAVEL_PROFILE], serveTagsAndPresets);
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Tags"));
    await waitFor(() => expect(tagCategoryNames()).toEqual(["Places", "People", "Weather", "Uncategorized"]));
    const button = (name: string) => within(tagsPage()).getByRole("button", { name }) as HTMLButtonElement;
    const disabled = (category: string) => [button(`Select all in ${category}`).disabled, button(`Select none in ${category}`).disabled];
    expect(disabled("Places")).toEqual([false, false]);
    expect(disabled("People")).toEqual([true, false]);
    expect(within(tagsPage()).queryByRole("button", { name: "Select all in Weather" })).toBeNull();

    // Unchecking a category disables both, though its tags keep their checks.
    await click(tagCheck("Places"));
    expect(disabled("Places")).toEqual([true, true]);
    await click(tagCheck("Places"));

    // After the page's Select none, a category's Select all checks only its tags, not its own box or another category.
    await click(button("Select none"));
    await click(tagCheck("People"));
    expect(disabled("People")).toEqual([false, true]);
    await click(button("Select all in People"));
    expect(tagChecks(["People", "Alice", "Bob", "Places", "Beach", "Mountains", "Uncategorized", "Loose"])).toEqual({
      People: true,
      Alice: true,
      Bob: true,
      Places: false,
      Beach: false,
      Mountains: false,
      Uncategorized: false,
      Loose: false
    });
    expect([disabled("People"), button("Select none").disabled]).toEqual([[true, false], false]);
    await click(button("Select none in People"));
    expect(tagChecks(["People", "Alice", "Bob"])).toEqual({ People: true, Alice: false, Bob: false });
    expect(disabled("People")).toEqual([false, true]);
    await click(button("Select all in People"));
    await click(saveButton());

    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/kids/update")[0]!.body;
    expect([[...body.hiddenTagIds].sort(), body.hiddenCategoryIds]).toEqual([
      ["t-beach", "t-loose", "t-mountains"],
      ["places", "weather", "uncategorized"]
    ]);
  });

  it("say \"No tags yet.\" on the Tags tab while the catalog has no tags", async () => {
    await mountProfiles([MAIN_PROFILE, KIDS_PROFILE], (server) => {
      server.on("POST", "/api/tag-editor/model", () => json({ categories: [{ id: "uncategorized", name: "Uncategorized", sortOrder: 2147483647 }], tags: [], tagCounts: [], itemCount: 0 }));
      server.on("GET", "/api/presets", () => json(PRESETS));
    });
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Tags"));
    await waitFor(() => expect(within(profileDialog()).getByText("No tags yet.")).toBeTruthy());
    expect(within(profileDialog()).queryByRole("button", { name: "Select all" })).toBeNull();
  });

  it("start Add Profile with what a profile added later shows checked, and what it would hide unchecked", async () => {
    const serve = (fake: FakeServer) => {
      serveTagsAndPresets(fake);
      keepPlaylists(fake, PLAYLISTS);
    };
    const { server } = await mountProfiles([MAIN_PROFILE, KIDS_PROFILE], serve, {
      hiddenTagIds: ["t-bob"],
      hiddenCategoryIds: ["Places"],
      hiddenPresetIds: ["preset-cats"],
      hiddenPlaylistIds: ["trip"]
    });
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    await typeName("Clips");
    await click(dialogTab("Tags"));
    await waitFor(() => expect(tagCategoryNames()).toEqual(["Places", "People", "Weather", "Uncategorized"]));
    expect(tagChecks(["People", "Alice", "Bob", "Places", "Beach", "Mountains", "Uncategorized", "Loose"])).toEqual({
      People: true,
      Alice: true,
      Bob: false,
      Places: false,
      Beach: true,
      Mountains: true,
      Uncategorized: true,
      Loose: true
    });
    await click(dialogTab("Presets"));
    expect([presetCheck("Dogs").checked, presetCheck("Cats").checked]).toEqual([true, false]);
    await click(dialogTab("Playlists"));
    await waitFor(() => expect(playlistChecks()).toEqual({ Road: true, Trip: false, Night: true }));
    await click(saveButton());

    await waitFor(() => expect(findDialog("Add Profile")).toBeNull());
    expect(server.requests("POST", "/api/profiles/add")[0]!.body).toMatchObject({
      hiddenTagIds: ["t-bob"],
      hiddenCategoryIds: ["places"],
      hiddenPresetIds: ["preset-cats"],
      hiddenPlaylistIds: ["trip"]
    });
  });

  it("check every playlist but those the profile hides, those the active profile hides too, reading them as the dialog opens, and save what's left unchecked, with Select all and Select none", async () => {
    const kids = { ...KIDS_PROFILE, hiddenPlaylistIds: ["trip"] };
    const travel = { ...TRAVEL_PROFILE, hiddenPlaylistIds: ["night"] };
    const { server } = await mountProfiles([MAIN_PROFILE, kids, travel], (fake) => keepPlaylists(fake, PLAYLISTS));
    await chooseProfile("Travel");
    await settle();
    expect(server.requests("GET", "/api/playlists")).toHaveLength(0);
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(dialogTab("Playlists"));
    await waitFor(() => expect(playlistChecks()).toEqual({ Road: true, Trip: false, Night: true }));
    expect(server.requests("GET", "/api/playlists").map((call) => new URL(call.url).searchParams.get("profileId"))).toEqual(["travel"]);

    await click(within(shownPage()).getByRole("button", { name: "Select none" }));
    expect(playlistChecks()).toEqual({ Road: false, Trip: false, Night: false });
    await click(within(shownPage()).getByRole("button", { name: "Select all" }));
    expect(playlistChecks()).toEqual({ Road: true, Trip: true, Night: true });
    await click(within(shownPage()).getByLabelText("Night"));
    await click(within(shownPage()).getByLabelText("Road"));
    await click(saveButton());

    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    expect(server.requests("POST", "/api/profiles/kids/update")[0]!.body.hiddenPlaylistIds).toEqual(["road", "night"]);
  });

  it("say Loading… on Playlists until the playlists have loaded, Error loading playlists after a failed read, and No playlists with none, leaving them out of Save until they've loaded", async () => {
    let release = () => {};
    const { server } = await mountProfiles(undefined, (fake) => {
      keepPlaylists(fake, []);
      release = fake.hold("GET", "/api/playlists");
    });
    const editKids = async () => {
      await openPicker();
      await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
      await click(dialogTab("Playlists"));
    };
    const saved = async (count: number) => {
      await click(saveButton());
      await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
      const updates = server.requests("POST", "/api/profiles/kids/update");
      expect(updates).toHaveLength(count);
      return updates.at(-1)!.body;
    };
    await editKids();
    expect(shownPage().textContent).toBe(LIST_LOADING_TEXT);
    expect(await saved(1)).not.toHaveProperty("hiddenPlaylistIds");

    server.on("GET", "/api/playlists", () => status(500));
    release();
    await editKids();
    await waitFor(() => expect(shownPage().textContent).toBe(PLAYLISTS_LOAD_FAILED));
    expect(await saved(2)).not.toHaveProperty("hiddenPlaylistIds");

    // Opening the dialog again reads the list again.
    server.on("GET", "/api/playlists", () => json([]));
    await editKids();
    await waitFor(() => expect(shownPage().textContent).toBe(NO_PLAYLISTS));
    expect(within(shownPage()).queryByRole("button", { name: "Select all" })).toBeNull();
    expect((await saved(3)).hiddenPlaylistIds).toEqual([]);
  });

  it("say \"No presets\" while there are none", async () => {
    await mountProfiles();
    await openPicker();
    await click(within(picker()).getByRole("button", { name: "Add Profile" }));
    await click(dialogTab("Presets"));
    expect(within(profileDialog()).getByText("No presets")).toBeTruthy();
  });

  it("leave out of Save the tags while they couldn't load, saying so, and the presets while they haven't loaded", async () => {
    const { server } = await mountProfiles([MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE], (fake) => {
      fake.on("POST", "/api/tag-editor/model", () => json({ error: "The server couldn't read the library." }, 500));
      fake.on("GET", "/api/presets", () => status(500));
    });
    await openPicker();
    await click(within(profileRow("Travel")).getByRole("button", { name: "Edit Travel" }));
    await waitFor(() => expect(openNotices()).toContain("Loading the tags failed: The server couldn't read the library."));
    await closeNotices();
    await click(dialogTab("Tags"));
    expect(tagCategoryNames()).toEqual([]);
    await click(saveButton());

    await waitFor(() => expect(findDialog("Edit Profile")).toBeNull());
    const body = server.requests("POST", "/api/profiles/travel/update")[0]!.body;
    expect(Object.keys(body).filter((key) => key.startsWith("hidden"))).toEqual([]);
  });
});

describe("switching", () => {
  it("sends the active profile's id with the library query, random picks, the cycle, the stats, and Auto Tag's scan", async () => {
    const { server } = await mountProfiles();
    await chooseProfile("Kids");
    await openPanelTab("Library");
    await waitFor(() => expect(profileIds(server.requests("POST", "/api/library/query")).at(-1)).toBe("kids"));
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(profileIds(server.requests("POST", "/api/random"))).toEqual(["kids"]));
    await openPanelTab("Randomization");
    await waitFor(() => expect(profileIds(server.requests("POST", "/api/random/cycle")).at(-1)).toBe("kids"));
    await openPanelTab("Info");
    await waitFor(() => expect(profileIds(server.requests("GET", "/api/library/stats")).at(-1)).toBe("kids"));

    await openPanelTab("Tags");
    await click(document.getElementById("tag-editor-autotag-btn")!);
    await click(within(document.querySelector<HTMLElement>("dialog.autotag-overlay")!).getByRole("button", { name: "Scan Files" }));
    await waitFor(() => expect(profileIds(server.requests("POST", "/api/autotag/scan"))).toEqual(["kids"]));
  });

  it("starts the library over, loads the Info tab and the cycle again, and stops what plays without starting another play", async () => {
    const { server } = await mountProfiles();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip"));
    await openPanelTab("Info");
    // The loads the play and the tab opening asked for land first, gathered for 250 ms.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await settle();
    const stats = server.requests("GET", "/api/library/stats").length;
    const queries = server.requests("POST", "/api/library/query").length;

    await chooseProfile("Kids");
    await waitFor(() => expect(server.requests("GET", "/api/library/stats").length).toBeGreaterThan(stats));
    expect(profileIds(server.requests("GET", "/api/library/stats")).at(-1)).toBe("kids");
    await waitFor(() => expect(server.requests("POST", "/api/library/query").length).toBeGreaterThan(queries));
    expect(document.getElementById("now-playing")!.style.display).toBe("none");
    expect(server.requests("POST", "/api/random")).toHaveLength(1);
    expect(popupsShown()).toEqual([]);

    await openPanelTab("Randomization");
    const cycles = server.requests("POST", "/api/random/cycle").length;
    await chooseProfile("Travel");
    await waitFor(() => expect(server.requests("POST", "/api/random/cycle").length).toBeGreaterThan(cycles));
    expect(profileIds(server.requests("POST", "/api/random/cycle")).at(-1)).toBe("travel");
  });

  it("asks Discard changes? while the Filter tab holds unsaved changes, staying on Cancel and dropping them on Discard", async () => {
    await mountProfiles();
    await openPanelTab("Filter");
    await waitFor(() => expect(document.getElementById("filter-fav")).not.toBeNull());
    await click(document.getElementById("filter-fav")!);

    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect(profileButton()!.title).toBe("Profile: Main");
    expect((document.getElementById("filter-fav") as HTMLInputElement).checked).toBe(true);

    await chooseProfile("Kids");
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(profileButton()!.title).toBe("Profile: Kids");
    expect((document.getElementById("filter-fav") as HTMLInputElement).checked).toBe(false);
  });

  it("applies each profile's filter, which a page refresh keeps with the active profile", async () => {
    const { page, server } = await mountProfiles();
    await openPanelTab("Filter");
    await waitFor(() => expect(document.getElementById("filter-fav")).not.toBeNull());
    await chooseProfile("Kids");
    await click(document.getElementById("filter-fav")!);
    await click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body.filterState.favoritesMode).toBe("only"));

    await chooseProfile("Main");
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body.profileId).toBe("default"));
    expect(server.requests("POST", "/api/library/query").at(-1)!.body.filterState.favoritesMode).not.toBe("only");
    await chooseProfile("Kids");
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body).toMatchObject({ profileId: "kids", filterState: { favoritesMode: "only" } }));

    page.unmount();
    const again = new FakeServer();
    serveProfiles(again, [MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE]);
    mountPage({ server: again });
    await pageReady(again);
    await waitFor(() => expect(profileButton()?.title).toBe("Profile: Kids"));
    await openPanelTab("Library");
    await waitFor(() => expect(again.requests("POST", "/api/library/query")[0]!.body).toMatchObject({ profileId: "kids", filterState: { favoritesMode: "only" } }));
  });
});

describe("a profile deleted elsewhere", () => {
  it("moves this device to the default profile, saying so, keeping what plays and the queue, and drops the Filter tab's unsaved changes without asking", async () => {
    const { page, server } = await mountProfiles();
    await chooseProfile("Kids");
    await waitFor(() => expect(profileButton()!.title).toBe("Profile: Kids"));
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip"));
    // A second pick queues after the first.
    await click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(server.requests("POST", "/api/random")).toHaveLength(2));
    await settle();
    await openPanelTab("Queue");
    const queueCount = () => document.getElementById("queue-selection-count")!.textContent;
    expect(queueCount()).toBe(formatSelectionCount(0, 2));
    await openPanelTab("Filter");
    await waitFor(() => expect(document.getElementById("filter-fav")).not.toBeNull());
    await click(document.getElementById("filter-fav")!);

    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, TRAVEL_PROFILE]), clientId: "another-client" });
    await settle();
    expect(profileButton()!.title).toBe("Profile: Main");
    expect(popupsShown()).toEqual(['Your profile "Kids" was deleted on another device. This device now shows "Main".']);
    expect(findDialog("Discard changes?")).toBeNull();
    expect((document.getElementById("filter-fav") as HTMLInputElement).checked).toBe(false);
    expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip");
    await openPanelTab("Queue");
    expect(queueCount()).toBe(formatSelectionCount(0, 2));
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body.profileId).toBe("default"));
  });

  it("moves a device whose profile was deleted while its page was closed to the default profile, naming the profile", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: "gone", name: "Gone" }));
    await mountProfiles();
    await waitFor(() => expect(profileButton()!.title).toBe("Profile: Main"));
    expect(popupsShown()).toEqual(['Your profile "Gone" was deleted on another device. This device now shows "Main".']);
  });

  it("moves this device on without that popup when it deletes its active profile itself", async () => {
    const { page } = await mountProfiles();
    await chooseProfile("Kids");
    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await click(buttonIn(profileDialog(), "Delete"));
    await click(buttonIn(dialogWith('Delete profile "Kids"?'), "Delete"));
    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, TRAVEL_PROFILE]), clientId: page.clientId() });
    await settle();
    expect(profileButton()!.title).toBe("Profile: Main");
    expect(popupsShown()).toEqual(['Profile "Kids" deleted.']);
  });

  it("closes Edit Profile once another device deletes its profile", async () => {
    const { page } = await mountProfiles();
    await openPicker();
    await click(within(profileRow("Travel")).getByRole("button", { name: "Edit Travel" }));
    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, KIDS_PROFILE]), clientId: "another-client" });
    await settle();
    expect(document.querySelector("dialog.profile-dialog")).toBeNull();
    expect(pickerNames()).toEqual(["Main", "Kids"]);
  });

  it("keeps a saved profile when a profile list load that the save overtook answers with the older list", async () => {
    const { page, server, profiles } = await mountProfiles();
    const before = profileList(profiles.list.map((profile) => ({ ...profile })));
    let answer: (response: Response) => void = () => {};
    server.on("GET", "/api/profiles", () => new Promise<Response>((resolve) => (answer = resolve)));
    page.stream().emit("resyncRequired", 5, { reason: "test", lastEventId: 4, currentRevision: 5 });
    await settle();

    await openPicker();
    await click(within(profileRow("Kids")).getByRole("button", { name: "Edit Kids" }));
    await typeName("Children");
    await click(saveButton());
    await waitFor(() => expect(pickerNames()).toContain("Children"));
    answer(json(before));
    await settle();
    expect(pickerNames()).toEqual(["Main", "Children", "Travel"]);
  });

  it("keeps a default filter the Filter tab's Apply saved when a profile list load that it overtook answers with the older one", async () => {
    const { page, server } = await mountProfiles();
    await openPanelTab("Filter");
    await waitFor(() => expect(screen.getByLabelText("Only videos with known loudness")).toBeTruthy());
    let answer: (response: Response) => void = () => {};
    const before = profileList([MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE]);
    server.on("GET", "/api/profiles", () => new Promise<Response>((resolve) => (answer = resolve)));
    page.stream().emit("resyncRequired", 5, { reason: "test", lastEventId: 4, currentRevision: 5 });
    await settle();

    await click(screen.getByLabelText("Only videos with known loudness"));
    await click(within(document.getElementById("filter-dialog")!).getByRole("tab", { name: "Presets", hidden: true }));
    await click(within(document.getElementById("filter-dialog")!).getByRole("button", { name: "Update Default", hidden: true }));
    await click(within(document.getElementById("filter-dialog")!).getByRole("button", { name: "Apply", hidden: true }));
    await waitFor(() => expect(server.requests("POST", "/api/profiles/default/update")).toHaveLength(1));
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default"));

    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body.filterState.onlyKnownLoudness).toBe(true));

    answer(json(before));
    await settle();
    // The older list, without the new default filter, would take the device on Default back to the built-in one.
    expect(selectedPresetLabel()).toBe("Default");
    expect(server.requests("POST", "/api/library/query").at(-1)!.body.filterState.onlyKnownLoudness).toBe(true);
  });

  it("takes another device's change to a profile, the active one's sources reloading the library", async () => {
    const { page, server } = await mountProfiles();
    await chooseProfile("Kids");
    await openPanelTab("Library");
    const queries = server.requests("POST", "/api/library/query").length;
    page.stream().emit("profilesChanged", 5, {
      ...profileList([MAIN_PROFILE, { ...KIDS_PROFILE, name: "Children", sourceIds: ["videos", "photos"] }, TRAVEL_PROFILE]),
      clientId: "another-client"
    });
    await settle();
    expect(profileButton()!.title).toBe("Profile: Children");
    await waitFor(() => expect(server.requests("POST", "/api/library/query").length).toBeGreaterThan(queries));
    expect(popupsShown()).toEqual([]);
  });
});

describe("the profile's sources", () => {
  it("are the ones the Filter tab lists and the Filters line counts out of", async () => {
    const clips = { ...KIDS_PROFILE, id: "clips", name: "Clips", sourceIds: ["videos", "photos"] };
    await mountProfiles([MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE, clips]);
    await chooseProfile("Clips");
    await openPanelTab("Filter");
    await waitFor(() => expect(document.querySelector('#filter-panel-general input[data-source-id="photos"]')).not.toBeNull());
    await click(document.querySelector('#filter-panel-general input[data-source-id="photos"]')!);
    await click(screen.getByRole("button", { name: "Apply" }));
    await openPanelTab("Library");
    await waitFor(() => expect(document.querySelector("#library-filter-summary .library-line-text")?.textContent).toBe("Filters: 1 of 2 sources"));

    await chooseProfile("Kids");
    await openPanelTab("Filter");
    await waitFor(() => expect(document.querySelector("#filter-panel-general input[data-source-id]")).not.toBeNull());
    const listed = Array.from(document.querySelectorAll<HTMLInputElement>("#filter-panel-general input[data-source-id]")).map((box) => box.dataset.sourceId);
    expect(listed).toEqual(["videos"]);

    await chooseProfile("Travel");
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll<HTMLInputElement>("#filter-panel-general input[data-source-id]")).map((box) => box.dataset.sourceId)).toEqual(["videos", "photos", "archive"])
    );
  });

  it("leave out another device's popups for items in sources the profile hides, and a bulk popup counts only the items it shows", async () => {
    const { page } = await mountProfiles();
    await chooseProfile("Kids");
    const state = (sourceId: string) => ({ itemId: `item-${sourceId}`, path: `/media/${sourceId}/clip.mp4`, sourceId, isFavorite: true, isBlacklisted: false, previousIsFavorite: false, previousIsBlacklisted: false, clientId: "another-client" });
    page.stream().emit("itemStateChanged", 5, state("photos"));
    await settle();
    expect(popupsShown()).toEqual([]);
    page.stream().emit("itemStateChanged", 6, state("videos"));
    await settle();
    expect(popupsShown()).toEqual(["Added to favorites on another device | clip"]);

    page.stream().emit("itemRatingChanged", 7, { itemId: "item-photos", path: "/media/photos/a.jpg", sourceId: "photos", rating: 4, previousRating: null, clientId: "another-client" });
    await settle();
    expect(popupsShown()).toEqual(["Added to favorites on another device | clip"]);

    const item = (id: string, sourceId: string) => ({ itemId: id, sourceId, isFavorite: false, isBlacklisted: true, previousIsFavorite: false, previousIsBlacklisted: false });
    page.stream().emit("bulkItemStateChanged", 8, { flag: "blacklist", value: true, count: 5, items: [item("a", "videos"), item("b", "photos"), item("c", "videos")], clientId: "another-client" });
    await settle();
    expect(popupsShown()).toContain("Blacklisted 2 items on another device");
    page.stream().emit("bulkItemRatingChanged", 9, { rating: 3, count: 2, items: [{ itemId: "d", sourceId: "photos", rating: 3, previousRating: null }], clientId: "another-client" });
    await settle();
    expect(popupsShown().some((text) => text.startsWith("Rated"))).toBe(false);
  });

  it("leave the Library and Info tabs as they are for another device's change to an item in a source the profile hides", async () => {
    const { page, server } = await mountProfiles();
    await chooseProfile("Kids");
    await openPanelTab("Info");
    // The loads the switch and the tab opening asked for land first, gathered for 250 ms.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await settle();
    const loads = () => [server.requests("POST", "/api/library/query").length, server.requests("GET", "/api/library/stats").length];
    const before = loads();
    const unblacklisted = (sourceId: string) => ({
      itemId: `item-${sourceId}`,
      path: `/media/${sourceId}/clip.mp4`,
      sourceId,
      isFavorite: false,
      isBlacklisted: false,
      previousIsFavorite: false,
      previousIsBlacklisted: true,
      clientId: "another-client"
    });

    page.stream().emit("itemStateChanged", 5, unblacklisted("photos"));
    page.stream().emit("bulkItemStateChanged", 6, { flag: "blacklist", value: false, count: 1, items: [unblacklisted("photos")], clientId: "another-client" });
    page.stream().emit("itemRatingChanged", 7, { itemId: "item-photos", path: "/media/photos/a.jpg", sourceId: "photos", rating: 4, previousRating: null, clientId: "another-client" });
    page.stream().emit("bulkItemRatingChanged", 8, { rating: 3, count: 1, items: [{ itemId: "item-photos", sourceId: "photos", rating: 3, previousRating: null }], clientId: "another-client" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await settle();
    expect(loads()).toEqual(before);

    page.stream().emit("itemStateChanged", 9, unblacklisted("videos"));
    await waitFor(() => expect(loads()[0]).toBeGreaterThan(before[0]!));
    await waitFor(() => expect(loads()[1]).toBeGreaterThan(before[1]!));

    // Sorted by rating, a rating change can move an item into the window, so only a hidden one's leaves it as it is.
    await openPanelTab("Library");
    fireEvent.change(screen.getByRole("combobox", { name: "Sort library", hidden: true }), { target: { value: "Rating" } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await settle();
    const sorted = server.requests("POST", "/api/library/query").length;
    const rated = (sourceId: string) => ({ itemId: `item-${sourceId}`, sourceId, rating: 5, previousRating: null });
    page.stream().emit("itemRatingChanged", 10, { ...rated("photos"), path: "/media/photos/a.jpg", clientId: "another-client" });
    page.stream().emit("bulkItemRatingChanged", 11, { rating: 5, count: 1, items: [rated("photos")], clientId: "another-client" });
    await settle();
    expect(server.requests("POST", "/api/library/query")).toHaveLength(sorted);
    page.stream().emit("bulkItemRatingChanged", 12, { rating: 5, count: 1, items: [rated("videos")], clientId: "another-client" });
    await waitFor(() => expect(server.requests("POST", "/api/library/query").length).toBeGreaterThan(sorted));
  });

  it("still load the Info tab again for a change to the playing file, which plays on once the profile hides its source", async () => {
    const { page, server } = await mountProfiles();
    await chooseProfile("Travel");
    await waitFor(() => expect(profileButton()!.title).toBe("Profile: Travel"));
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip"));
    // Another device's edit of the active profile hides the playing file's source.
    const hiding = { ...TRAVEL_PROFILE, followsAllSources: false, sourceIds: ["videos"] };
    page.stream().emit("profilesChanged", 4, { ...profileList([MAIN_PROFILE, KIDS_PROFILE, hiding]), clientId: "another-client" });
    await openPanelTab("Info");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await settle();
    const before = server.requests("GET", "/api/library/stats").length;
    page.stream().emit("itemRatingChanged", 5, { itemId: VIDEO_ITEM.itemId, path: "/media/photos/holiday clip.mp4", sourceId: "photos", rating: 4, previousRating: null, clientId: "another-client" });
    await waitFor(() => expect(server.requests("GET", "/api/library/stats").length).toBeGreaterThan(before));
  });

  it("leave out of the refresh's kept-folder notice the folders the profile hides", async () => {
    const { page } = await mountProfiles();
    await chooseProfile("Kids");
    const kept = (sources: { sourceId: string; itemCount: number }[], runId: string) => ({
      snapshot: { runId, isRunning: false, currentStage: null, percent: 100, message: "", startedUtc: null, completedUtc: null, lastError: null, stages: {}, keptSources: sources }
    });
    page.stream().emit("refreshStatusChanged", 5, kept([{ sourceId: "photos", itemCount: 12 }], "run-1"));
    await settle();
    expect(openNotices()).toEqual([]);
    page.stream().emit("refreshStatusChanged", 6, kept([{ sourceId: "photos", itemCount: 12 }, { sourceId: "videos", itemCount: 3 }], "run-2"));
    await waitFor(() => expect(openNotices()).toHaveLength(1));
    expect(openNotices()[0]).toContain("Videos (/media/videos)");
    expect(openNotices()[0]).not.toContain("Photos");
  });
});

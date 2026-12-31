// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHOOSE_PLAYLIST_FIRST,
  CHOOSE_PLAYLIST_PLACEHOLDER,
  dropsHiddenQuestion,
  holdsQueueReason,
  leftOutText,
  NO_PLAYLIST_LOADED,
  NO_SHOWN_FILES,
  PLAYLIST_NAME_WORDS,
  QUEUE_EMPTY,
  QUEUE_UNCHANGED,
  NO_PLAYLISTS_TO_CHOOSE,
  PLAYLISTS_LOAD_FAILED,
  removePlaylistDuplicatesQuestion,
  replaceQueueQuestion
} from "../../playlists/playlistWords";
import { ADD_TO_QUEUE, REMOVE_DUPLICATES } from "../../queue/queueActions";
import { ADD_ANYWAY, ADD_WITHOUT_DUPLICATES, duplicatesQuestion } from "../../queue/queueAdds";
import { clearQueueQuestion } from "../../queue/queueTab";
import { DISCARD_CHANGES } from "../../dialogs/dialogs";
import { playlistChangesPopup } from "../../playlists/playlists";
import { roomReason } from "../../queue/queueFull";
import { LIST_LOADING_TEXT, NO_LIBRARY_TEXT } from "../../state/appStore";
import type { AppServices } from "../../state/appServices";
import { countText } from "../../text/countText";
import { keepPlaylists, type FakePlaylist, type FakePlaylists } from "../fakePlaylistServer";
import type { Profile } from "../../profiles/profileModel";
import { KIDS_PROFILE, MAIN_PROFILE, profileList, TRAVEL_PROFILE } from "../profileFixtures";
import { PLAYLISTS_CHANGED } from "../serverReasons";
import { randomAnswer } from "../randomAnswer";
import { VERSION_ANSWER } from "../versionAnswer";
import {
  buttonIn,
  buttonsIn,
  chooseProfile,
  click,
  closeNotices,
  contextMenuShown,
  copiedBy,
  dialogWith,
  FakeServer,
  findDialog,
  flush,
  json,
  keepPresets,
  latestStream,
  menuItemIn,
  menuLabels,
  openNotices,
  panelElement,
  setViewport,
  status,
  mountWithServices,
  pageReady,
  pointerDown,
  pointerMove,
  pointerUp,
  popupsShown,
  resetPage,
  rightClick,
  settle,
  stubLayoutSize,
  stubRowLayout
} from "./pageHarness";

beforeEach(() => {
  resetPage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function item(index: number) {
  return {
    id: `C:\\media\\clip ${index}.mp4`,
    itemId: `item-${index}`,
    fileName: `clip ${index}.mp4`,
    mediaType: "video" as const,
    durationSeconds: 60,
    isFavorite: false,
    isBlacklisted: false,
    rating: null,
    resumePosition: null
  };
}

const ROAD: FakePlaylist = { id: "road", name: "Road", filterPresetId: null, itemIds: ["item-1", "item-2", "item-1"] };
const TRIP: FakePlaylist = { id: "trip", name: "Trip", filterPresetId: null, itemIds: ["item-3"] };
/** A phone's portrait viewport, where the panel covers the player. */
const OVERLAY_VIEWPORT = { width: 600, height: 800 };

const FAVORITES_PRESET = { id: "preset-favorites", kind: "filter" as const, name: "Favorites", filterState: { favoritesMode: "only" } };

interface PlaylistsPage {
  services: AppServices;
  server: FakeServer;
  fake: FakePlaylists;
}

interface MountOptions {
  /** The queue's items, by index, none played. */
  queue?: number[];
  /** The entry playing, by its place in the queue, or none. */
  playing?: number | null;
  hiddenItems?: Record<string, string[]>;
  setup?: (server: FakeServer) => void;
  /** Whether it opens the Queue tab, which asks for the playlist list; true unless given. */
  openQueueTab?: boolean;
}

/** Serves `profiles`, and the tag catalog a profile switch reads, as empty. */
function serveProfiles(server: FakeServer, profiles: Profile[]): void {
  server.on("GET", "/api/profiles", () => json(profileList(profiles)));
  server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
}

/** Mounts a connected page whose server keeps `playlists`, with a queue, and opens the Queue tab. */
async function mountPlaylists(
  playlists: FakePlaylist[],
  { queue = [], playing = null, hiddenItems = {}, setup = () => {}, openQueueTab = true }: MountOptions = {}
): Promise<PlaylistsPage> {
  stubLayoutSize(800, 600);
  const items = Array.from({ length: 6 }, (_, index) => item(index + 1));
  const server = new FakeServer().startsSessionsFor(...items);
  const fake = keepPlaylists(server, playlists, hiddenItems);
  setup(server);
  const services = await mountWithServices(server, { connect: true });
  await pageReady(server);
  if (queue.length > 0) {
    services.store.restoreQueue(
      queue.map((index) => ({ item: item(index), thumbnailVersion: null })),
      -1,
      0
    );
  }
  if (playing !== null) {
    services.player.playEntry(services.store.queue.peek()[playing]!.key);
    await flush();
  }
  if (openQueueTab) {
    await click(document.getElementById("right-panel-btn")!);
    await click(document.getElementById("panel-tab-queue")!);
    await waitFor(() => expect(server.requests("GET", "/api/playlists").length).toBeGreaterThan(0));
    await settle();
  }
  return { services, server, fake };
}

function heading(): string {
  return document.getElementById("queue-tab-heading")!.textContent ?? "";
}

function subtab(label: string): HTMLElement {
  return within(document.getElementById("queue-tab")!).getByRole("tab", { name: label });
}

async function showPlaylists(): Promise<void> {
  await click(subtab("Playlists"));
}

function queued(services: AppServices): string[] {
  return services.store.queue.peek().map((entry) => entry.item.itemId);
}

/** Adds the items `indexes` to the queue's end. */
async function addItems(services: AppServices, ...indexes: number[]): Promise<void> {
  services.store.addToQueue(indexes.map((index) => ({ item: item(index), thumbnailVersion: null })), "end");
  await flush();
}

/** Adds the items `indexes` to the queue's end as picks, as picking ahead does. */
async function addPicks(services: AppServices, ...indexes: number[]): Promise<void> {
  services.store.addPicks(indexes.map((index) => ({ item: item(index), thumbnailVersion: null })));
  await flush();
}

function playlistRows(): string[] {
  return Array.from(document.querySelectorAll("#queue-playlists .saved-row .saved-name")).map((name) => name.textContent ?? "");
}

function playlistRow(name: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>("#queue-playlists .saved-row")).find(
    (row) => row.querySelector(".saved-name")?.textContent === name
  );
  if (!found) {
    throw new Error(`No playlist row named ${name}.`);
  }
  return found;
}

function rowButton(name: string, label: string): HTMLButtonElement {
  return within(playlistRow(name)).getByRole("button", { name: label }) as HTMLButtonElement;
}

async function rowMenu(name: string): Promise<HTMLElement> {
  rightClick(playlistRow(name).querySelector(".saved-name")!);
  await settle();
  return contextMenuShown()!;
}

async function pick(name: string, label: string): Promise<void> {
  await click(menuItemIn(await rowMenu(name), label));
}

function byId<T extends HTMLElement = HTMLButtonElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** What Choose Playlist's box shows: the option chosen, or nothing. */
function choiceShown(): string {
  const select = byId<HTMLSelectElement>("queue-tab-playlist-select");
  return select.selectedIndex < 0 ? "" : (select.options[select.selectedIndex]!.textContent ?? "");
}

async function choosePlaylist(id: string): Promise<void> {
  fireEvent.change(byId<HTMLSelectElement>("queue-tab-playlist-select"), { target: { value: id } });
  await flush();
}

async function typeName(text: string): Promise<void> {
  fireEvent.input(byId<HTMLInputElement>("queue-new-playlist-name"), { target: { value: text } });
  await flush();
}

async function answer(message: string, label: string): Promise<void> {
  await waitFor(() => expect(findDialog(message)).not.toBeNull());
  await click(buttonIn(dialogWith(message), label));
  await settle();
}

const addedToQueue = (count: number) => ADD_TO_QUEUE.done(countText(count, "file"));

describe("the Queue tab's heading", () => {
  it("reads Unsaved with no playlist loaded, names the playlist played, and stars it once the queue changes, on both subtabs", async () => {
    const { services } = await mountPlaylists([ROAD, TRIP]);
    expect(heading()).toBe("Playlist: Unsaved");
    expect(subtab("Queue").getAttribute("aria-selected")).toBe("true");

    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]));
    expect(heading()).toBe("Playlist: Road");

    services.store.addToQueue([{ item: item(4), thumbnailVersion: null }], "end");
    await flush();
    expect(heading()).toBe("Playlist: Road*");
    await click(subtab("Queue"));
    expect(heading()).toBe("Playlist: Road*");
  });

  it("shows the queue's grid and its bar only on the Queue subtab, and opens again on the subtab it last showed", async () => {
    await mountPlaylists([ROAD]);
    expect(document.getElementById("queue-grid")!.closest("[hidden]")).toBeNull();
    expect(document.getElementById("queue-selection-bar")).not.toBeNull();

    await showPlaylists();
    expect(document.getElementById("queue-grid")!.closest("[hidden]")).not.toBeNull();
    expect(document.getElementById("queue-selection-bar")).toBeNull();
    expect(playlistRows()).toEqual(["Road"]);

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect(subtab("Playlists").getAttribute("aria-selected")).toBe("true");
  });

  it("brings the loaded playlist and its star back after a reload", async () => {
    const first = await mountPlaylists([ROAD]);
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));
    first.services.store.addToQueue([{ item: item(4), thumbnailVersion: null }], "end");
    first.services.reloadPlace.keep();

    resetPageKeepingSession();
    const second = await mountPlaylists([ROAD]);
    await waitFor(() => expect(queued(second.services)).toEqual(["item-1", "item-2", "item-1", "item-4"]));
    await waitFor(() => expect(heading()).toBe("Playlist: Road*"));
  });

  it("leaves the queue as it is, starred, when another device changes the loaded playlist, and goes to Unsaved once it's deleted", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP]);
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));

    fake.list = [{ ...ROAD, itemIds: ["item-2"] }, TRIP];
    latestStream().emit("playlistCatalogChanged", 900, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(heading()).toBe("Playlist: Road*"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]);
    expect(popupsShown()).toContain(playlistChangesPopup([{ name: "Road", kind: "updated" }])!.text);

    fake.list = [TRIP];
    latestStream().emit("playlistCatalogChanged", 901, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(heading()).toBe("Playlist: Unsaved"));
    expect(services.store.loadedPlaylistId.peek()).toBeNull();
    expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]);
  });
});

describe("the loaded playlist once the profile hides it", () => {
  it("reads Unsaved, Save Playlist opening on a new playlist, and names the playlist again once the profile shows it", async () => {
    const { services, server } = await mountPlaylists([ROAD], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await chooseProfile(KIDS_PROFILE.name);
    await showPlaylists();
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(KIDS_PROFILE.id));
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));

    // Another device's edit of the active profile hides it, and the list is read again.
    const reads = server.requests("GET", "/api/playlists").length;
    latestStream().emit("profilesChanged", 970, { ...profileList([MAIN_PROFILE, { ...KIDS_PROFILE, hiddenPlaylistIds: ["road"] }]), clientId: "another-client" });
    await waitFor(() => expect(server.requests("GET", "/api/playlists").length).toBeGreaterThan(reads));
    await settle();
    expect(playlistRows()).toEqual([]);
    expect([heading(), services.store.loadedPlaylistId.peek()]).toEqual(["Playlist: Unsaved", "road"]);
    await click(subtab("Queue"));
    await click(byId("queue-save-playlist-btn"));
    expect(byId<HTMLSelectElement>("queue-playlist-save-target").value).toBe("");
    await click(buttonIn(findDialog("Save Playlist")!, "Cancel"));

    latestStream().emit("profilesChanged", 971, { ...profileList([MAIN_PROFILE, KIDS_PROFILE]), clientId: "another-client" });
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));
  });
});

describe("a profile switch", () => {
  it("stops playback and empties the queue, leaving no playlist loaded, asking nothing while the queue is the loaded playlist unchanged", async () => {
    const { services } = await mountPlaylists([ROAD], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]) });
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));
    expect(services.store.current.peek()?.itemId).toBe("item-1");

    // To a profile that shows everything too.
    await chooseProfile(TRAVEL_PROFILE.name);
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(TRAVEL_PROFILE.id));
    expect([services.store.current.peek(), queued(services), services.store.loadedPlaylistId.peek(), heading()]).toEqual([null, [], null, "Playlist: Unsaved"]);
  });

  it("asks Clear queue's question while files that haven't played would go, and asks nothing once none would", async () => {
    const { services } = await mountPlaylists([ROAD], { queue: [1, 2, 3], setup: (server) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]) });

    await chooseProfile(TRAVEL_PROFILE.name);
    await answer(clearQueueQuestion(3), "Clear");
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(TRAVEL_PROFILE.id));
    expect(queued(services)).toEqual([]);

    // Only the playing file would go.
    await addItems(services, 4);
    services.player.playEntry(services.store.queue.peek()[0]!.key);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-4"));
    await chooseProfile(MAIN_PROFILE.name);
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(MAIN_PROFILE.id));
    expect([findDialog(clearQueueQuestion(1)), services.store.current.peek(), queued(services)]).toEqual([null, null, []]);
  });

  it("asks nothing while only picks follow the playing file", async () => {
    const { services } = await mountPlaylists([ROAD], { queue: [1], playing: 0, setup: (server) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]) });
    await addPicks(services, 2, 3);

    await chooseProfile(TRAVEL_PROFILE.name);
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(TRAVEL_PROFILE.id));
    expect([findDialog(clearQueueQuestion(2)), queued(services)]).toEqual([null, []]);
  });

  it("asks nothing after a reload while the queue is the loaded playlist unchanged, though the Queue tab hasn't opened", async () => {
    const setup = (server: FakeServer) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]);
    const first = await mountPlaylists([ROAD], { setup });
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));
    first.services.reloadPlace.keep();

    resetPageKeepingSession();
    const { services } = await mountPlaylists([ROAD], { setup, openQueueTab: false });
    await waitFor(() => expect(services.store.loadedPlaylistId.peek()).toBe("road"));
    // The playlist brought back asks for the list, which tells the queue holds it.
    await waitFor(() => expect(services.playlists.queueSaved()).toBe(true));
    await chooseProfile(TRAVEL_PROFILE.name);
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(TRAVEL_PROFILE.id));
    expect(queued(services)).toEqual([]);
  });

  it("keeps the profile, the queue, and what plays on Cancel", async () => {
    const { services, server } = await mountPlaylists([ROAD], { queue: [1, 2, 3], playing: 0, setup: (server) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]) });

    await chooseProfile(TRAVEL_PROFILE.name);
    await answer(clearQueueQuestion(2), "Cancel");
    expect([services.store.activeProfileId.peek(), document.getElementById("profile-btn")!.title]).toEqual([MAIN_PROFILE.id, `Profile: ${MAIN_PROFILE.name}`]);
    expect([queued(services), services.store.current.peek()?.itemId]).toEqual([["item-1", "item-2", "item-3"], "item-1"]);
    expect(server.requests("GET", `/api/profiles/${TRAVEL_PROFILE.id}/state`)).toEqual([]);
  });

  it("keeps the tab's unsaved changes, the queue, and the profile on Cancel after Discard changes? is answered", async () => {
    const setup = (server: FakeServer) => {
      serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]);
      server.on("GET", "/api/sources", () => json([]));
    };
    const { services } = await mountPlaylists([ROAD], { queue: [1, 2, 3], setup });
    await click(document.getElementById("panel-tab-filter")!);
    await waitFor(() => expect(document.getElementById("filter-fav")).not.toBeNull());
    await click(document.getElementById("filter-fav")!);

    await chooseProfile(TRAVEL_PROFILE.name);
    await answer(DISCARD_CHANGES.message, DISCARD_CHANGES.confirmLabel!);
    await answer(clearQueueQuestion(3), "Cancel");
    expect([services.store.activeProfileId.peek(), queued(services)]).toEqual([MAIN_PROFILE.id, ["item-1", "item-2", "item-3"]]);
    expect((document.getElementById("filter-fav") as HTMLInputElement).checked).toBe(true);
  });

  it("drops a switch still waiting for its profile's values as another is chosen, so Cancel on that one's question keeps everything", async () => {
    const { services, server } = await mountPlaylists([ROAD], { queue: [1, 2, 3], setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE, TRAVEL_PROFILE]) });
    const release = server.hold("GET", `/api/profiles/${TRAVEL_PROFILE.id}/state`);
    await chooseProfile(TRAVEL_PROFILE.name);
    await answer(clearQueueQuestion(3), "Clear");

    await chooseProfile(KIDS_PROFILE.name);
    await answer(clearQueueQuestion(3), "Cancel");
    release();
    await settle();
    expect([services.store.activeProfileId.peek(), queued(services)]).toEqual([MAIN_PROFILE.id, ["item-1", "item-2", "item-3"]]);
  });

  it("drops a random pick still waiting with nothing playing yet, so it plays nothing chosen for the profile left", async () => {
    const { services, server } = await mountPlaylists([ROAD], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, TRAVEL_PROFILE]) });
    server.on("POST", "/api/random", () => randomAnswer(item(5)));
    const release = server.hold("POST", "/api/random");
    await click(byId("play-btn"));

    await chooseProfile(TRAVEL_PROFILE.name);
    await waitFor(() => expect(services.store.activeProfileId.peek()).toBe(TRAVEL_PROFILE.id));
    release();
    await settle();
    expect([services.store.current.peek(), queued(services)]).toEqual([null, []]);
  });
});

/** Clears the page as `resetPage` does, but keeps the tab's session storage, as a reload in the same tab does. */
function resetPageKeepingSession(): void {
  const kept = Object.entries(sessionStorage);
  resetPage();
  for (const [key, value] of kept) {
    sessionStorage.setItem(key, value);
  }
}

describe("the Playlists subtab", () => {
  it("creates a playlist from the queue with the Library's filter preset, disabled while the queue is empty, and the heading names it", async () => {
    const { services, fake } = await mountPlaylists([ROAD], { setup: (server) => keepPresets([FAVORITES_PRESET], server) });
    await showPlaylists();
    await typeName("Evening");
    expect(byId("queue-add-playlist-btn").disabled).toBe(true);
    expect(byId("queue-add-playlist-btn").title).toBe(QUEUE_EMPTY);

    services.store.addToQueue([2, 5].map((index) => ({ item: item(index), thumbnailVersion: null })), "end");
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    services.store.pickHeaderPreset("preset-favorites");
    await flush();
    await click(byId("queue-add-playlist-btn"));

    await waitFor(() => expect(fake.summaries()).toEqual(["add Evening item-2,item-5"]));
    expect(fake.list.at(-1)!.filterPresetId).toBe("preset-favorites");
    await waitFor(() => expect(playlistRows()).toEqual(["Road", "Evening"]));
    expect(heading()).toBe("Playlist: Evening");
    expect(byId<HTMLInputElement>("queue-new-playlist-name").value).toBe("");
  });

  it("flags a name another playlist has, a hidden one's saying so, and reserves no other name", async () => {
    const hidden = { ...KIDS_PROFILE, hiddenPlaylistIds: ["trip"] };
    const { services } = await mountPlaylists([ROAD, TRIP], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, hidden]) });
    await chooseProfile(KIDS_PROFILE.name);
    await showPlaylists();
    await waitFor(() => expect(playlistRows()).toEqual(["Road"]));
    await addItems(services, 1);
    const problem = () => [services.playlists.newNameProblem.peek()?.message ?? null, byId("queue-add-playlist-btn").disabled];
    const shownText = () => document.getElementById("queue-playlists")!.textContent;

    await typeName("road");
    expect(problem()).toEqual([PLAYLIST_NAME_WORDS.taken, true]);
    expect(shownText()).toContain(PLAYLIST_NAME_WORDS.taken);

    await typeName("TRIP");
    expect(problem()).toEqual([PLAYLIST_NAME_WORDS.takenByHidden, true]);
    expect(shownText()).toContain(PLAYLIST_NAME_WORDS.takenByHidden);

    await typeName("Default");
    expect(problem()).toEqual([null, false]);
  });

  it("Choose Playlist is disabled with None to choose in its box with no playlists, and shows Choose a playlist there with none chosen", async () => {
    const { fake } = await mountPlaylists([]);
    await showPlaylists();
    const select = byId<HTMLSelectElement>("queue-tab-playlist-select");
    expect([choiceShown(), select.disabled]).toEqual([NO_PLAYLISTS_TO_CHOOSE, true]);

    fake.list = [ROAD, TRIP];
    latestStream().emit("playlistCatalogChanged", 970, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(playlistRows()).toEqual(["Road", "Trip"]));
    expect([choiceShown(), select.disabled]).toEqual([CHOOSE_PLAYLIST_PLACEHOLDER, false]);
  });

  it("Choose Playlist's box says the list is loading, or failed, until the list has loaded, and only then None to choose", async () => {
    let release = () => {};
    const { server } = await mountPlaylists([], { setup: (server) => (release = server.hold("GET", "/api/playlists")) });
    await showPlaylists();
    const select = byId<HTMLSelectElement>("queue-tab-playlist-select");
    expect([choiceShown(), select.disabled]).toEqual([LIST_LOADING_TEXT, true]);

    server.on("GET", "/api/playlists", () => status(500));
    release();
    await waitFor(() => expect(choiceShown()).toBe(PLAYLISTS_LOAD_FAILED));
    expect(select.disabled).toBe(true);

    server.on("GET", "/api/playlists", () => json([]));
    latestStream().emit("playlistCatalogChanged", 970, { playlistId: null, clientId: "another-client" });
    await waitFor(() => expect(choiceShown()).toBe(NO_PLAYLISTS_TO_CHOOSE));
  });

  it("Choose Playlist starts on the loaded playlist as the subtab shows, and Load stops what plays and puts the playlist chosen in the queue, not started, the overlay staying open", async () => {
    setViewport(OVERLAY_VIEWPORT);
    const { services } = await mountPlaylists([ROAD, TRIP], { queue: [5], playing: 0 });
    await showPlaylists();
    expect(byId<HTMLSelectElement>("queue-tab-playlist-select").value).toBe("");
    expect(byId("queue-load-playlist-btn").disabled).toBe(true);
    expect(byId("queue-load-playlist-btn").title).toBe(CHOOSE_PLAYLIST_FIRST);

    await choosePlaylist("trip");
    await click(byId("queue-load-playlist-btn"));
    await waitFor(() => expect(queued(services)).toEqual(["item-3"]));
    expect([services.store.current.peek(), services.store.queueIndex.peek(), heading()]).toEqual([null, -1, "Playlist: Trip"]);
    expect([services.panel.mode.peek(), panelElement("queue").hidden]).toEqual(["overlay", false]);

    // Play starts the playlist's first file.
    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-3"));

    await choosePlaylist("road");
    await click(subtab("Queue"));
    await showPlaylists();
    expect(byId<HTMLSelectElement>("queue-tab-playlist-select").value).toBe("trip");
  });

  it("Update saves the queue over the playlist chosen, disabled while the playlist already has it", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP], { queue: [3] });
    await showPlaylists();
    await choosePlaylist("trip");
    expect(byId("queue-update-playlist-btn").title).toBe(holdsQueueReason("Trip"));

    services.store.addToQueue([{ item: item(4), thumbnailVersion: null }], "end");
    await flush();
    await choosePlaylist("road");
    await click(byId("queue-update-playlist-btn"));
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-3,item-4"]));
    expect(heading()).toBe("Playlist: Road");
  });

  it("Play replaces the queue and plays its first file, closing the overlay, and Add to queue adds its files at the queue's end", async () => {
    setViewport(OVERLAY_VIEWPORT);
    const { services } = await mountPlaylists([ROAD, TRIP], { queue: [5], playing: 0 });
    await showPlaylists();
    await click(rowButton("Trip", "Add to queue"));
    await waitFor(() => expect(queued(services)).toEqual(["item-5", "item-3"]));
    expect(popupsShown()).toContain(addedToQueue(1));
    expect(services.store.current.peek()?.itemId).toBe("item-5");

    await click(rowButton("Road", "Play"));
    await answer(replaceQueueQuestion(1), "Play");
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]));
    expect([services.store.current.peek()?.itemId, services.store.queueIndex.peek()]).toEqual(["item-1", 0]);
    expect([services.panel.mode.peek(), panelElement("queue").hidden]).toEqual(["overlay", true]);
  });

  it("Add to queue asks first while some of its files are already in the queue, counting each copy, and adds only the others with Add without", async () => {
    const { services } = await mountPlaylists([ROAD, TRIP], { queue: [1, 3], playing: 1 });
    await showPlaylists();

    await click(rowButton("Trip", "Add to queue"));
    await waitFor(() => expect(findDialog(duplicatesQuestion(1, 1))).not.toBeNull());
    expect(buttonsIn(dialogWith(duplicatesQuestion(1, 1)))).toEqual(new Set(["Cancel", ADD_ANYWAY]));
    await answer(duplicatesQuestion(1, 1), "Cancel");
    expect([queued(services), popupsShown()]).toEqual([["item-1", "item-3"], []]);

    // Road holds item-1 twice, and item-2 once.
    await click(rowButton("Road", "Add to queue"));
    await waitFor(() => expect(findDialog(duplicatesQuestion(2, 3))).not.toBeNull());
    expect(buttonsIn(dialogWith(duplicatesQuestion(2, 3)))).toEqual(new Set(["Cancel", ADD_ANYWAY, ADD_WITHOUT_DUPLICATES]));
    await answer(duplicatesQuestion(2, 3), ADD_WITHOUT_DUPLICATES);
    expect([queued(services), popupsShown()]).toEqual([["item-1", "item-3", "item-2"], [addedToQueue(1)]]);
    expect(services.store.current.peek()?.itemId).toBe("item-3");
  });

  it("disables Play, Load, and Add to queue for a playlist with no files the profile shows, and Add to queue for more files than fit", async () => {
    const { services } = await mountPlaylists([ROAD, { ...TRIP, itemIds: [] }]);
    await showPlaylists();
    expect([rowButton("Trip", "Play").disabled, rowButton("Trip", "Play").title]).toEqual([true, NO_SHOWN_FILES]);
    expect(rowButton("Trip", "Add to queue").title).toBe(NO_SHOWN_FILES);

    services.store.setQueueLimit(2);
    await flush();
    expect([rowButton("Road", "Add to queue").disabled, rowButton("Road", "Add to queue").title]).toEqual([true, roomReason(3, 2)]);
  });

  it("asks before Play only when unplayed entries that aren't the loaded playlist unchanged would go, and Cancel keeps the queue", async () => {
    const { services, server } = await mountPlaylists([ROAD, TRIP], { queue: [4, 5], playing: 0 });
    await showPlaylists();
    await click(rowButton("Trip", "Play"));
    await answer(replaceQueueQuestion(1), "Cancel");
    expect(queued(services)).toEqual(["item-4", "item-5"]);

    await click(rowButton("Road", "Play"));
    await answer(replaceQueueQuestion(1), "Play");
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]));

    // The queue is Road, unchanged, so nothing that isn't saved would go.
    const sessions = server.requests("POST", "/api/playback/sessions").length;
    await click(rowButton("Trip", "Play"));
    await waitFor(() => expect(queued(services)).toEqual(["item-3"]));
    expect(findDialog(replaceQueueQuestion(2))).toBeNull();
    expect(server.requests("POST", "/api/playback/sessions").length).toBeGreaterThan(sessions);
  });

  it("Play and Load ask only about files queued after the playing one, picks not counted, and the picks go with the queue", async () => {
    const { services } = await mountPlaylists([ROAD, TRIP], { queue: [4], playing: 0 });
    await addPicks(services, 5, 6);
    await showPlaylists();
    await click(rowButton("Trip", "Play"));
    await waitFor(() => expect(queued(services)).toEqual(["item-3"]));

    await addItems(services, 4);
    await addPicks(services, 5, 6);
    await choosePlaylist("road");
    await click(byId("queue-load-playlist-btn"));
    await answer(replaceQueueQuestion(1), "Load");
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]));
    expect(services.store.queuePicks.peek()).toBe(0);
  });

  it("puts a playlist's first files up to the queue's limit into the queue, says how many were left out, saves nothing, and counts it unchanged", async () => {
    const { services, fake, server } = await mountPlaylists([ROAD]);
    services.store.setQueueLimit(2);
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2"]));
    expect(popupsShown()).toContain(leftOutText(1, 2));
    expect(server.said("The queue's limit left out files of a playlist.")).toEqual([{ count: 1, limit: 2 }]);
    expect(fake.summaries()).toEqual([]);
    expect(fake.list[0]!.itemIds).toEqual(ROAD.itemIds);

    // The queue holds Road as far as it fits, so it's unchanged: no star, no Update, and Play asks nothing.
    expect(heading()).toBe("Playlist: Road");
    await choosePlaylist("road");
    expect([byId("queue-update-playlist-btn").disabled, byId("queue-update-playlist-btn").title]).toEqual([true, holdsQueueReason("Road")]);
    const sessions = server.requests("POST", "/api/playback/sessions").length;
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(server.requests("POST", "/api/playback/sessions").length).toBeGreaterThan(sessions));
    expect(findDialog(replaceQueueQuestion(1))).toBeNull();
  });

  it("applies the playlist's filter preset as it plays, or Default while the profile hides the preset or it's gone", async () => {
    const withPreset = { ...ROAD, filterPresetId: "preset-favorites" };
    const gone = { ...TRIP, filterPresetId: "preset-gone" };
    const { services } = await mountPlaylists([withPreset, gone], { setup: (server) => keepPresets([FAVORITES_PRESET], server) });
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    await showPlaylists();

    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(services.store.activePresetId.peek()).toBe("preset-favorites"));
    expect(services.store.appliedFilter.peek().favoritesMode).toBe("only");

    await click(rowButton("Trip", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Trip"));
    expect(services.store.activePresetId.peek()).toBeNull();
    expect(services.store.appliedFilter.peek().favoritesMode).not.toBe("only");
  });

  it("applies Default for a playlist whose preset the profile hides, and for one with no preset, whatever preset was applied", async () => {
    const neverPlayed = { id: "preset-never-played", kind: "filter" as const, name: "Never played", filterState: { onlyNeverPlayed: true } };
    const hiding = { ...KIDS_PROFILE, hiddenPresetIds: [FAVORITES_PRESET.id] };
    const withPreset = { ...ROAD, filterPresetId: FAVORITES_PRESET.id };
    const { services } = await mountPlaylists([withPreset, TRIP], {
      setup: (server) => {
        keepPresets([FAVORITES_PRESET, neverPlayed], server);
        serveProfiles(server, [MAIN_PROFILE, hiding]);
      }
    });
    await chooseProfile(KIDS_PROFILE.name);
    await waitFor(() => expect(services.store.shownFilterPresets.peek().map((preset) => preset.id)).toEqual([neverPlayed.id]));
    await showPlaylists();
    const applied = () => [services.store.activePresetId.peek(), services.store.appliedFilter.peek().onlyNeverPlayed];

    services.store.pickHeaderPreset(neverPlayed.id);
    await waitFor(() => expect(applied()).toEqual([neverPlayed.id, true]));
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));
    expect(applied()).toEqual([null, false]);

    services.store.pickHeaderPreset(neverPlayed.id);
    await waitFor(() => expect(applied()).toEqual([neverPlayed.id, true]));
    await click(rowButton("Trip", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Trip"));
    expect(applied()).toEqual([null, false]);
  });

  it("asks before saving over a playlist the profile doesn't fully show, naming what it drops, and Cancel saves nothing", async () => {
    const hiddenItems = { [KIDS_PROFILE.id]: ["item-2"] };
    const { fake, services } = await mountPlaylists([ROAD], { hiddenItems, setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await chooseProfile(KIDS_PROFILE.name);
    await showPlaylists();
    // The list is read again for the profile, which doesn't show one of Road's files.
    await waitFor(() => expect(services.playlists.list.peek()[0]!.hiddenItemCount).toBe(1));
    await addItems(services, 4);

    await pick("Road", "Update from queue");
    await answer(dropsHiddenQuestion("Road", 1), "Cancel");
    expect(fake.summaries()).toEqual([]);

    await pick("Road", "Update from queue");
    await answer(dropsHiddenQuestion("Road", 1), "Save");
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-4"]));
  });

  it("a row's menu offers Play, Add to queue, Update from queue while the playlist doesn't hold the queue, Remove duplicates… while it holds a file twice, Edit…, Copy name, and Delete…", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP], { queue: [3] });
    await showPlaylists();
    expect(menuLabels(await rowMenu("Road"))).toEqual(new Set(["Play", "Add to queue", "Update from queue", REMOVE_DUPLICATES.label, "Edit…", "Copy name", "Delete…"]));
    expect(await copiedBy("Copy name")).toEqual(["Road"]);
    expect(menuLabels(await rowMenu("Trip"))).toEqual(new Set(["Play", "Add to queue", "Edit…", "Copy name", "Delete…"]));
    fireEvent.keyDown(document, { key: "Escape" });

    await pick("Road", "Update from queue");
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-3"]));
    expect(services.store.loadedPlaylistId.peek()).toBe("road");
  });

  it("Remove duplicates… asks first how many, saves the playlist with each file's first copy, and stars the loaded playlist while the queue still holds the copies", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP]);
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));

    await pick("Road", REMOVE_DUPLICATES.label);
    await answer(removePlaylistDuplicatesQuestion("Road", 1, 0), "Cancel");
    expect(fake.summaries()).toEqual([]);

    await pick("Road", REMOVE_DUPLICATES.label);
    await answer(removePlaylistDuplicatesQuestion("Road", 1, 0), "Remove");
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-1,item-2"]));
    expect([heading(), queued(services)]).toEqual(["Playlist: Road*", ["item-1", "item-2", "item-1"]]);
    expect(menuLabels(await rowMenu("Road"))).not.toContain(REMOVE_DUPLICATES.label);
  });

  it("Remove duplicates… counts only the files the profile shows, offered only while they hold one twice, and names the hidden ones the save drops", async () => {
    const hiddenItems = { [KIDS_PROFILE.id]: ["item-2"] };
    // Late's only copies are of a file the profile hides.
    const late: FakePlaylist = { id: "late", name: "Late", filterPresetId: null, itemIds: ["item-2", "item-3", "item-2"] };
    const { fake, services } = await mountPlaylists([ROAD, late], { hiddenItems, setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await chooseProfile(KIDS_PROFILE.name);
    await showPlaylists();
    await waitFor(() => expect(services.playlists.list.peek()[1]!.hiddenItemCount).toBe(2));
    expect(menuLabels(await rowMenu("Late"))).not.toContain(REMOVE_DUPLICATES.label);
    fireEvent.keyDown(document, { key: "Escape" });

    await pick("Road", REMOVE_DUPLICATES.label);
    await answer(removePlaylistDuplicatesQuestion("Road", 1, 1), "Remove");
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-1"]));
  });

  it("Delete… asks first, deletes, and leaves the queue with the heading on Unsaved when it was the loaded playlist", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP]);
    await showPlaylists();
    await click(rowButton("Road", "Play"));
    await waitFor(() => expect(heading()).toBe("Playlist: Road"));

    await pick("Road", "Delete…");
    await answer('Delete playlist "Road"?', "Delete");
    await waitFor(() => expect(fake.summaries()).toEqual(["delete road"]));
    expect(playlistRows()).toEqual(["Trip"]);
    expect(heading()).toBe("Playlist: Unsaved");
    expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]);
  });

  it("Edit Playlist saves the name, the filter preset, and Show in, each only when it changed, keeping the dialog open after a failure", async () => {
    const setup = (server: FakeServer) => {
      keepPresets([FAVORITES_PRESET], server);
      serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]);
    };
    const { services, fake } = await mountPlaylists([ROAD, { ...TRIP, filterPresetId: "preset-gone" }], { setup });
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    await showPlaylists();
    await pick("Road", "Edit…");
    const nameField = byId<HTMLInputElement>("queue-playlist-edit-name");
    expect(nameField.value).toBe("Road");
    fireEvent.input(nameField, { target: { value: "Road trip" } });
    fireEvent.change(byId<HTMLSelectElement>("queue-playlist-edit-preset"), { target: { value: "preset-favorites" } });
    await flush();
    const dialog = nameField.closest("dialog")!;
    await click(within(dialog).getByRole("checkbox", { name: /Kids$/ }));

    fake.writeFailure = { status: 500, error: "The catalog didn't take it." };
    await click(byId("queue-playlist-edit-save-btn"));
    await waitFor(() => expect(fake.summaries()).toEqual(["rename road Road trip (500)"]));
    expect(byId<HTMLInputElement>("queue-playlist-edit-name").value).toBe("Road trip");

    fake.writeFailure = null;
    await click(byId("queue-playlist-edit-save-btn"));
    await waitFor(() => expect(byId("queue-playlist-edit-name")).toBeNull());
    expect(fake.summaries().slice(1)).toEqual(["rename road Road trip", "update road preset preset-favorites", "visibility road none later"]);
    expect(playlistRows()).toEqual(["Road trip", "Trip"]);

    // A preset that's gone shows as Default, and a rename alone keeps it the playlist's.
    await pick("Trip", "Edit…");
    expect(byId<HTMLSelectElement>("queue-playlist-edit-preset").value).toBe("");
    fireEvent.input(byId<HTMLInputElement>("queue-playlist-edit-name"), { target: { value: "Trips" } });
    await flush();
    await click(byId("queue-playlist-edit-save-btn"));
    await waitFor(() => expect(fake.summaries().slice(4)).toEqual(["rename trip Trips"]));
    expect(fake.list[1]!.filterPresetId).toBe("preset-gone");
  });

  it("a drag saves the new order at once, keeping a playlist the profile hides in its place", async () => {
    const hidden = { ...KIDS_PROFILE, hiddenPlaylistIds: ["trip"] };
    const evening: FakePlaylist = { id: "evening", name: "Evening", filterPresetId: null, itemIds: ["item-4"] };
    const { fake } = await mountPlaylists([ROAD, TRIP, evening], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, hidden]) });
    await chooseProfile(KIDS_PROFILE.name);
    await showPlaylists();
    await waitFor(() => expect(playlistRows()).toEqual(["Road", "Evening"]));

    stubRowLayout("#queue-playlists .saved-row", () => 40);
    pointerDown(within(playlistRow("Evening")).getByRole("button", { name: "Reorder Evening" }), 60);
    await pointerMove(50);
    await pointerMove(10);
    await pointerUp();

    await waitFor(() => expect(fake.summaries()).toEqual(["reorder evening,road,trip"]));
    expect(playlistRows()).toEqual(["Evening", "Road"]);
  });

  it("a drag the server refuses says why and reads the list back in the server's order", async () => {
    const evening: FakePlaylist = { id: "evening", name: "Evening", filterPresetId: null, itemIds: ["item-4"] };
    const { fake } = await mountPlaylists([ROAD, TRIP]);
    await showPlaylists();
    await waitFor(() => expect(playlistRows()).toEqual(["Road", "Trip"]));
    // Another device added one meanwhile, so the order sent doesn't name every playlist.
    fake.list = [ROAD, TRIP, evening];
    fake.writeFailure = { status: 409, error: PLAYLISTS_CHANGED };

    stubRowLayout("#queue-playlists .saved-row", () => 40);
    pointerDown(within(playlistRow("Trip")).getByRole("button", { name: "Reorder Trip" }), 60);
    await pointerMove(50);
    await pointerMove(10);
    await pointerUp();

    await waitFor(() => expect(fake.summaries()).toEqual(["reorder trip,road (409)"]));
    await waitFor(() => expect(playlistRows()).toEqual(["Road", "Trip", "Evening"]));
    expect(openNotices()).toEqual([expect.stringContaining(PLAYLISTS_CHANGED)]);
  });

  it("reads the list again, as the profile shows it, on a profile switch, profilesChanged, the source events, and items leaving the library", async () => {
    const { server } = await mountPlaylists([ROAD], { setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await showPlaylists();
    const reads = () => server.requests("GET", "/api/playlists");
    const source = { id: "s1", displayName: "Videos", rootPath: "/videos", isEnabled: true };
    let revision = 950;
    for (const [event, payload] of [
      ["profilesChanged", profileList([MAIN_PROFILE, KIDS_PROFILE])],
      ["sourceAdded", { source }],
      ["sourceUpdated", { source }],
      ["sourceStateChanged", { sourceId: "s1", isEnabled: false }],
      ["sourceRemoved", { sourceId: "s1" }],
      ["itemsRemoved", { itemIds: ["item-2"] }]
    ] as const) {
      const count = reads().length;
      latestStream().emit(event, revision++, payload);
      await waitFor(() => expect(reads().length).toBe(count + 1));
    }

    const count = reads().length;
    await chooseProfile(KIDS_PROFILE.name);
    await waitFor(() => expect(reads().length).toBe(count + 1));
    expect(new URL(reads().at(-1)!.url).searchParams.get("profileId")).toBe(KIDS_PROFILE.id);
  });

  it("pops up another device's changes, counting several, and nothing for this device's own or after a resync", async () => {
    const evening: FakePlaylist = { id: "evening", name: "Evening", filterPresetId: null, itemIds: ["item-4"] };
    const { services, fake } = await mountPlaylists([ROAD, TRIP]);
    await showPlaylists();

    fake.list = [{ ...ROAD, name: "Road trip" }, TRIP, evening];
    latestStream().emit("playlistCatalogChanged", 960, { playlistId: "road", clientId: "another-client" });
    latestStream().emit("playlistCatalogChanged", 961, { playlistId: "evening", clientId: "another-client" });
    const both = playlistChangesPopup([
      { name: "Road", kind: "renamed", to: "Road trip" },
      { name: "Evening", kind: "added" }
    ])!.text;
    await waitFor(() => expect(popupsShown()).toContain(both));

    fake.list = [{ ...ROAD, name: "Road trip" }, { ...TRIP, name: "Trips" }, evening];
    latestStream().emit("playlistCatalogChanged", 962, { playlistId: "trip", clientId: services.store.identity.clientId });
    await waitFor(() => expect(playlistRows()).toEqual(["Road trip", "Trips", "Evening"]));

    fake.list = [{ ...ROAD, name: "Road trip" }, { ...TRIP, name: "Trips" }];
    latestStream().emit("playlistCatalogChanged", 963, { playlistId: "evening", clientId: "another-client" });
    latestStream().emit("resyncRequired", 964, { reason: "gap" });
    await waitFor(() => expect(playlistRows()).toEqual(["Road trip", "Trips"]));
    await settle();
    expect(popupsShown().filter((text) => text.includes("Trip") || text.includes("Evening"))).toEqual([]);
  });

  it("says the server runs without a library in Manage Playlists, reading nothing, and lists the playlists once it has one", async () => {
    stubLayoutSize(800, 600);
    const server = new FakeServer();
    keepPlaylists(server, [ROAD]);
    let library = "damaged";
    server.on("GET", "/api/version", () =>
      json({ ...VERSION_ANSWER, libraryState: library, libraryMessage: library === "ready" ? null : "The library is damaged." })
    );
    const services = await mountWithServices(server, { connect: true });
    await waitFor(() => expect(services.store.noLibrary.peek()).toBe(true));
    await click(document.getElementById("right-panel-btn")!);
    await click(document.getElementById("panel-tab-queue")!);
    await showPlaylists();
    expect(document.getElementById("queue-playlists")!.textContent).toContain(NO_LIBRARY_TEXT);
    expect(server.requests("GET", "/api/playlists")).toHaveLength(0);

    library = "ready";
    latestStream().open();
    await waitFor(() => expect(playlistRows()).toEqual(["Road"]));
  });
});

describe("the Queue subtab's Discard changes and Save playlist", () => {
  const discardButton = () => byId("queue-discard-btn");
  const saveButton = () => byId("queue-save-playlist-btn");
  /** Save playlist's look: orange, and its dot showing. */
  const saveLook = () => [saveButton().classList.contains("has-pending"), !saveButton().querySelector<HTMLElement>(".unsaved-dot")!.hidden];
  const state = (button: HTMLButtonElement) => [button.disabled, button.title];
  const saveDialog = () => findDialog("Save Playlist");

  /** Plays the playlist `name` from its row, answering Play when it asks about `unplayed` entries, and goes back to the Queue subtab. */
  async function playFromRow(name: string, unplayed = 0): Promise<void> {
    await showPlaylists();
    await click(rowButton(name, "Play"));
    if (unplayed > 0) {
      await answer(replaceQueueQuestion(unplayed), "Play");
    }
    await waitFor(() => expect(heading()).toBe(`Playlist: ${name}`));
    await click(subtab("Queue"));
  }

  async function chooseIn(id: string, value: string): Promise<void> {
    fireEvent.change(byId<HTMLSelectElement>(id), { target: { value } });
    await flush();
  }

  async function clearQueue(): Promise<void> {
    await click(byId("queue-actions"));
    await click(menuItemIn(byId<HTMLElement>("queue-actions-menu"), "Clear queue"));
  }

  it("are disabled with why, and Save playlist is orange with its dot only while the heading is starred", async () => {
    const { services, fake } = await mountPlaylists([ROAD]);
    expect([state(discardButton()), state(saveButton())]).toEqual([
      [true, NO_PLAYLIST_LOADED],
      [true, QUEUE_EMPTY]
    ]);

    // A queue that isn't a playlist saves, but holds no changes.
    await addItems(services, 4);
    expect([state(discardButton()), saveButton().disabled, saveLook()]).toEqual([[true, NO_PLAYLIST_LOADED], false, [false, false]]);

    await playFromRow("Road", 1);
    expect([state(discardButton()), state(saveButton()), saveLook()]).toEqual([
      [true, QUEUE_UNCHANGED],
      [true, holdsQueueReason("Road")],
      [false, false]
    ]);

    await addItems(services, 5);
    expect(heading()).toBe("Playlist: Road*");
    expect([discardButton().disabled, saveButton().disabled, saveLook()]).toEqual([false, false, [true, true]]);

    // Another device empties it of every file the profile shows.
    fake.list = [{ ...ROAD, itemIds: [] }];
    latestStream().emit("playlistCatalogChanged", 900, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(state(discardButton())).toEqual([true, NO_SHOWN_FILES]));
  });

  it("leave picks out: picks after the loaded playlist neither star the heading nor turn Save playlist orange, and Update saves the queue without them", async () => {
    const { services, fake } = await mountPlaylists([ROAD, TRIP]);
    await playFromRow("Road");
    await addPicks(services, 4, 5);
    expect([heading(), state(discardButton()), state(saveButton()), saveLook()]).toEqual([
      "Playlist: Road",
      [true, QUEUE_UNCHANGED],
      [true, holdsQueueReason("Road")],
      [false, false]
    ]);

    await addItems(services, 6);
    expect([heading(), saveLook()]).toEqual(["Playlist: Road*", [true, true]]);
    await showPlaylists();
    await choosePlaylist("trip");
    await click(byId("queue-update-playlist-btn"));
    await waitFor(() => expect(fake.summaries()).toEqual(["update trip item-1,item-2,item-1,item-6"]));
  });

  it("Save playlist, Update, Update from queue, and creating a playlist are disabled while the queue holds only picks, saying the queue is empty", async () => {
    const { services } = await mountPlaylists([ROAD]);
    await addPicks(services, 4, 5);
    expect(state(saveButton())).toEqual([true, QUEUE_EMPTY]);

    await showPlaylists();
    await choosePlaylist("road");
    await typeName("Evening");
    expect([state(byId("queue-update-playlist-btn")), state(byId("queue-add-playlist-btn"))]).toEqual([
      [true, QUEUE_EMPTY],
      [true, QUEUE_EMPTY]
    ]);
    expect(state(menuItemIn(await rowMenu("Road"), "Update from queue"))).toEqual([true, QUEUE_EMPTY]);
  });

  it("Save playlist is disabled while the queue is the loaded playlist, even one the profile doesn't fully show, which Update still saves over", async () => {
    const hiddenItems = { [KIDS_PROFILE.id]: ["item-2"] };
    const { services } = await mountPlaylists([ROAD], { hiddenItems, setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await chooseProfile(KIDS_PROFILE.name);
    await waitFor(() => expect(services.playlists.list.peek()[0]!.hiddenItemCount).toBe(1));
    await playFromRow("Road");
    expect([state(saveButton()), saveLook()]).toEqual([[true, holdsQueueReason("Road")], [false, false]]);
    await showPlaylists();
    expect(byId("queue-update-playlist-btn").disabled).toBe(false);
  });

  it("Discard changes centers the playing tile's row again with Auto scroll on, where the playlist put back around it moved it", async () => {
    const long = (playingAt: number) => Array.from({ length: 40 }, (_, index) => (index === playingAt ? "item-6" : `item-${(index % 5) + 1}`));
    const { services, fake } = await mountPlaylists([{ ...ROAD, itemIds: long(30) }]);
    const queueGrid = () => document.getElementById("queue-grid")!;
    /**
     * Where the queue's grid centers the row of the entry at `index`, three videos to a row 149 px tall and 2 px apart, so
     * the Nth row's top is 151 × N px: the row's middle at the 600 px view's middle, rounded. Row 6: 906 + 74.5 - 300, and
     * row 10: 1,510 + 74.5 - 300.
     */
    const centered = (index: 20 | 30) => ({ 20: 681, 30: 1285 })[index];
    const asked: number[] = [];
    vi.spyOn(Element.prototype, "scrollTo").mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      const top = typeof options === "object" ? (options.top ?? 0) : 0;
      asked.push(top);
      (this as HTMLElement).scrollTop = top;
      fireEvent.scroll(this);
    });
    await playFromRow("Road");
    services.player.playEntry(services.store.queue.peek()[30]!.key);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-6"));
    await flush();
    expect(asked.at(-1)).toBe(centered(30));

    fake.list = [{ ...ROAD, itemIds: long(20) }];
    latestStream().emit("playlistCatalogChanged", 900, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(discardButton().disabled).toBe(false));
    await click(discardButton());
    await waitFor(() => expect(services.store.queueIndex.peek()).toBe(20));
    await flush();
    expect([asked.at(-1), queueGrid().querySelector(".tile-grid-scroll")!.scrollTop]).toEqual([centered(20), centered(20)]);
  });

  it("Discard changes puts the loaded playlist back as the server has it now, what's playing playing on in its place with no new session, keeping the filter", async () => {
    const { services, server, fake } = await mountPlaylists([ROAD], { setup: (server) => keepPresets([FAVORITES_PRESET], server) });
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    await playFromRow("Road");
    await click(document.getElementById("next-btn")!);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-2"));
    const playing = services.store.current.peek();
    const key = services.store.queue.peek()[1]!.key;
    services.store.removeFromQueue([services.store.queue.peek()[0]!.key]);
    await addItems(services, 4);
    services.store.pickHeaderPreset("preset-favorites");
    // Another device changes Road meanwhile.
    fake.list = [{ ...ROAD, itemIds: ["item-3", "item-2", "item-1"] }];
    latestStream().emit("playlistCatalogChanged", 900, { playlistId: "road", clientId: "another-client" });
    await waitFor(() => expect(services.playlists.loaded.peek()?.itemIds).toEqual(["item-3", "item-2", "item-1"]));
    const sessions = server.requests("POST", "/api/playback/sessions").length;

    await click(discardButton());
    await waitFor(() => expect(queued(services)).toEqual(["item-3", "item-2", "item-1"]));
    expect([services.store.queueIndex.peek(), services.store.queue.peek()[1]!.key]).toEqual([1, key]);
    expect(services.store.current.peek()).toBe(playing);
    expect(server.requests("POST", "/api/playback/sessions")).toHaveLength(sessions);
    expect([heading(), services.store.activePresetId.peek(), fake.summaries()]).toEqual(["Playlist: Road", "preset-favorites", []]);
  });

  it("Discard changes leaves nothing playing and the queue not started when the playlist doesn't hold what plays, or after Stop, cutting at the queue's limit", async () => {
    const { services } = await mountPlaylists([ROAD]);
    await playFromRow("Road");
    await addItems(services, 5);
    services.player.playEntry(services.store.queue.peek()[3]!.key);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-5"));

    await click(discardButton());
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-1"]));
    expect([services.store.current.peek(), services.store.queueIndex.peek()]).toEqual([null, -1]);
    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-1"));

    await addItems(services, 6);
    services.player.stop();
    services.store.setQueueLimit(2);
    await flush();
    await click(discardButton());
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2"]));
    expect([services.store.current.peek(), services.store.queueIndex.peek(), heading()]).toEqual([null, -1, "Playlist: Road"]);
    expect(popupsShown()).toContain(leftOutText(1, 2));
  });

  it("Save playlist saves the queue as a new playlist, named in the dialog, with the Library's filter preset or another, and the heading names it", async () => {
    const { services, fake } = await mountPlaylists([ROAD], { queue: [2, 5], setup: (server) => keepPresets([FAVORITES_PRESET], server) });
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    services.store.pickHeaderPreset("preset-favorites");
    await click(saveButton());
    expect(saveDialog()).not.toBeNull();
    expect([byId<HTMLSelectElement>("queue-playlist-save-target").value, byId<HTMLSelectElement>("queue-playlist-save-preset").value]).toEqual(["", "preset-favorites"]);
    const name = () => byId<HTMLInputElement>("queue-playlist-save-name");
    const saving = () => [services.playlists.saving.view.peek()?.flagged, byId("queue-playlist-save-btn").disabled];
    // An empty name disables Save quietly, and a taken one is flagged.
    expect(saving()).toEqual([false, true]);
    fireEvent.input(name(), { target: { value: "road" } });
    await flush();
    expect(saving()).toEqual([true, true]);

    fireEvent.input(name(), { target: { value: "Evening" } });
    await chooseIn("queue-playlist-save-preset", "");
    fireEvent.keyDown(name(), { key: "Enter" });
    await waitFor(() => expect(fake.summaries()).toEqual(["add Evening item-2,item-5"]));
    await waitFor(() => expect(saveDialog()).toBeNull());
    expect([fake.list.at(-1)!.filterPresetId, heading(), saveLook()]).toEqual([null, "Playlist: Evening", [false, false]]);
    await showPlaylists();
    expect(byId<HTMLSelectElement>("queue-tab-playlist-select").value).toBe("playlist-2");
  });

  it("Save playlist starts on the loaded playlist, saves over it or another, and sends the filter preset only when it differs from the playlist's as the profile shows it", async () => {
    const hiddenPreset = { ...TRIP, filterPresetId: "preset-hidden" };
    const { services, fake } = await mountPlaylists([ROAD, hiddenPreset], { setup: (server) => keepPresets([FAVORITES_PRESET], server) });
    await waitFor(() => expect(services.store.shownFilterPresets.peek()).toHaveLength(1));
    await playFromRow("Road");
    await addItems(services, 4);
    await click(saveButton());
    expect([byId<HTMLSelectElement>("queue-playlist-save-target").value, byId("queue-playlist-save-name")]).toEqual(["road", null]);
    await click(byId("queue-playlist-save-btn"));
    await waitFor(() => expect(saveDialog()).toBeNull());
    expect([fake.summaries(), heading()]).toEqual([["update road item-1,item-2,item-1,item-4"], "Playlist: Road"]);

    // Trip's preset, which the profile doesn't show, shows as Default, as the Library does, so it stays Trip's.
    await addItems(services, 5);
    await click(saveButton());
    await chooseIn("queue-playlist-save-target", "trip");
    await click(byId("queue-playlist-save-btn"));
    await waitFor(() => expect(saveDialog()).toBeNull());
    expect([fake.summaries().at(-1), fake.list[1]!.filterPresetId, heading()]).toEqual([
      "update trip item-1,item-2,item-1,item-4,item-5",
      "preset-hidden",
      "Playlist: Trip"
    ]);

    await addItems(services, 6);
    await click(saveButton());
    expect(byId<HTMLSelectElement>("queue-playlist-save-target").value).toBe("trip");
    await chooseIn("queue-playlist-save-preset", "preset-favorites");
    await click(byId("queue-playlist-save-btn"));
    await waitFor(() => expect(fake.summaries().at(-1)).toBe("update trip item-1,item-2,item-1,item-4,item-5,item-6 preset preset-favorites"));
    await showPlaylists();
    expect(byId<HTMLSelectElement>("queue-tab-playlist-select").value).toBe("trip");
  });

  it("Save playlist asks before saving over a playlist the profile doesn't fully show, and a failure or Cancel keeps the dialog open, holding a reload", async () => {
    const hiddenItems = { [KIDS_PROFILE.id]: ["item-2"] };
    const { services, fake } = await mountPlaylists([ROAD], { hiddenItems, setup: (server) => serveProfiles(server, [MAIN_PROFILE, KIDS_PROFILE]) });
    await chooseProfile(KIDS_PROFILE.name);
    await waitFor(() => expect(services.playlists.list.peek()[0]!.hiddenItemCount).toBe(1));
    await addItems(services, 4);
    await click(subtab("Queue"));
    await click(saveButton());
    expect(services.reloadLoses.value).toBe(true);
    await chooseIn("queue-playlist-save-target", "road");

    fake.writeFailure = { status: 500, error: "The catalog didn't take it." };
    await click(byId("queue-playlist-save-btn"));
    await answer(dropsHiddenQuestion("Road", 1), "Save");
    await waitFor(() => expect(fake.summaries()).toEqual(["update road item-4 (500)"]));
    expect(openNotices()).toEqual([expect.stringContaining("The catalog didn't take it.")]);
    expect(saveDialog()).not.toBeNull();

    fake.writeFailure = null;
    await closeNotices();
    await click(byId("queue-playlist-save-btn"));
    await answer(dropsHiddenQuestion("Road", 1), "Cancel");
    expect([fake.summaries(), saveDialog() !== null]).toEqual([["update road item-4 (500)"], true]);

    await click(byId("queue-playlist-save-btn"));
    await answer(dropsHiddenQuestion("Road", 1), "Save");
    await waitFor(() => expect(fake.summaries().at(-1)).toBe("update road item-4"));
    await waitFor(() => expect(saveDialog()).toBeNull());
    expect(services.reloadLoses.value).toBe(false);

    // A new playlist asks nothing.
    await addItems(services, 5);
    await click(saveButton());
    await chooseIn("queue-playlist-save-target", "");
    fireEvent.input(byId<HTMLInputElement>("queue-playlist-save-name"), { target: { value: "Evening" } });
    await flush();
    await click(byId("queue-playlist-save-btn"));
    await waitFor(() => expect(fake.summaries().at(-1)).toBe("add Evening item-4,item-5"));
  });

  it("Clear queue asks nothing while the queue is the loaded playlist unchanged, and asks once it differs", async () => {
    const { services } = await mountPlaylists([ROAD]);
    await playFromRow("Road");
    await clearQueue();
    await settle();
    expect([queued(services), findDialog(clearQueueQuestion(2))]).toEqual([[], null]);

    await addItems(services, 4, 5);
    await clearQueue();
    await answer(clearQueueQuestion(2), "Cancel");
    expect(queued(services)).toEqual(["item-4", "item-5"]);
  });
});

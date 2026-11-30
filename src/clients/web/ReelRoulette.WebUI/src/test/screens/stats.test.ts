// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshStatus } from "../refreshStatus";
import {
  CLEAR_EDGE_X,
  COMPATIBLE_VERSION,
  contextMenuShown,
  copiedBy,
  currentStyle,
  FakeServer,
  json,
  MAIN_PROFILE,
  menuItemIn,
  menuLabels,
  mountPage,
  movePointer,
  openNotices,
  pageReady,
  PAST_LEFT_X,
  PAST_RIGHT_X,
  popupsShown,
  pressStars,
  profileList,
  randomAnswer,
  ratingAnswer,
  ratingRequests,
  releasePointer,
  REQUIRED_CAPABILITIES,
  removeClipboard,
  resetPage,
  stubClipboard,
  stubExecCommand,
  stubLayoutSize,
  rightClick,
  settle,
  STARS_LEFT,
  starsShown,
  status,
  stubStarLayout,
  tapStars,
  TRAVEL_PROFILE,
  useStylesheet,
  xFor,
  type FetchCall,
  type MountedPage
} from "./pageHarness";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const VIDEO = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  displayName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

const PHOTO = {
  ...VIDEO,
  id: "C:\\media\\beach.jpg",
  itemId: "item-photo",
  displayName: "beach.jpg",
  mediaType: "photo",
  durationSeconds: null as unknown as number,
  mediaUrl: "/api/media/item-photo?token=t"
};

/** A random pick, which carries the video's loudness and peak when the scan measured them, and its rating. */
type PickedItem = typeof VIDEO & { integratedLoudness?: number; peakDb?: number; rating?: number };

const OTHER_VIDEO = {
  ...VIDEO,
  id: "C:\\media\\beach day.mp4",
  itemId: "item-other",
  displayName: "beach day.mp4",
  mediaUrl: "/api/media/item-other?token=t"
};

const THIRD_VIDEO = {
  ...VIDEO,
  id: "C:\\media\\forest.mp4",
  itemId: "item-third",
  displayName: "forest.mp4",
  mediaUrl: "/api/media/item-third?token=t"
};

const STATS = {
  global: {
    totalVideos: 1200,
    totalPhotos: 30,
    totalMedia: 1230,
    favorites: 4,
    blacklisted: 2,
    rated: 12,
    uniquePlayedMedia: 900,
    neverPlayedMedia: 330,
    totalPlays: 15000,
    videosWithAudio: 1100,
    videosWithoutAudio: 90,
    baselineLoudnessLufs: -20.44
  },
  sources: []
};

/** Categories in their saved order: Places, Mood, then People. "Loose" has no category. */
const CATALOG = {
  categories: [
    { id: "cat-people", name: "People", sortOrder: 2 },
    { id: "cat-places", name: "Places", sortOrder: 0 },
    { id: "cat-mood", name: "Mood", sortOrder: 1 }
  ],
  tags: [
    { name: "Bob", categoryId: "cat-people" },
    { name: "Beach", categoryId: "cat-places" },
    { name: "Calm", categoryId: "cat-mood" },
    { name: "Loose", categoryId: "" }
  ],
  tagCounts: [],
  itemCount: 0
};

/** The server's item read for `played`, as the server keeps it once this play is recorded. */
function itemRow(played: typeof VIDEO, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: played.itemId,
    sourceId: "s1",
    fileName: played.displayName,
    fullPath: played.id,
    relativePath: played.displayName,
    mediaType: 0,
    durationSeconds: 65,
    playCount: 1,
    lastPlayedUtc: new Date().toISOString(),
    isFavorite: false,
    isBlacklisted: false,
    hasAudio: true,
    integratedLoudness: -23.4,
    peakDb: -1.2,
    tags: [],
    ...fields
  };
}

interface StatsPage {
  page: MountedPage;
  server: FakeServer;
  /** The server's item reads by item id, which a test changes as the server would. */
  items: Map<string, Record<string, unknown>>;
  /** The random picks still to answer, in order; the last one repeats. */
  picks: PickedItem[];
}

/** The page loads the library stats once the server is ready, for loudness normalization's baseline. */
const BASELINE_LOADS = 1;

async function mountStats(
  options: { play?: boolean; items?: Record<string, unknown>[]; picks?: PickedItem[]; setup?: (server: FakeServer) => void } = {}
): Promise<StatsPage> {
  const server = new FakeServer();
  const items = new Map((options.items ?? [itemRow(VIDEO)]).map((row) => [String(row.id), row]));
  const picks = [...(options.picks ?? [VIDEO])];
  server.on("POST", "/api/random", () => randomAnswer(picks.length > 1 ? picks.shift()! : picks[0]!));
  server.on("GET", "/api/library/stats", () => json(STATS));
  server.on("POST", "/api/library/item", (call) => {
    const row = items.get(String(call.body?.id));
    return row ? json(row) : status(404);
  });
  server.on("POST", "/api/library/query", () => json({ items: [...items.values()], totalCount: items.size, searchBaselineCount: items.size }));
  server.on("POST", "/api/tag-editor/model", () => json(CATALOG));
  server.on("GET", "/api/sources", () => json([]));
  options.setup?.(server);
  const page = mountPage({ server });
  await pageReady(server);
  await waitFor(() => expect(server.requests("GET", "/api/library/stats")).toHaveLength(BASELINE_LOADS));
  await settle();
  if (options.play !== false) {
    await playNext(picks[0]!, "Tap to play, or open the panel to choose a preset or filter.");
  }
  return { page, server, items, picks };
}

/** Plays the next pick, from the idle prompt or the player's Next, and waits for it to load. */
async function playNext(played: typeof VIDEO, from = "Next"): Promise<void> {
  fireEvent.click(from === "Next" ? screen.getByRole("button", { name: "Next" }) : screen.getByText(from));
  await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain(played.mediaUrl.split("?")[0]));
  await settle();
}

/** Opens the panel's Stats tab from the panel button and the tab row. */
async function openStatsTab(): Promise<void> {
  fireEvent.click(document.getElementById("panel-btn")!);
  await settle();
  fireEvent.click(document.getElementById("panel-tab-stats")!);
  await settle();
}

function statsBody(): HTMLElement {
  return document.getElementById("stats-body")!;
}

function section(heading: "Current file" | "Selected file" | "Library"): HTMLElement {
  return [...statsBody().querySelectorAll<HTMLElement>(".stats-section")].find((part) => part.querySelector("h3")?.textContent === heading)!;
}

function rows(part = statsBody()): Record<string, string> {
  return Object.fromEntries([...part.querySelectorAll("dt")].map((dt) => [dt.textContent ?? "", dt.nextElementSibling?.textContent ?? ""]));
}

function cards(): Array<[string, string]> {
  return [...statsBody().querySelectorAll(".stat-card")].map((card) => [
    card.querySelector(".label")?.textContent ?? "",
    card.querySelector(".value")?.textContent ?? ""
  ]);
}

function tagChips(part = statsBody()): string[] {
  return [...part.querySelectorAll(".stats-tag")].map((chip) => chip.textContent ?? "");
}

/** Switches to the profile with `name` in the header's picker. */
async function chooseProfile(name: string): Promise<void> {
  fireEvent.click(document.getElementById("profile-btn")!);
  await settle();
  fireEvent.click(Array.from(document.querySelectorAll<HTMLElement>("#profile-picker .profile-choose")).find((row) => row.textContent?.includes(name))!);
}

function emit(page: MountedPage, eventType: string, payload: unknown): void {
  emitted += 1;
  page.stream().emit(eventType, emitted, payload);
}
let emitted = 0;

describe("Stats tab", () => {
  beforeEach(() => {
    resetPage();
  });

  it("opens from the header's file name, showing the current file", async () => {
    const { page } = await mountStats();

    fireEvent.click(document.getElementById("now-playing-name")!);
    await settle();

    expect(document.getElementById("panel")!.hidden).toBe(false);
    expect(document.getElementById("panel-tab-stats")!.getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("panel-page-stats")!.hidden).toBe(false);
    await waitFor(() => expect(rows().Plays).toBe("1"));
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("holiday clip.mp4");
    expect(section("Current file").querySelector(".stats-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(page.server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-video" }]);
  });

  it("says nothing is playing yet, and shows the library's cards, which match the stats response", async () => {
    await mountStats({ play: false });
    await openStatsTab();

    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(section("Current file").textContent).toBe("Current fileNothing is playing yet.");
    expect(ratingStars()).toBeNull();
    expect(new Set(cards())).toEqual(new Set([
      ["Videos", (1200).toLocaleString()],
      ["Photos", "30"],
      ["Total media", (1230).toLocaleString()],
      ["Favorites", "4"],
      ["Blacklisted", "2"],
      ["Rated", "12"],
      ["Total plays", (15000).toLocaleString()],
      ["Unique played", "900"],
      ["Never played", "330"],
      ["Videos with audio", (1100).toLocaleString()],
      ["Videos without audio", "90"],
      ["Baseline loudness", "-20.4 LUFS"]
    ]));
  });

  it.each([
    ["a measured video", { hasAudio: true, integratedLoudness: -23.4, peakDb: -1.2 }, ["Yes", "-23.4 LUFS", "-1.2 dBTP"]],
    ["a digitally silent track, sent as no audio", { hasAudio: false, integratedLoudness: undefined, peakDb: undefined }, ["No", "N/A", "N/A"]],
    ["a track without a peak", { hasAudio: true, integratedLoudness: -30, peakDb: undefined }, ["Yes", "-30.0 LUFS", "Not measured"]],
    ["a video without audio", { hasAudio: false, integratedLoudness: undefined, peakDb: undefined }, ["No", "N/A", "N/A"]],
    ["a video not scanned yet", { hasAudio: undefined, integratedLoudness: undefined, peakDb: undefined }, ["Unknown", "Unknown", "Not measured"]]
  ])("shows %s's audio, loudness, and true peak", async (_, fields, expected) => {
    await mountStats({ items: [itemRow(VIDEO, fields)] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(rows()["Has audio"]).toBe(expected[0]));
    expect([rows().Loudness, rows()["True peak"]]).toEqual(expected.slice(1));
  });

  it.each([
    ["a loud video, cut in full", { integratedLoudness: -14.44, peakDb: -1 }, "-6.0 dB"],
    ["a quiet video, boosted in full", { integratedLoudness: -26.44, peakDb: -12 }, "+6.0 dB"],
    ["a quiet video whose peak holds its boost back", { integratedLoudness: -32.44, peakDb: -4 }, "+9.0 dB (limited by peak)"],
    ["a video without loudness data", {}, "N/A"]
  ])("shows the adjustment normalization applies to %s, toward the library's baseline", async (_, fields, expected) => {
    await mountStats({ picks: [{ ...VIDEO, ...fields }] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(rows().Adjustment).toBe(expected));
  });

  it("shows the adjustment Off while normalization or Enhanced audio is off, and follows the settings as they change", async () => {
    await mountStats({ picks: [{ ...VIDEO, integratedLoudness: -32.44, peakDb: -4 }] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Adjustment).toBe("+9.0 dB (limited by peak)"));

    const settingsTab = () => fireEvent.click(document.getElementById("panel-tab-settings")!);
    const statsTab = () => fireEvent.click(document.getElementById("panel-tab-stats")!);
    const checkbox = (name: string) => screen.getByRole("checkbox", { name, hidden: true }) as HTMLInputElement;
    settingsTab();
    await settle();
    fireEvent.click(checkbox("Allow limiting"));
    await settle();
    statsTab();
    await waitFor(() => expect(rows().Adjustment).toBe("+3.0 dB (limited by peak)"));

    settingsTab();
    await settle();
    fireEvent.click(checkbox("Loudness normalization"));
    await settle();
    statsTab();
    await waitFor(() => expect(rows().Adjustment).toBe("Off"));

    settingsTab();
    await settle();
    fireEvent.click(checkbox("Loudness normalization"));
    fireEvent.click(checkbox("Enhanced audio"));
    await settle();
    statsTab();
    await waitFor(() => expect(rows().Adjustment).toBe("Off"));
  });

  it("follows a new play, and the server's favorite, blacklist, tag, and playback events", async () => {
    const { page, items } = await mountStats({
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7, tags: ["Beach"] })],
      picks: [VIDEO, OTHER_VIDEO]
    });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(rows().Plays).toBe("7"));
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach day.mp4");

    items.set("item-other", { ...items.get("item-other")!, isFavorite: true });
    emit(page, "itemStateChanged", { itemId: "item-other", path: OTHER_VIDEO.id, isFavorite: true, isBlacklisted: false, clientId: page.clientId() });
    await waitFor(() => expect(rows().Favorite).toBe("Yes"));

    items.set("item-other", { ...items.get("item-other")!, isFavorite: false, isBlacklisted: true });
    emit(page, "itemStateChanged", { itemId: "item-other", path: OTHER_VIDEO.id, isFavorite: false, isBlacklisted: true, clientId: page.clientId() });
    await waitFor(() => expect([rows().Favorite, rows().Blacklisted]).toEqual(["No", "Yes"]));

    items.set("item-other", { ...items.get("item-other")!, tags: ["Beach", "Calm"] });
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTags: ["Calm"], removedTags: [] });
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));

    items.set("item-other", { ...items.get("item-other")!, playCount: 8 });
    emit(page, "playbackRecorded", { itemId: "item-other", playCount: 8, previousLastPlayedUtc: null });
    await waitFor(() => expect(rows().Plays).toBe("8"));
  });

  it("shows no rows for a new play until its own read lands, not the last file's", async () => {
    const { server } = await mountStats({
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7 })],
      picks: [VIDEO, OTHER_VIDEO]
    });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    let release: () => void = () => {};
    server.on("POST", "/api/library/item", () => new Promise<Response>((resolve) => (release = () => resolve(json(itemRow(OTHER_VIDEO, { playCount: 7 }))))));
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(server.requests("POST", "/api/library/item")).toHaveLength(2));
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach day.mp4");
    expect(statsBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();

    release();
    await waitFor(() => expect(rows().Plays).toBe("7"));
    expect(ratingStars()).not.toBeNull();
  });

  it("shows the time before this play, from the play's event, also when it comes before the item plays", async () => {
    const { page } = await mountStats({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    // Until the play's event comes, the item's own time stands in, which this play has already moved to now.
    await waitFor(() => expect(rows()["Last played"]).toBe("Just now"));

    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(Date.now() - 3 * DAY).toISOString() });
    await waitFor(() => expect(rows()["Last played"]).toBe("3 days ago"));

    // A library play's event comes before its answer, so before the item plays.
    emit(page, "playbackRecorded", { itemId: "item-other", playCount: 1, previousLastPlayedUtc: new Date(Date.now() - 2 * DAY).toISOString() });
    await settle();
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach day.mp4"));
    await waitFor(() => expect(rows()["Last played"]).toBe("2 days ago"));
  });

  it("shows when the file was added and created, how long ago through months and years, or Unknown without them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    const dated = itemRow(VIDEO, { dateAddedUtc: new Date(2026, 6, 10, 9, 0, 0).toISOString(), dateCreatedUtc: new Date(2021, 2, 1, 8, 0, 0).toISOString() });
    const { page } = await mountStats({ items: [dated, itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect([rows().Added, rows().Created]).toEqual(["3 months ago", "5 years ago"]));

    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(2026, 9, 22, 11, 58, 0).toISOString() });
    await waitFor(() => expect(rows()["Last played"]).toBe("2 minutes ago"));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach day.mp4"));
    await waitFor(() => expect([rows().Added, rows().Created]).toEqual(["Unknown", "Unknown"]));
  });

  it("shows a photo's added and created too", async () => {
    const photo = itemRow(PHOTO, {
      mediaType: 1,
      durationSeconds: undefined,
      hasAudio: undefined,
      integratedLoudness: undefined,
      peakDb: undefined,
      dateAddedUtc: new Date(Date.now() - 2 * DAY).toISOString()
    });
    await mountStats({ play: false, items: [photo], picks: [PHOTO] });
    fireEvent.click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach.jpg"));
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(rows().Added).toBe("2 days ago"));
    expect(new Set(Object.keys(rows()))).toEqual(new Set(["Plays", "Last played", "Added", "Created", "Favorite", "Blacklisted"]));
    expect(rows().Created).toBe("Unknown");
  });

  it("shows all three times as YYYY-MM-DD HH:MM:SS on this device with Show exact times, off at first, orange while on, and remembered", async () => {
    useStylesheet();
    const dated = itemRow(VIDEO, {
      lastPlayedUtc: new Date(2026, 9, 12, 7, 8, 9).toISOString(),
      dateAddedUtc: new Date(2024, 0, 2, 23, 59, 58).toISOString(),
      dateCreatedUtc: new Date(2019, 5, 30, 0, 0, 1).toISOString()
    });
    const undated = itemRow(OTHER_VIDEO, { lastPlayedUtc: undefined });
    const times = () => [rows()["Last played"], rows().Added, rows().Created];
    const exact = ["2026-10-12 07:08:09", "2024-01-02 23:59:58", "2019-06-30 00:00:01"];
    const button = () => document.getElementById("stats-exact-times-btn")!;
    const orange = () => currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim();
    const first = await mountStats({ items: [dated, undated], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    expect(button().closest(".stats-tab-header")).not.toBeNull();
    expect([button().getAttribute("aria-label"), button().title]).toEqual(["Show exact times", "Show exact times"]);
    expect(button().classList.contains("active")).toBe(false);
    expect(currentStyle(button()).color).not.toBe(orange());
    expect(times().some((time) => exact.includes(time ?? ""))).toBe(false);

    fireEvent.click(button());
    await settle();
    expect(times()).toEqual(exact);
    expect(button().classList.contains("active")).toBe(true);
    expect(currentStyle(button()).color).toBe(orange());
    expect([button().getAttribute("aria-label"), button().title]).toEqual(["Show exact times", "Show exact times"]);
    expect(localStorage.getItem("rr_device.stats.exactTimes")).toBe("true");

    // A page refresh keeps it on, and a file without the times still says Never and Unknown.
    first.page.unmount();
    await mountStats({ items: [dated, undated], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(times()).toEqual(exact));
    expect(button().classList.contains("active")).toBe(true);
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(times()).toEqual(["Never", "Unknown", "Unknown"]));

    fireEvent.click(button());
    await settle();
    expect(button().classList.contains("active")).toBe(false);
    expect(localStorage.getItem("rr_device.stats.exactTimes")).toBe("false");
  });

  it("shows the file's tags in the tag catalog's category order, from the catalog the Tags tab loaded, kept by its events", async () => {
    const { page, server } = await mountStats({ items: [itemRow(VIDEO, { tags: ["Loose", "Bob", "Beach", "Calm"] })] });
    await openStatsTab();
    fireEvent.click(document.getElementById("panel-tab-tags")!);
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
    fireEvent.click(document.getElementById("panel-tab-stats")!);

    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm", "Bob", "Loose"]));
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);

    emit(page, "tagCatalogChanged", {
      reason: "reorder",
      categories: [
        { id: "cat-people", name: "People", sortOrder: 0 },
        { id: "cat-places", name: "Places", sortOrder: 1 },
        { id: "cat-mood", name: "Mood", sortOrder: 2 }
      ],
      tags: CATALOG.tags
    });
    await waitFor(() => expect(tagChips()).toEqual(["Bob", "Beach", "Calm", "Loose"]));
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);
  });

  it("leaves out of the file's tags those the active profile hides, itself or by their category, following a change to them", async () => {
    const travel = { ...TRAVEL_PROFILE, hiddenTags: ["BEACH"], hiddenCategoryIds: ["cat-mood"] };
    const { page } = await mountStats({
      items: [itemRow(VIDEO, { tags: ["Loose", "Bob", "Beach", "Calm"] })],
      setup: (server) => server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, travel])))
    });
    await openStatsTab();
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm", "Bob", "Loose"]));

    await chooseProfile("Travel");
    await waitFor(() => expect(tagChips()).toEqual(["Bob", "Loose"]));

    emit(page, "profilesChanged", { ...profileList([MAIN_PROFILE, { ...travel, hiddenCategoryIds: [] }]), clientId: "another-client" });
    await waitFor(() => expect(tagChips()).toEqual(["Calm", "Bob", "Loose"]));
  });

  it("loads the tag catalog itself when no tab has loaded it", async () => {
    const { server } = await mountStats({ items: [itemRow(VIDEO, { tags: ["Bob", "Beach"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Bob"]));
    expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toEqual([{ itemIds: [] }]);
  });

  it("loads only while it shows, and a burst of events loads once, plus once more for events during a load", async () => {
    const { page, server } = await mountStats();
    const statsLoads = () => server.requests("GET", "/api/library/stats").length - BASELINE_LOADS;
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    emit(page, "itemStateChanged", { itemId: "item-video", isFavorite: true, isBlacklisted: false });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(statsLoads()).toBe(0);

    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(statsLoads()).toBe(1));
    for (let i = 0; i < 4; i++) {
      emit(page, "itemStateChanged", { itemId: "item-video", isFavorite: i % 2 === 0, isBlacklisted: false });
    }
    await waitFor(() => expect(statsLoads()).toBe(2));

    // Held loads: events during one get exactly one more.
    let release: () => void = () => {};
    server.on("GET", "/api/library/stats", () => new Promise<Response>((resolve) => (release = () => resolve(json(STATS)))));
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    await waitFor(() => expect(statsLoads()).toBe(3));
    for (let i = 0; i < 3; i++) {
      emit(page, "itemStateChanged", { itemId: "item-video", isFavorite: false, isBlacklisted: false });
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(statsLoads()).toBe(3);
    server.on("GET", "/api/library/stats", () => json(STATS));
    release();
    await waitFor(() => expect(statsLoads()).toBe(4));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(statsLoads()).toBe(4);
  });

  it("loads again for a batch of favorites or ratings, and, with the baseline, for removed items and a source turned on or off", async () => {
    const { page, server } = await mountStats();
    const loads = () => server.requests("GET", "/api/library/stats").length;
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 1));

    emit(page, "bulkItemStateChanged", {
      flag: "favorite",
      value: true,
      count: 2,
      items: [{ itemId: "item-other", isFavorite: true, isBlacklisted: false, previousIsFavorite: false, previousIsBlacklisted: false }],
      clientId: "another-client"
    });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 2));
    emit(page, "bulkItemRatingChanged", {
      rating: 4,
      count: 1,
      items: [{ itemId: "item-other", rating: 4, previousRating: null }],
      clientId: "another-client"
    });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 3));
    // The tab's stats and the baseline loudness each load again.
    emit(page, "itemsRemoved", { itemIds: ["item-other"] });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 5));
    // The totals and the baseline count only enabled sources.
    emit(page, "sourceStateChanged", { sourceId: "source-1", isEnabled: false });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 7));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(loads()).toBe(BASELINE_LOADS + 7);
  });

  it("loads nothing once the page closes, not even the load it was waiting to make", async () => {
    const { page, server } = await mountStats();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await settle();
    expect(document.getElementById("panel-tab-stats")!.getAttribute("aria-selected")).toBe("true");

    page.unmount();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(BASELINE_LOADS);
    expect(server.requests("POST", "/api/library/item")).toHaveLength(0);
  });

  it("says a failed first load once, in the Library section, and the current file keeps its name and path", async () => {
    const { server } = await mountStats({ setup: (fake) => fake.on("GET", "/api/library/stats", () => status(500)) });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe("Stats load failed."));
    expect(statsBody().querySelectorAll(".filter-hint.is-error")).toHaveLength(1);
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("holiday clip.mp4");
    expect(section("Current file").querySelector(".stats-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(statsBody().querySelector("dl")).toBeNull();
    expect(server.logLines().some((line) => line.startsWith("status=Stats load failed (HTTP 500)."))).toBe(true);
  });

  it("keeps what it showed when a later load fails", async () => {
    const { page, server } = await mountStats();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));

    server.on("GET", "/api/library/stats", () => status(500));
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    await waitFor(() => expect(server.requests("GET", "/api/library/stats")).toHaveLength(BASELINE_LOADS + 2));
    await settle();
    expect(cards()).toHaveLength(12);
    expect(rows().Plays).toBe("1");
    expect(statsBody().querySelector(".filter-hint.is-error")).toBeNull();
  });

  it("loads the library's cards and shows only the name and path for a playing item no longer in the catalog", async () => {
    // A refresh drops a file gone from disk, and a duplicate's delete its file, so the item's read answers 404.
    const { server } = await mountStats({ items: [] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-video" }]);
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("holiday clip.mp4");
    expect(section("Current file").querySelector(".stats-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(statsBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(statsBody().querySelector(".filter-hint.is-error")).toBeNull();
    expect(server.logLines().some((line) => line.startsWith("status=Stats load failed"))).toBe(false);
  });

  it("shows the server's message while it runs without a library, and loads nothing", async () => {
    const message = "The catalog was saved by a newer version of ReelRoulette and was left unchanged.";
    const server = new FakeServer();
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, libraryState: "newer", libraryMessage: message }));
    server.on("GET", "/api/library/stats", () => json(STATS));
    mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version")).toHaveLength(1));
    await settle();
    await openStatsTab();

    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe(`Running without a library. ${message}`));
    expect(section("Current file").textContent).toBe("Current fileNothing is playing yet.");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(0);
    expect(document.querySelectorAll(".stat-card")).toHaveLength(0);
  });

  it("shows the server's message while it fails the compatibility check, and loads nothing", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, minimumCompatibleApiVersion: "3" }));
    server.on("GET", "/api/library/stats", () => json(STATS));
    mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version")).toHaveLength(1));
    await settle();
    await openStatsTab();

    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe("Server requires client API version 3 or newer."));
    expect(section("Current file").textContent).toBe("Current fileNothing is playing yet.");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(0);
    expect(document.querySelectorAll(".stat-card")).toHaveLength(0);
  });

  it("shows nothing in place of its stats while the server asks for pairing, and the file keeps its name and path", async () => {
    const { page, server } = await mountStats();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(rows().Plays).toBe("1");

    server.on("GET", "/api/library/stats", () => status(401));
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    const pairingPrompt = screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
    await waitFor(() => expect(pairingPrompt.style.display).toBe("flex"));
    await settle();

    expect(statsBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(cards()).toHaveLength(0);
    expect(statsBody().querySelector(".filter-hint.is-error")).toBeNull();
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("holiday clip.mp4");
    expect(section("Current file").querySelector(".stats-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(server.logLines().some((line) => line.startsWith("status=Stats load failed"))).toBe(false);
  });

  it("shows only the file's name and path once the server turns out to run without a library while it plays", async () => {
    const { page, server } = await mountStats();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(ratingStars()).not.toBeNull());

    const message = "The catalog was saved by a newer version of ReelRoulette and was left unchanged.";
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, libraryState: "newer", libraryMessage: message }));
    // The stream failing checks the version again.
    page.stream().fail();
    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe(`Running without a library. ${message}`));

    expect(statsBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("holiday clip.mp4");
  });

  it("shows the file's tags, and nothing there for a file without tags", async () => {
    await mountStats({ items: [itemRow(VIDEO, { tags: ["Beach"] }), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach"]));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(section("Current file").querySelector(".stats-file-name")?.textContent).toBe("beach day.mp4"));
    await waitFor(() => expect(statsBody().querySelector("dl")).not.toBeNull());
    expect(statsBody().querySelector(".stats-tags")).toBeNull();
    expect(section("Current file").textContent).not.toContain("None");
  });
});

/** A video whose item id needs encoding in a route. */
const ENCODED_VIDEO = { ...VIDEO, itemId: "item 7/a" };
const SHOW_IN_FILE_MANAGER_ROUTE = "/api/show-in-file-manager/item%207%2Fa";

/** The server's version for a browser on the server machine, while it has a desktop to open its file manager in. */
function offerFileManager(server: FakeServer): void {
  server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, capabilities: [...REQUIRED_CAPABILITIES, "api.showInFileManager"] }));
}

/** Plays the video and opens the Stats tab on it, with or without the server offering Show in File Manager. */
async function openOnFile(options: { fileManager: boolean; setup?: (server: FakeServer) => void }): Promise<StatsPage> {
  const page = await mountStats({
    picks: [ENCODED_VIDEO],
    items: [itemRow(ENCODED_VIDEO)],
    setup(server) {
      if (options.fileManager) {
        offerFileManager(server);
      }
      options.setup?.(server);
    }
  });
  fireEvent.click(document.getElementById("now-playing-name")!);
  await waitFor(() => expect(rows().Plays).toBe("1"));
  return page;
}

/** The file name in `part`, the Current file section's unless given, which has a menu. */
function fileName(part = statsBody()): HTMLElement {
  return part.querySelector<HTMLElement>(".stats-file-name")!;
}

/** The path in `part`, the Current file section's unless given, which has a menu. */
function filePath(part = statsBody()): HTMLElement {
  return part.querySelector<HTMLElement>(".stats-path")!;
}

/** Right-clicks `element` and answers the menu that opens on it. */
async function openMenuOn(element: HTMLElement): Promise<HTMLElement> {
  expect(rightClick(element)).toBe(false);
  await settle();
  const menu = contextMenuShown();
  if (!menu) {
    throw new Error("No menu opened.");
  }
  return menu;
}

/** Right-clicks `element` and picks `label` in its menu. */
async function pickOn(element: HTMLElement, label: string): Promise<void> {
  fireEvent.click(menuItemIn(await openMenuOn(element), label));
  await settle();
}

/** Whether any line the page relayed names the file or its path. */
function relayedFile(server: FakeServer): boolean {
  return server.logLines().some((line) => line.includes("holiday clip") || line.includes("C:\\media"));
}

const PATH = "C:\\media\\holiday clip.mp4";

describe("Stats tab's file menus", () => {
  beforeEach(() => {
    resetPage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("open on the file's name and on its path with Copy name, Copy path, and Show in File Manager, tinting the one pressed", async () => {
    await openOnFile({ fileManager: true });
    expect([fileName().classList.contains("menu-surface"), filePath().classList.contains("menu-surface")]).toEqual([true, true]);

    expect(menuLabels(await openMenuOn(fileName()))).toEqual(new Set(["Copy name", "Copy path", "Show in File Manager"]));
    expect([fileName().classList.contains("is-menu-target"), filePath().classList.contains("is-menu-target")]).toEqual([true, false]);

    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy name", "Copy path", "Show in File Manager"]));
    expect([fileName().classList.contains("is-menu-target"), filePath().classList.contains("is-menu-target")]).toEqual([false, true]);
  });

  it("leave out Show in File Manager while the server doesn't list it", async () => {
    await openOnFile({ fileManager: false });
    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy name", "Copy path"]));
  });

  it("open at a long press with a finger", async () => {
    await openOnFile({ fileManager: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    fireEvent.pointerDown(filePath(), { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 140 });
    await vi.advanceTimersByTimeAsync(500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy name", "Copy path", "Show in File Manager"]));
    expect(filePath().classList.contains("is-menu-target")).toBe(true);
  });

  it("close when another item plays, which the file's name and path stay shown for", async () => {
    await mountStats({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));
    const path = filePath();
    await openMenuOn(path);

    await playNext(OTHER_VIDEO);
    expect(filePath()).toBe(path);
    expect(fileName().textContent).toBe(OTHER_VIDEO.displayName);
    expect(contextMenuShown()).toBeNull();
  });

  it("open on a playing item no longer in the catalog", async () => {
    await mountStats({ items: [] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));

    expect(statsBody().querySelector("dl")).toBeNull();
    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy name", "Copy path"]));
  });

  it("Show in File Manager asks the server to open its file manager at the item, and says so with the file's name", async () => {
    const { server } = await openOnFile({ fileManager: true, setup: (fake) => fake.on("POST", SHOW_IN_FILE_MANAGER_ROUTE, () => status(204)) });

    await pickOn(filePath(), "Show in File Manager");
    await waitFor(() => expect(popupsShown()).toEqual(["Opened in the file manager. | holiday clip.mp4"]));
    expect(server.requests("POST", SHOW_IN_FILE_MANAGER_ROUTE)).toHaveLength(1);
    expect(server.requests("POST", SHOW_IN_FILE_MANAGER_ROUTE)[0]!.body).toBeUndefined();
    expect(openNotices()).toEqual([]);
    expect(server.logLines().some((line) => line.startsWith("status=Opened in the file manager."))).toBe(true);
    expect(relayedFile(server)).toBe(false);
  });

  it("Show in File Manager says why the server refused, or that it failed without a reason, logging only the status", async () => {
    const { server } = await openOnFile({
      fileManager: true,
      setup: (fake) =>
        fake.on("POST", SHOW_IN_FILE_MANAGER_ROUTE, () =>
          json({ error: "The server has no desktop to open a file manager in.", code: "file_manager_unavailable" }, 409)
        )
    });

    await pickOn(filePath(), "Show in File Manager");
    await waitFor(() => expect(openNotices()).toEqual(["Show in File Manager failed: The server has no desktop to open a file manager in."]));
    expect(server.logLines().some((line) => line.startsWith("status=Show in File Manager failed (HTTP 409)."))).toBe(true);
    fireEvent.click(document.querySelector("dialog.app-dialog .dialog-actions button")!);
    await settle();

    server.on("POST", SHOW_IN_FILE_MANAGER_ROUTE, () => new Response("Internal error", { status: 500 }));
    await pickOn(fileName(), "Show in File Manager");
    await waitFor(() => expect(openNotices()).toEqual(["Show in File Manager failed."]));
    expect(server.logLines().some((line) => line.startsWith("status=Show in File Manager failed (HTTP 500)."))).toBe(true);
    expect(popupsShown()).toEqual([]);
    expect(relayedFile(server)).toBe(false);
  });

  it("Copy path copies the path with the Clipboard API, and says so with the file's name", async () => {
    const writeText = stubClipboard(() => Promise.resolve());
    const execCopy = stubExecCommand(true);
    const { server } = await openOnFile({ fileManager: true });

    await pickOn(filePath(), "Copy path");
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | holiday clip.mp4"]));
    expect(writeText.mock.calls).toEqual([[PATH]]);
    expect(execCopy.commands).toEqual([]);
    expect(server.logLines().some((line) => line.startsWith("status=Path copied."))).toBe(true);
    expect(relayedFile(server)).toBe(false);
  });

  it("Copy name copies the file's name, and says so with it", async () => {
    const writeText = stubClipboard(() => Promise.resolve());
    const { server } = await openOnFile({ fileManager: false });

    await pickOn(fileName(), "Copy name");
    await waitFor(() => expect(popupsShown()).toEqual(["Name copied. | holiday clip.mp4"]));
    expect(writeText.mock.calls).toEqual([["holiday clip.mp4"]]);
    expect(server.logLines().some((line) => line.startsWith("status=Name copied."))).toBe(true);
    expect(relayedFile(server)).toBe(false);
  });

  it("Copy path copies from a hidden field in the fullscreen stage without the Clipboard API, as over plain HTTP from another device", async () => {
    removeClipboard();
    const execCopy = stubExecCommand(true);
    const { server } = await openOnFile({ fileManager: false });

    await pickOn(filePath(), "Copy path");
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | holiday clip.mp4"]));
    expect(execCopy.commands).toEqual(["copy"]);
    expect(execCopy.fields).toEqual([{ value: PATH, selected: PATH, parentId: "fullscreen-stage", focused: true }]);
    expect(document.querySelector("textarea")).toBeNull();
    expect(openNotices()).toEqual([]);
    expect(relayedFile(server)).toBe(false);
  });

  it("Copy path falls back to the hidden field in the fullscreen stage when the Clipboard API refuses, after the menu has gone", async () => {
    let refuse!: (error: Error) => void;
    stubClipboard(() => new Promise<void>((_resolve, reject) => (refuse = reject)));
    const execCopy = stubExecCommand(true);
    await openOnFile({ fileManager: false });

    await pickOn(filePath(), "Copy path");
    expect(contextMenuShown()).toBeNull();
    refuse(new Error("Write permission denied."));
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | holiday clip.mp4"]));
    expect(execCopy.fields).toEqual([{ value: PATH, selected: PATH, parentId: "fullscreen-stage", focused: true }]);
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("Copy path says when the Clipboard API refuses and the hidden field fails too", async () => {
    const writeText = stubClipboard(() => Promise.reject(new Error("Write permission denied.")));
    const execCopy = stubExecCommand(false);
    const { server } = await openOnFile({ fileManager: false });

    await pickOn(filePath(), "Copy path");
    await waitFor(() => expect(openNotices()).toEqual(["Couldn't copy the path."]));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(execCopy.commands).toEqual(["copy"]);
    expect(document.querySelector("textarea")).toBeNull();
    expect(popupsShown()).toEqual([]);
    expect(server.logLines().some((line) => line.startsWith("status=Couldn't copy the path."))).toBe(true);
    expect(relayedFile(server)).toBe(false);
  });

  it("Copy name says when it can't copy the name", async () => {
    stubClipboard(() => Promise.reject(new Error("Write permission denied.")));
    stubExecCommand(false);
    await openOnFile({ fileManager: false });

    await pickOn(fileName(), "Copy name");
    await waitFor(() => expect(openNotices()).toEqual(["Couldn't copy the name."]));
    expect(popupsShown()).toEqual([]);
  });
});

/** The stars in `part`, the Current file section's unless given, or null while they don't show. */
function ratingStars(part = statsBody()): HTMLElement | null {
  return part.querySelector<HTMLElement>(".rating");
}

/**
 * Plays the video, whose pick and read give it `rating`, with its stars laid out, and opens the Stats tab on it, with
 * the server taking ratings as `reply` answers them. The first pick is the one played, and carries `rating` too.
 */
async function openRated(
  rating: number | null,
  options: { items?: Record<string, unknown>[]; picks?: PickedItem[]; reply?: (call: FetchCall) => Response | Promise<Response> } = {}
): Promise<StatsPage> {
  stubStarLayout();
  const [first, ...rest] = options.picks ?? [VIDEO];
  const stats = await mountStats({
    items: options.items ?? [itemRow(VIDEO, rating === null ? {} : { rating })],
    picks: [rating === null ? first! : { ...first!, rating }, ...rest],
    setup: (server) => server.on("POST", "/api/rating", options.reply ?? ratingAnswer)
  });
  fireEvent.click(document.getElementById("now-playing-name")!);
  await waitFor(() => expect(ratingStars()).not.toBeNull());
  return stats;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Presses `key` on the page, as a shortcut: - and = step the playing file's rating half a star down or up. */
async function pressShortcut(key: string): Promise<void> {
  fireEvent.keyDown(document.body, { key });
  fireEvent.keyUp(document.body, { key });
  await settle();
}

describe("Stats tab's tag menus", () => {
  beforeEach(() => {
    resetPage();
  });

  function statsTag(name: string): HTMLElement {
    const found = [...statsBody().querySelectorAll<HTMLElement>(".stats-tag")].find((tag) => tag.textContent === name);
    if (!found) {
      throw new Error(`The Stats tab shows no tag ${name}.`);
    }
    return found;
  }

  /** The tags the Filter tab's filter includes, in order. */
  function filterIncluded(): string[] {
    return [...document.querySelectorAll("#filter-dialog .tag-chip")]
      .filter((chip) => chip.querySelector("[title='Include']")?.classList.contains("is-selected"))
      .map((chip) => chip.querySelector(".tag-chip-label")?.textContent ?? "");
  }

  it("filter by the tag, including it in the Filter tab's filter until Apply, on that tab's Tags section, and only copy its name once it does", async () => {
    await mountStats({ items: [itemRow(VIDEO, { tags: ["Beach", "Calm"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));
    expect(statsTag("Beach").classList.contains("menu-surface")).toBe(true);

    expect(menuLabels(await openMenuOn(statsTag("Beach")))).toEqual(new Set(["Filter by this tag", "Copy name"]));
    expect(statsTag("Beach").classList.contains("is-menu-target")).toBe(true);
    fireEvent.click(menuItemIn(contextMenuShown()!, "Filter by this tag"));
    await waitFor(() => expect(filterIncluded()).toEqual(["Beach"]));
    expect(document.getElementById("panel-page-filter")!.hidden).toBe(false);
    expect(document.querySelector("#filter-dialog [data-tab][aria-selected='true']")?.getAttribute("data-tab")).toBe("tags");
    expect(document.getElementById("filter-apply-btn")!.classList.contains("has-pending")).toBe(true);

    // Back on the Stats tab, the tag the filter includes has only Copy name.
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));
    expect(menuLabels(await openMenuOn(statsTag("Beach")))).toEqual(new Set(["Copy name"]));
    expect(await copiedBy("Copy name")).toEqual(["Beach"]);
    expect(menuLabels(await openMenuOn(statsTag("Calm")))).toEqual(new Set(["Filter by this tag", "Copy name"]));
  });
});

describe("Stats tab's rating", () => {
  beforeEach(() => {
    resetPage();
  });

  it("shows the file's rating in stars, with its Rating label", async () => {
    await openRated(3.5);

    const stars = ratingStars()!;
    expect(starsShown(stars)).toBe(3.5);
    const line = stars.closest(".stats-rating")!;
    expect(line.querySelector(".stats-rating-label")?.textContent).toBe("Rating");

    resetPage();
    await openRated(null);
    expect(starsShown(ratingStars()!)).toBe(0);
  });

  it("sets half a star less or the whole star on a click or tap on a star's left or right half, and clears it on the first star's left edge", async () => {
    const { page, server } = await openRated(null);

    await tapStars(ratingStars()!, xFor(3), "mouse");
    expect(starsShown(ratingStars()!)).toBe(3);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3 stars | holiday clip.mp4"]));

    // A second rating's popup replaces the first.
    await tapStars(ratingStars()!, xFor(1.5), "touch");
    expect(starsShown(ratingStars()!)).toBe(1.5);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 1.5 stars | holiday clip.mp4"]));

    await tapStars(ratingStars()!, CLEAR_EDGE_X, "touch");
    expect(starsShown(ratingStars()!)).toBe(0);
    await waitFor(() => expect(popupsShown()).toEqual(["Rating cleared | holiday clip.mp4"]));

    expect(ratingRequests(server)).toEqual([
      { itemId: "item-video", rating: 3, clientId: page.clientId() },
      { itemId: "item-video", rating: 1.5, clientId: page.clientId() },
      { itemId: "item-video", rating: null, clientId: page.clientId() }
    ]);
    expect(server.logLines().some((line) => line.startsWith("status=Rated 3 stars"))).toBe(true);
    expect(relayedFile(server)).toBe(false);
  });

  it("does nothing for a click or tap left of the stars", async () => {
    const { server } = await openRated(2);
    const label = ratingStars()!.closest(".stats-rating")!.querySelector(".stats-rating-label")!;

    for (const pointerType of ["mouse", "touch"]) {
      fireEvent.pointerDown(label, { pointerId: 1, pointerType, button: 0, clientX: STARS_LEFT - 40 });
      fireEvent.pointerUp(label, { pointerId: 1, pointerType, button: 0, clientX: STARS_LEFT - 40 });
      fireEvent.click(label);
    }
    await wait(600);

    expect(ratingRequests(server)).toEqual([]);
    expect(starsShown(ratingStars()!)).toBe(2);
  });

  it("shows a press's value as it drags, without setting it, and sets it on release, 5 stars past the right end", async () => {
    const { server } = await openRated(2);

    await pressStars(ratingStars()!, xFor(1), "touch");
    expect(starsShown(ratingStars()!)).toBe(1);
    await movePointer(ratingStars()!, xFor(4.5), "touch");
    expect(starsShown(ratingStars()!)).toBe(4.5);
    expect(ratingRequests(server)).toEqual([]);
    await releasePointer(ratingStars()!, xFor(4), "touch");
    expect(starsShown(ratingStars()!)).toBe(4);
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));

    await pressStars(ratingStars()!, xFor(2), "mouse");
    await movePointer(ratingStars()!, PAST_RIGHT_X, "mouse");
    expect(starsShown(ratingStars()!)).toBe(5);
    await releasePointer(ratingStars()!, PAST_RIGHT_X, "mouse");
    expect(starsShown(ratingStars()!)).toBe(5);
    await waitFor(() => expect(ratingRequests(server).map((body) => (body as { rating: unknown }).rating)).toEqual([4, 5]));
  });

  it.each([
    ["on the first star's left edge", CLEAR_EDGE_X],
    ["past the stars' left end", PAST_LEFT_X]
  ])("clears the rating for a drag that ends %s", async (_, x) => {
    const { server } = await openRated(3);

    await pressStars(ratingStars()!, xFor(3), "touch");
    await movePointer(ratingStars()!, x, "touch");
    expect(starsShown(ratingStars()!)).toBe(0);
    await releasePointer(ratingStars()!, x, "touch");

    expect(starsShown(ratingStars()!)).toBe(0);
    await waitFor(() => expect(ratingRequests(server).map((body) => (body as { rating: unknown }).rating)).toEqual([null]));
  });

  it("sets nothing for a press the browser cancels", async () => {
    const { server } = await openRated(2);

    await pressStars(ratingStars()!, xFor(1), "touch");
    await movePointer(ratingStars()!, xFor(4), "touch");
    fireEvent.pointerCancel(ratingStars()!, { pointerId: 1, pointerType: "touch" });
    await settle();
    await wait(600);

    expect(starsShown(ratingStars()!)).toBe(2);
    expect(ratingRequests(server)).toEqual([]);
  });

  it("previews the value under a mouse, none on the first star's left edge, without setting it, and shows the rating set once it leaves", async () => {
    const { server } = await openRated(2);

    await movePointer(ratingStars()!, xFor(4), "mouse");
    expect(starsShown(ratingStars()!)).toBe(4);
    await movePointer(ratingStars()!, xFor(3.5), "mouse");
    expect(starsShown(ratingStars()!)).toBe(3.5);
    await movePointer(ratingStars()!, CLEAR_EDGE_X, "mouse");
    expect(starsShown(ratingStars()!)).toBe(0);
    fireEvent.pointerLeave(ratingStars()!, { pointerId: 1, pointerType: "mouse" });
    await settle();
    expect(starsShown(ratingStars()!)).toBe(2);

    // A finger that isn't pressed previews nothing.
    await movePointer(ratingStars()!, xFor(5), "touch");
    expect(starsShown(ratingStars()!)).toBe(2);
    expect(ratingRequests(server)).toEqual([]);
  });

  it("shows the rating the - and = shortcuts set on its stars at once, and sends it once, when the keys pause, and the next change from there", async () => {
    const { page, server } = await openRated(1);

    for (let i = 0; i < 6; i++) {
      await pressShortcut("=");
    }
    await pressShortcut("-");
    expect(starsShown(ratingStars()!)).toBe(3.5);
    expect(ratingRequests(server)).toEqual([]);
    await wait(600);
    expect(ratingRequests(server)).toEqual([{ itemId: "item-video", rating: 3.5, clientId: page.clientId() }]);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3.5 stars | holiday clip.mp4"]));
    await wait(600);
    expect(ratingRequests(server)).toHaveLength(1);

    // The next change steps from the rating sent.
    await pressShortcut("=");
    await pressShortcut("=");
    expect(starsShown(ratingStars()!)).toBe(4.5);
    await wait(600);
    expect(ratingRequests(server).map((body) => (body as { rating: unknown }).rating)).toEqual([3.5, 4.5]);
  });

  it("sends nothing once the page closes, not even a rating the keys were waiting to send", async () => {
    const { page, server } = await openRated(2);
    await pressShortcut("=");
    expect(starsShown(ratingStars()!)).toBe(2.5);

    page.unmount();
    await wait(600);

    expect(ratingRequests(server)).toEqual([]);
  });

  it("sends nothing and pops up nothing for the rating the file already has", async () => {
    const { server } = await openRated(3);

    await tapStars(ratingStars()!, xFor(3), "mouse");
    await tapStars(ratingStars()!, xFor(3), "touch");
    await pressShortcut("=");
    expect(starsShown(ratingStars()!)).toBe(3.5);
    await pressShortcut("-");
    await wait(600);

    expect(ratingRequests(server)).toEqual([]);
    expect(popupsShown()).toEqual([]);
    expect(starsShown(ratingStars()!)).toBe(3);
  });

  it("sends a rating to the file it was set on as soon as another file plays", async () => {
    const { page, server } = await openRated(2, { items: [itemRow(VIDEO, { rating: 2 }), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    await pressShortcut("=");
    expect(starsShown(ratingStars()!)).toBe(2.5);

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));
    expect(ratingRequests(server)).toEqual([{ itemId: "item-video", rating: 2.5, clientId: page.clientId() }]);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 2.5 stars | holiday clip.mp4"]));
    // Sent when the next file started, before the tab read it, not once the keys' pause ran out.
    const otherReadAt = () => server.calls.findIndex((call) => call.path === "/api/library/item" && call.body?.id === "item-other");
    await waitFor(() => expect(otherReadAt()).toBeGreaterThan(-1));
    expect(otherReadAt()).toBeGreaterThan(server.calls.findIndex((call) => call.path === "/api/rating"));
  });

  it("puts the rating back when its request fails, saying why in the notice", async () => {
    let answer: (response: Response) => void = () => {};
    const { server } = await openRated(2, { reply: () => new Promise<Response>((resolve) => (answer = resolve)) });

    await tapStars(ratingStars()!, xFor(4), "touch");
    expect(starsShown(ratingStars()!)).toBe(4);
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));
    answer(status(500));
    await waitFor(() => expect(openNotices()).toEqual(["Rating update failed."]));
    expect(starsShown(ratingStars()!)).toBe(2);
    fireEvent.click(document.querySelector("dialog.app-dialog .dialog-actions button")!);
    await settle();

    server.on("POST", "/api/rating", () => {
      throw new TypeError("Failed to fetch");
    });
    await tapStars(ratingStars()!, xFor(3), "mouse");
    await waitFor(() => expect(openNotices()).toEqual(["Rating update failed: Couldn't reach the server."]));
    expect(starsShown(ratingStars()!)).toBe(2);
    expect(popupsShown()).toEqual([]);
    expect(server.logLines().some((line) => line.startsWith("status=Rating update failed (HTTP 500)."))).toBe(true);
  });

  it("keeps a second rating set before the first is answered, through the first's answer", async () => {
    const answers: Array<() => void> = [];
    const { server } = await openRated(2, {
      reply: (call) => new Promise<Response>((resolve) => answers.push(() => resolve(ratingAnswer(call))))
    });

    await tapStars(ratingStars()!, xFor(4), "touch");
    await tapStars(ratingStars()!, xFor(3), "touch");
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(2));
    answers[0]!();
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 4 stars | holiday clip.mp4"]));
    expect(starsShown(ratingStars()!)).toBe(3);

    answers[1]!();
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3 stars | holiday clip.mp4"]));
    expect(starsShown(ratingStars()!)).toBe(3);
  });

  it("shows another device's rating at once, and loads the tab again, as the Rated card shows", async () => {
    const { page, server, items } = await openRated(2);
    const statsLoads = () => server.requests("GET", "/api/library/stats").length;
    await waitFor(() => expect(cards()).toHaveLength(12));
    const loads = statsLoads();

    items.set("item-video", itemRow(VIDEO, { rating: 4.5 }));
    server.on("GET", "/api/library/stats", () => json({ ...STATS, global: { ...STATS.global, rated: 13 } }));
    emit(page, "itemRatingChanged", { itemId: "item-video", path: VIDEO.id, rating: 4.5, previousRating: 2, clientId: "another-client" });
    await settle();
    expect(starsShown(ratingStars()!)).toBe(4.5);
    expect(statsLoads()).toBe(loads);

    await waitFor(() => expect(cards()).toContainEqual(["Rated", "13"]));
    expect(starsShown(ratingStars()!)).toBe(4.5);
  });

  it("keeps a rating the keys set until it is sent, through another device's change", async () => {
    const { page, server } = await openRated(2);
    await pressShortcut("=");

    emit(page, "itemRatingChanged", { itemId: "item-video", path: VIDEO.id, rating: 4, previousRating: 2, clientId: "another-client" });
    await settle();
    expect(starsShown(ratingStars()!)).toBe(2.5);

    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));
    await settle();
    expect(starsShown(ratingStars()!)).toBe(2.5);
  });

  it("shows a rating set on its stars on the player's star at once, and one set in the player's popover on its stars", async () => {
    const { page, server } = await openRated(2);
    const star = document.getElementById("rating-btn")!;

    await tapStars(ratingStars()!, xFor(3), "mouse");
    expect(star.getAttribute("aria-label")).toBe("Rating, 3 stars");
    await pressShortcut("=");
    expect(star.getAttribute("aria-label")).toBe("Rating, 3.5 stars");
    expect(ratingRequests(server)).toHaveLength(1);

    fireEvent.pointerDown(star, { pointerType: "mouse", button: 0 });
    fireEvent.click(star);
    await settle();
    const popoverStars = document.querySelector<HTMLElement>("#rating-popover .rating")!;
    expect(starsShown(popoverStars)).toBe(3.5);
    await tapStars(popoverStars, xFor(1), "mouse");
    expect(starsShown(ratingStars()!)).toBe(1);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 1 star | holiday clip.mp4"]));
    expect(ratingRequests(server)).toEqual([
      { itemId: "item-video", rating: 3, clientId: page.clientId() },
      { itemId: "item-video", rating: 1, clientId: page.clientId() }
    ]);
  });

  it("keeps a touch that starts on the stars their own, so it never scrolls the tab", async () => {
    useStylesheet();
    await openRated(2);

    expect(currentStyle(ratingStars()!).touchAction).toBe("none");
    expect(currentStyle(ratingStars()!.closest(".stats-rating")!).touchAction).not.toBe("none");
  });
});

describe("Stats tab's selected file", () => {
  beforeEach(() => {
    resetPage();
    stubLayoutSize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const NOTHING_SELECTED = "Selected fileNothing is selected.";
  const current = () => section("Current file");
  const selected = () => section("Selected file");
  const tile = (file: typeof VIDEO) => document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="${file.itemId}"]`)!;

  async function openLibraryTab(): Promise<void> {
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await waitFor(() => expect(tile(VIDEO)).not.toBeNull());
  }

  /** Picks Show stats in the menu of the file's tile. */
  async function showStats(file: typeof VIDEO): Promise<void> {
    await openLibraryTab();
    await pickOn(tile(file), "Show stats");
  }

  /** Plays the video, rated 2 stars, and shows the stats of the other video, played 7 times and in another source. */
  async function mountSelected(setup?: (server: FakeServer) => void): Promise<StatsPage> {
    const stats = await mountStats({
      items: [itemRow(VIDEO, { rating: 2 }), itemRow(OTHER_VIDEO, { playCount: 7, sourceId: "s2" }), itemRow(THIRD_VIDEO)],
      picks: [{ ...VIDEO, rating: 2 }, THIRD_VIDEO],
      setup
    });
    await showStats(OTHER_VIDEO);
    await waitFor(() => expect([rows(current()).Plays, rows(selected()).Plays]).toEqual(["1", "7"]));
    return stats;
  }

  it("shows a tile's file from Show stats at once and scrolls to it, again once Current file's stats load above it", async () => {
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView");
    const scrolled = () => scrolls.mock.contexts.filter((element) => element === selected()).length;
    try {
      await mountStats({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7, tags: ["Beach"] })] });
      expect(selected().textContent).toBe(NOTHING_SELECTED);

      await showStats(OTHER_VIDEO);
      expect(document.getElementById("panel-page-stats")!.hidden).toBe(false);
      expect([fileName(selected()).textContent, filePath(selected()).textContent]).toEqual(["beach day.mp4", "C:\\media\\beach day.mp4"]);
      expect([rows(selected()).Plays, tagChips(selected()), rows(current())]).toEqual(["7", ["Beach"], {}]);
      expect(scrolled()).toBe(1);

      await waitFor(() => expect(rows(current()).Plays).toBe("1"));
      await waitFor(() => expect(scrolled()).toBe(2));
      // Only the playing file has an adjustment.
      expect(Object.keys(rows(current())).filter((label) => !(label in rows(selected())))).toEqual(["Adjustment"]);

      // The same file again scrolls to it again.
      await showStats(OTHER_VIDEO);
      expect(scrolled()).toBe(3);
    } finally {
      scrolls.mockRestore();
    }
  });

  it("stays while tiles are selected and another file plays, until Show stats on another tile or a page reload", async () => {
    const { page } = await mountSelected();
    await openLibraryTab();
    await pickOn(tile(THIRD_VIDEO), "Select");
    await playNext(THIRD_VIDEO);
    expect([fileName(current()).textContent, fileName(selected()).textContent]).toEqual(["forest.mp4", "beach day.mp4"]);

    await showStats(VIDEO);
    expect(fileName(selected()).textContent).toBe("holiday clip.mp4");

    page.unmount();
    await mountStats();
    expect(selected().textContent).toBe(NOTHING_SELECTED);
  });

  it("follows the events about it, though the profile now hides its source, and a refresh that moves and renames it", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: TRAVEL_PROFILE.id, name: TRAVEL_PROFILE.name }));
    const { page, items } = await mountSelected((server) => server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE]))));
    const onlyFirst = { ...TRAVEL_PROFILE, followsAllSources: false, sourceIds: ["s1"] };
    emit(page, "profilesChanged", { ...profileList([MAIN_PROFILE, onlyFirst]), clientId: "another-client" });
    const item = { itemId: "item-other", path: OTHER_VIDEO.id, sourceId: "s2" };
    const change = (fields: Record<string, unknown>) => items.set("item-other", { ...items.get("item-other")!, ...fields });

    change({ isFavorite: true });
    emit(page, "itemStateChanged", { ...item, isFavorite: true, isBlacklisted: false, clientId: "another-client" });
    await waitFor(() => expect(rows(selected()).Favorite).toBe("Yes"));

    change({ isBlacklisted: true });
    emit(page, "bulkItemStateChanged", { flag: "blacklist", value: true, count: 1, items: [{ ...item, isFavorite: true, isBlacklisted: true }] });
    await waitFor(() => expect(rows(selected()).Blacklisted).toBe("Yes"));

    change({ rating: 4 });
    emit(page, "itemRatingChanged", { ...item, rating: 4, previousRating: null, clientId: "another-client" });
    await waitFor(() => expect(starsShown(ratingStars(selected())!)).toBe(4));

    change({ playCount: 8, lastPlayedUtc: new Date(Date.now() - 2 * MINUTE).toISOString() });
    emit(page, "playbackRecorded", { itemId: "item-other", playCount: 8, previousLastPlayedUtc: new Date(Date.now() - DAY).toISOString() });
    await waitFor(() => expect([rows(selected()).Plays, rows(selected())["Last played"]]).toEqual(["8", "2 minutes ago"]));

    change({ tags: ["Calm"] });
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTags: ["Calm"], removedTags: [] });
    await waitFor(() => expect(tagChips(selected())).toEqual(["Calm"]));

    change({ fileName: "renamed.mp4", fullPath: "D:\\moved\\renamed.mp4" });
    emit(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" }) });
    await waitFor(() => expect([fileName(selected()).textContent, filePath(selected()).textContent]).toEqual(["renamed.mp4", "D:\\moved\\renamed.mp4"]));

    // Clearing playback stats sends a resync.
    change({ playCount: 0, lastPlayedUtc: undefined });
    emit(page, "resyncRequired", { reason: "playback-stats-cleared" });
    await waitFor(() => expect([rows(selected()).Plays, rows(selected())["Last played"]]).toEqual(["0", "Never"]));
    expect([rows(current()).Plays, starsShown(ratingStars(current())!), tagChips(current())]).toEqual(["1", 2, []]);
  });

  it.each([
    ["its file is deleted", "itemsRemoved", { itemIds: ["item-other"] }],
    ["a refresh finds it gone", "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" }) }]
  ])("goes back to its placeholder once %s", async (_, eventType, payload) => {
    const { page, items } = await mountSelected();

    items.delete("item-other");
    emit(page, eventType, payload);
    await waitFor(() => expect(selected().textContent).toBe(NOTHING_SELECTED));
    expect(rows(current()).Plays).toBe("1");
  });

  it("goes back to its placeholder on a profile switch, and a load under way undoes neither that nor a newer choice", async () => {
    const { page, server, items } = await mountSelected((fake) => fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE]))));
    const held: Array<() => void> = [];
    server.on("POST", "/api/library/item", (call) => new Promise<Response>((resolve) => held.push(() => resolve(json(items.get(call.body.id))))));
    const release = async () => {
      held.splice(0).forEach((answer) => answer());
      await settle();
    };
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTags: [], removedTags: [] });
    await waitFor(() => expect(held).toHaveLength(2));

    await showStats(THIRD_VIDEO);
    await release();
    expect(fileName(selected()).textContent).toBe("forest.mp4");

    await waitFor(() => expect(held).toHaveLength(2));
    await chooseProfile("Travel");
    await waitFor(() => expect(selected().textContent).toBe(NOTHING_SELECTED));
    await release();
    expect(selected().textContent).toBe(NOTHING_SELECTED);
  });

  it("shows the playing file's latest play, while Current file shows the time before this play, both exact with Show exact times", async () => {
    const { page } = await mountStats();
    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(2026, 9, 12, 7, 8, 9).toISOString() });
    await showStats(VIDEO);
    await waitFor(() => expect(rows(current()).Plays).toBe("1"));
    expect(rows(selected())["Last played"]).toBe("Just now");
    expect(rows(current())["Last played"]).not.toBe("Just now");

    fireEvent.click(document.getElementById("stats-exact-times-btn")!);
    await settle();
    expect(rows(current())["Last played"]).toBe("2026-10-12 07:08:09");
    expect(rows(selected())["Last played"]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  });

  it("is rated with its own stars, and a rating the keys set on the playing file goes to that file first", async () => {
    stubStarLayout();
    const { page, server } = await mountSelected((fake) => fake.on("POST", "/api/rating", ratingAnswer));

    await pressShortcut("=");
    await tapStars(ratingStars(selected())!, xFor(4));
    expect([starsShown(ratingStars(current())!), starsShown(ratingStars(selected())!)]).toEqual([2.5, 4]);
    expect(ratingRequests(server)).toEqual([
      { itemId: "item-video", rating: 2.5, clientId: page.clientId() },
      { itemId: "item-other", rating: 4, clientId: page.clientId() }
    ]);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 4 stars | beach day.mp4"]));
  });

  it("has a menu on its name and path that acts on it and stays open while another file starts to play", async () => {
    const writeText = stubClipboard(() => Promise.resolve());
    await mountSelected();
    expect(menuLabels(await openMenuOn(fileName(selected())))).toEqual(new Set(["Copy name", "Copy path"]));
    const menu = await openMenuOn(filePath(selected()));

    await playNext(THIRD_VIDEO);
    expect(contextMenuShown()).toBe(menu);
    fireEvent.click(menuItemIn(menu, "Copy path"));
    await waitFor(() => expect(writeText.mock.calls).toEqual([[OTHER_VIDEO.id]]));
  });

  it("shows only its name and path while the server asks for pairing", async () => {
    const { page, server } = await mountSelected();
    server.on("GET", "/api/library/stats", () => status(401));
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTags: [], removedTags: [] });

    await waitFor(() => expect(rows(selected())).toEqual({}));
    expect([fileName(selected()).textContent, ratingStars(selected())]).toEqual(["beach day.mp4", null]);
  });
});

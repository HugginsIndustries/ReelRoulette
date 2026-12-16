// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISCARD_CHANGES } from "../../dialogs/dialogs";
import { INFO_FAILED_REASON, INFO_GONE_REASON, INFO_LOADING_REASON } from "../../info/infoModel";
import { METADATA_UPDATE_FAILED, NO_METADATA_CHANGE_REASON } from "../../info/metadataEditor";
import { fileNameStem, RELEASE_DATE_PROBLEM } from "../../library/itemMetadata";
import { NOTHING_PLAYING_REASON } from "../../playback/playingItemMenus";
import { EDIT_METADATA_LABEL, EDITING_REASON, NOTHING_PLAYING_TEXT, NOTHING_SELECTED_TEXT, SELECTED_FILES_HEADING } from "../../ui/InfoTab";
import { DISCARD_CHANGES_LABEL, RELEASE_DATE_PLACEHOLDER } from "../../ui/MetadataFields";
import { refreshStatus } from "../refreshStatus";
import { defaultStreamUrl } from "../sessionAnswer";
import {
  buttonIn,
  chooseProfile,
  CLEAR_EDGE_X,
  click,
  contextMenuShown,
  copiedBy,
  currentStyle,
  dialogWith,
  FakeServer,
  type FetchCall,
  findDialog,
  json,
  MAIN_PROFILE,
  menuItemIn,
  menuLabels,
  type MountedPage,
  mountPage,
  movePointer,
  openNotices,
  pageReady,
  panelElement,
  PAST_LEFT_X,
  PAST_RIGHT_X,
  popupsShown,
  pressStars,
  profileList,
  randomAnswer,
  ratingAnswer,
  ratingRequests,
  releasePointer,
  removeClipboard,
  resetPage,
  rightClick,
  settle,
  STARS_LEFT,
  starsShown,
  status,
  stubClipboard,
  stubExecCommand,
  stubLayoutSize,
  stubStarLayout,
  tapStars,
  TRAVEL_PROFILE,
  useStylesheet,
  VERSION_ANSWER,
  xFor
} from "./pageHarness";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const VIDEO = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};

const PHOTO = {
  ...VIDEO,
  id: "C:\\media\\beach.jpg",
  itemId: "item-photo",
  fileName: "beach.jpg",
  mediaType: "photo",
  durationSeconds: null as unknown as number
};

/** A random pick, which carries the video's loudness and peak when the scan measured them, and its rating. */
type PickedItem = typeof VIDEO & { integratedLoudness?: number; peakDb?: number; rating?: number };

const OTHER_VIDEO = {
  ...VIDEO,
  id: "C:\\media\\beach day.mp4",
  itemId: "item-other",
  fileName: "beach day.mp4"
};

const THIRD_VIDEO = {
  ...VIDEO,
  id: "C:\\media\\forest.mp4",
  itemId: "item-third",
  fileName: "forest.mp4"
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

/** Categories in their saved order: Places, Mood, then People. "Loose" has no category. Each tag's id differs from its name. */
const CATALOG = {
  categories: [
    { id: "cat-people", name: "People", sortOrder: 2 },
    { id: "cat-places", name: "Places", sortOrder: 0 },
    { id: "cat-mood", name: "Mood", sortOrder: 1 }
  ],
  tags: [
    { id: "t-bob", name: "Bob", categoryId: "cat-people" },
    { id: "t-beach", name: "Beach", categoryId: "cat-places" },
    { id: "t-calm", name: "Calm", categoryId: "cat-mood" },
    { id: "t-loose", name: "Loose", categoryId: "" }
  ],
  tagCounts: [],
  itemCount: 0
};

/** The server's item read for `played`, as the server keeps it once this play is recorded. */
function itemRow(played: typeof VIDEO, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: played.itemId,
    sourceId: "s1",
    fileName: played.fileName,
    fullPath: played.id,
    relativePath: played.fileName,
    mediaType: 0,
    durationSeconds: 65,
    playCount: 1,
    lastPlayedUtc: new Date().toISOString(),
    isFavorite: false,
    isBlacklisted: false,
    hasAudio: true,
    integratedLoudness: -23.4,
    peakDb: -1.2,
    tagIds: [],
    ...fields
  };
}

interface InfoPage {
  page: MountedPage;
  server: FakeServer;
  /** The server's item reads by item id, which a test changes as the server would. */
  items: Map<string, Record<string, unknown>>;
  /** The random picks still to answer, in order; the last one repeats. */
  picks: PickedItem[];
}

/** The page loads the library stats once the server is ready, for loudness normalization's baseline. */
const BASELINE_LOADS = 1;

async function mountInfo(
  options: { play?: boolean; items?: Record<string, unknown>[]; picks?: PickedItem[]; setup?: (server: FakeServer) => void } = {}
): Promise<InfoPage> {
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
  await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain(encodeURI(defaultStreamUrl(played).split("?")[0])));
  await settle();
}

/** Opens the panel's Info tab from the panel button and the tab row. */
async function openInfoTab(): Promise<void> {
  fireEvent.click(document.getElementById("right-panel-btn")!);
  await settle();
  fireEvent.click(document.getElementById("panel-tab-info")!);
  await settle();
}

function infoBody(): HTMLElement {
  return document.getElementById("info-body")!;
}

function section(heading: "Current file" | "Selected file" | "Library"): HTMLElement {
  return [...infoBody().querySelectorAll<HTMLElement>(".info-section")].find((part) => part.querySelector("h3")?.textContent === heading)!;
}

/** A section's text below its head, which holds its heading and Edit. */
function sectionBody(part: HTMLElement): string {
  return [...part.children]
    .filter((child) => !child.classList.contains("info-section-head"))
    .map((child) => child.textContent ?? "")
    .join("");
}

function rows(part = infoBody()): Record<string, string> {
  return Object.fromEntries([...part.querySelectorAll("dt")].map((dt) => [dt.textContent ?? "", dt.nextElementSibling?.textContent ?? ""]));
}

function cards(): Array<[string, string]> {
  return [...infoBody().querySelectorAll(".stat-card")].map((card) => [
    card.querySelector(".label")?.textContent ?? "",
    card.querySelector(".value")?.textContent ?? ""
  ]);
}

function tagChips(part = infoBody()): string[] {
  return [...part.querySelectorAll(".info-tag")].map((chip) => chip.textContent ?? "");
}

/** Each category's heading among the tags, found by its role, with the tags in the block it heads. */
function tagGroups(part = infoBody()): Array<[string, string[]]> {
  return within(part)
    .queryAllByRole("heading", { level: 4, hidden: true })
    .map((heading) => [heading.textContent ?? "", tagChips(heading.parentElement!)]);
}

function emit(page: MountedPage, eventType: string, payload: unknown): void {
  emitted += 1;
  page.stream().emit(eventType, emitted, payload);
}
let emitted = 0;

describe("Info tab", () => {
  beforeEach(() => {
    resetPage();
  });

  it("opens from the header's name, showing the current file", async () => {
    const { page } = await mountInfo();

    fireEvent.click(document.getElementById("now-playing-name")!);
    await settle();

    expect(panelElement().hidden).toBe(false);
    expect(document.getElementById("panel-tab-info")!.getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("panel-page-info")!.hidden).toBe(false);
    await waitFor(() => expect(rows().Plays).toBe("1"));
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("holiday clip");
    expect(section("Current file").querySelector(".info-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(page.server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-video" }]);
  });

  it("says nothing is playing, and shows the library's cards, which match the stats response", async () => {
    await mountInfo({ play: false });
    await openInfoTab();

    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(sectionBody(section("Current file"))).toBe(NOTHING_PLAYING_TEXT);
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

  it("Current file's Stop stops what plays, so the section says nothing is playing, and is disabled with its reason while nothing plays", async () => {
    await mountInfo();
    await openInfoTab();
    const stop = () => within(section("Current file")).getByRole("button", { name: "Stop", hidden: true }) as HTMLButtonElement;
    await waitFor(() => expect(rows().Plays).toBe("1"));
    expect([stop().disabled, stop().title]).toEqual([false, "Stop"]);

    await click(stop());

    expect(sectionBody(section("Current file"))).toBe(NOTHING_PLAYING_TEXT);
    expect(document.getElementById("now-playing")!.style.display).toBe("none");
    expect((document.getElementById("video") as HTMLVideoElement).style.display).toBe("none");
    expect([stop().disabled, stop().title]).toEqual([true, NOTHING_PLAYING_REASON]);
  });

  it.each([
    ["a measured video", { hasAudio: true, integratedLoudness: -23.4, peakDb: -1.2 }, ["Yes", "-23.4 LUFS", "-1.2 dBTP"]],
    ["a digitally silent track, sent as no audio", { hasAudio: false, integratedLoudness: undefined, peakDb: undefined }, ["No", "N/A", "N/A"]],
    ["a track without a peak", { hasAudio: true, integratedLoudness: -30, peakDb: undefined }, ["Yes", "-30.0 LUFS", "Not measured"]],
    ["a video without audio", { hasAudio: false, integratedLoudness: undefined, peakDb: undefined }, ["No", "N/A", "N/A"]],
    ["a video not scanned yet", { hasAudio: undefined, integratedLoudness: undefined, peakDb: undefined }, ["Unknown", "Unknown", "Not measured"]]
  ])("shows %s's audio, loudness, and true peak", async (_, fields, expected) => {
    await mountInfo({ items: [itemRow(VIDEO, fields)] });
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
    await mountInfo({ picks: [{ ...VIDEO, ...fields }] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(rows().Adjustment).toBe(expected));
  });

  it("shows the adjustment Off while normalization or Enhanced audio is off, and follows the settings as they change", async () => {
    await mountInfo({ picks: [{ ...VIDEO, integratedLoudness: -32.44, peakDb: -4 }] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Adjustment).toBe("+9.0 dB (limited by peak)"));

    const settingsTab = () => fireEvent.click(document.getElementById("panel-tab-settings")!);
    const infoTab = () => fireEvent.click(document.getElementById("panel-tab-info")!);
    const checkbox = (name: string) => screen.getByRole("checkbox", { name, hidden: true }) as HTMLInputElement;
    settingsTab();
    await settle();
    fireEvent.click(checkbox("Allow limiting"));
    await settle();
    infoTab();
    await waitFor(() => expect(rows().Adjustment).toBe("+3.0 dB (limited by peak)"));

    settingsTab();
    await settle();
    fireEvent.click(checkbox("Loudness normalization"));
    await settle();
    infoTab();
    await waitFor(() => expect(rows().Adjustment).toBe("Off"));

    settingsTab();
    await settle();
    fireEvent.click(checkbox("Loudness normalization"));
    fireEvent.click(checkbox("Enhanced audio"));
    await settle();
    infoTab();
    await waitFor(() => expect(rows().Adjustment).toBe("Off"));
  });

  it("follows a new play, and the server's favorite, blacklist, tag, and playback events", async () => {
    const { page, items } = await mountInfo({
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7, tagIds: ["t-beach"] })],
      picks: [VIDEO, OTHER_VIDEO]
    });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(rows().Plays).toBe("7"));
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("beach day");

    items.set("item-other", { ...items.get("item-other")!, isFavorite: true });
    emit(page, "itemStateChanged", { itemId: "item-other", path: OTHER_VIDEO.id, isFavorite: true, isBlacklisted: false, clientId: page.clientId() });
    await waitFor(() => expect(rows().Favorite).toBe("Yes"));

    items.set("item-other", { ...items.get("item-other")!, isFavorite: false, isBlacklisted: true });
    emit(page, "itemStateChanged", { itemId: "item-other", path: OTHER_VIDEO.id, isFavorite: false, isBlacklisted: true, clientId: page.clientId() });
    await waitFor(() => expect([rows().Favorite, rows().Blacklisted]).toEqual(["No", "Yes"]));

    items.set("item-other", { ...items.get("item-other")!, tagIds: ["t-beach", "t-calm"] });
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTagIds: ["t-calm"], removedTagIds: [] });
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));

    items.set("item-other", { ...items.get("item-other")!, playCount: 8 });
    emit(page, "playbackRecorded", { itemId: "item-other", playCount: 8, previousLastPlayedUtc: null });
    await waitFor(() => expect(rows().Plays).toBe("8"));
  });

  it("shows no rows for a new play until its own read lands, not the last file's", async () => {
    const { server } = await mountInfo({
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7 })],
      picks: [VIDEO, OTHER_VIDEO]
    });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    let release: () => void = () => {};
    server.on("POST", "/api/library/item", () => new Promise<Response>((resolve) => (release = () => resolve(json(itemRow(OTHER_VIDEO, { playCount: 7 }))))));
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(server.requests("POST", "/api/library/item")).toHaveLength(2));
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("beach day");
    expect(infoBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();

    release();
    await waitFor(() => expect(rows().Plays).toBe("7"));
    expect(ratingStars()).not.toBeNull();
  });

  it("shows the time before this play, from the play's event, and not from another device's play of another file", async () => {
    const { page } = await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    // Until the play's event comes, the item's own time stands in, which this play has already moved to now.
    await waitFor(() => expect(rows()["Last played"]).toBe("Just now"));

    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(Date.now() - 3 * DAY).toISOString() });
    await waitFor(() => expect(rows()["Last played"]).toBe("3 days ago"));

    emit(page, "playbackRecorded", { itemId: "item-other", playCount: 1, previousLastPlayedUtc: new Date(Date.now() - 2 * DAY).toISOString() });
    await settle();
    expect(rows()["Last played"]).toBe("3 days ago");
  });

  it("shows when the file was added and created, how long ago through months and years, or Unknown without them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    const dated = itemRow(VIDEO, { dateAddedUtc: new Date(2026, 6, 10, 9, 0, 0).toISOString(), dateCreatedUtc: new Date(2021, 2, 1, 8, 0, 0).toISOString() });
    const { page } = await mountInfo({ items: [dated, itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect([rows().Added, rows().Created]).toEqual(["3 months ago", "5 years ago"]));

    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(2026, 9, 22, 11, 58, 0).toISOString() });
    await waitFor(() => expect(rows()["Last played"]).toBe("2 minutes ago"));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("beach day"));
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
    await mountInfo({ play: false, items: [photo], picks: [PHOTO] });
    fireEvent.click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("beach"));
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
    const button = () => document.getElementById("info-exact-times-btn")!;
    const orange = () => currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim();
    const first = await mountInfo({ items: [dated, undated], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));

    expect(button().closest(".info-tab-header")).not.toBeNull();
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
    expect(localStorage.getItem("rr_device.info.exactTimes")).toBe("true");

    // A page refresh keeps it on, and a file without the times still says Never and Unknown.
    first.page.unmount();
    await mountInfo({ items: [dated, undated], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(times()).toEqual(exact));
    expect(button().classList.contains("active")).toBe(true);
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(times()).toEqual(["Never", "Unknown", "Unknown"]));

    fireEvent.click(button());
    await settle();
    expect(button().classList.contains("active")).toBe(false);
    expect(localStorage.getItem("rr_device.info.exactTimes")).toBe("false");
  });

  it("shows the file's tags under their categories' headings, in the Tags tab's order, from the catalog the Tags tab loaded, kept by its events", async () => {
    const { page, server } = await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-loose", "t-bob", "t-beach", "t-calm"] })] });
    await openInfoTab();
    fireEvent.click(document.getElementById("panel-tab-tags")!);
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
    fireEvent.click(document.getElementById("panel-tab-info")!);

    await waitFor(() =>
      expect(tagGroups()).toEqual([
        ["Places", ["Beach"]],
        ["Mood", ["Calm"]],
        ["People", ["Bob"]],
        ["Uncategorized", ["Loose"]]
      ])
    );
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);

    emit(page, "tagCatalogChanged", {
      reason: "reorder",
      categories: [
        { id: "cat-people", name: "People", sortOrder: 0 },
        { id: "cat-places", name: "Places", sortOrder: 1 },
        { id: "cat-mood", name: "Mood", sortOrder: 2 }
      ],
      tags: CATALOG.tags,
      merges: []
    });
    await waitFor(() =>
      expect(tagGroups()).toEqual([
        ["People", ["Bob"]],
        ["Places", ["Beach"]],
        ["Mood", ["Calm"]],
        ["Uncategorized", ["Loose"]]
      ])
    );
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);
  });

  it("leaves out of the file's tags those the active profile hides, itself or by their category, following a change to them", async () => {
    const travel = { ...TRAVEL_PROFILE, hiddenTagIds: ["t-beach"], hiddenCategoryIds: ["cat-mood"] };
    const { page } = await mountInfo({
      play: false,
      items: [itemRow(VIDEO, { tagIds: ["t-loose", "t-bob", "t-beach", "t-calm"] })],
      setup: (server) => server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, travel])))
    });
    // A switch stops what plays, so the file plays once the page is on Travel.
    await chooseProfile("Travel");
    await waitFor(() => expect(document.getElementById("profile-btn")!.title).toBe("Profile: Travel"));
    await playNext(VIDEO, "Tap to play, or open the panel to choose a preset or filter.");
    await openInfoTab();
    await waitFor(() => expect(tagChips()).toEqual(["Bob", "Loose"]));

    emit(page, "profilesChanged", { ...profileList([MAIN_PROFILE, { ...travel, hiddenCategoryIds: [] }]), clientId: "another-client" });
    await waitFor(() => expect(tagChips()).toEqual(["Calm", "Bob", "Loose"]));
    emit(page, "profilesChanged", { ...profileList([MAIN_PROFILE, { ...travel, hiddenTagIds: [], hiddenCategoryIds: [] }]), clientId: "another-client" });
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm", "Bob", "Loose"]));
  });

  it("loads the tag catalog itself when no tab has loaded it", async () => {
    const { server } = await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-bob", "t-beach"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Bob"]));
    expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toEqual([{ itemIds: [] }]);
  });

  it("names the file's tags from the catalog by their ids, leaving out an id the catalog lacks", async () => {
    await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-gone", "t-loose", "t-beach"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Loose"]));
  });

  it("follows another device's rename and merge of the file's tags, the merge as the server's read gives the surviving tag", async () => {
    const { page, items } = await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-calm", "t-bob"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Calm", "Bob"]));

    // A rename keeps the tag's id, so the file's tag takes its new name.
    const renamed = CATALOG.tags.map((tag) => (tag.id === "t-bob" ? { ...tag, name: "Robert" } : tag));
    emit(page, "tagCatalogChanged", { reason: "updateTag", categories: CATALOG.categories, tags: renamed, merges: [] });
    await waitFor(() => expect(tagChips()).toEqual(["Calm", "Robert"]));

    // Calm merged into Beach: the server's read gives the file Beach in its place.
    items.set(VIDEO.itemId, { ...items.get(VIDEO.itemId)!, tagIds: ["t-beach", "t-bob"] });
    emit(page, "tagCatalogChanged", {
      reason: "updateTag",
      categories: CATALOG.categories,
      tags: renamed.filter((tag) => tag.id !== "t-calm"),
      merges: [{ fromId: "t-calm", intoId: "t-beach" }]
    });
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Robert"]));
  });

  it("loads only while it shows, and a burst of events loads once, plus once more for events during a load", async () => {
    const { page, server } = await mountInfo();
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
    const { page, server } = await mountInfo();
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
    // The tab's library stats and the baseline loudness each load again.
    emit(page, "itemsRemoved", { itemIds: ["item-other"] });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 5));
    // The totals and the baseline count only enabled sources.
    emit(page, "sourceStateChanged", { sourceId: "source-1", isEnabled: false });
    await waitFor(() => expect(loads()).toBe(BASELINE_LOADS + 7));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(loads()).toBe(BASELINE_LOADS + 7);
  });

  it("loads nothing once the app unmounts, not even the load it was waiting to make", async () => {
    const { page, server } = await mountInfo();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await settle();
    expect(document.getElementById("panel-tab-info")!.getAttribute("aria-selected")).toBe("true");

    page.unmount();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(BASELINE_LOADS);
    expect(server.requests("POST", "/api/library/item")).toHaveLength(0);
  });

  it("says a failed first load once, in the Library section, and the current file keeps its name and path", async () => {
    const { server } = await mountInfo({ setup: (fake) => fake.on("GET", "/api/library/stats", () => status(500)) });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe("Info load failed."));
    expect(infoBody().querySelectorAll(".filter-hint.is-error")).toHaveLength(1);
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("holiday clip");
    expect(section("Current file").querySelector(".info-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(infoBody().querySelector("dl")).toBeNull();
    expect(server.logLines().some((line) => line.startsWith("status=Info load failed (HTTP 500)."))).toBe(true);
  });

  it("keeps what it showed when a later load fails", async () => {
    const { page, server } = await mountInfo();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));

    server.on("GET", "/api/library/stats", () => status(500));
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    await waitFor(() => expect(server.requests("GET", "/api/library/stats")).toHaveLength(BASELINE_LOADS + 2));
    await settle();
    expect(cards()).toHaveLength(12);
    expect(rows().Plays).toBe("1");
    expect(infoBody().querySelector(".filter-hint.is-error")).toBeNull();
  });

  it("loads the library's cards and shows only the name and path for a playing item no longer in the catalog", async () => {
    // A refresh drops a file gone from disk, and a duplicate's delete its file, so the item's read answers 404.
    const { server } = await mountInfo({ items: [] });
    fireEvent.click(document.getElementById("now-playing-name")!);

    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-video" }]);
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("holiday clip");
    expect(section("Current file").querySelector(".info-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(infoBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(infoBody().querySelector(".filter-hint.is-error")).toBeNull();
    expect(server.logLines().some((line) => line.startsWith("status=Info load failed"))).toBe(false);
  });

  it("shows the server's message while it runs without a library, and loads nothing", async () => {
    const message = "The catalog was saved by a newer version of ReelRoulette and was left unchanged.";
    const server = new FakeServer();
    server.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, libraryState: "newer", libraryMessage: message }));
    server.on("GET", "/api/library/stats", () => json(STATS));
    mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version")).toHaveLength(1));
    await settle();
    await openInfoTab();

    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe(`Running without a library. ${message}`));
    expect(sectionBody(section("Current file"))).toBe(NOTHING_PLAYING_TEXT);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(0);
    expect(document.querySelectorAll(".stat-card")).toHaveLength(0);
  });

  it("shows nothing in place of its info while the server asks for pairing, and the file keeps its name and path", async () => {
    const { page, server } = await mountInfo();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(rows().Plays).toBe("1");

    server.on("GET", "/api/library/stats", () => status(401));
    emit(page, "itemStateChanged", { itemId: "item-other", isFavorite: false, isBlacklisted: false });
    const pairingPrompt = screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
    await waitFor(() => expect(pairingPrompt.style.display).toBe("flex"));
    await settle();

    expect(infoBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(cards()).toHaveLength(0);
    expect(infoBody().querySelector(".filter-hint.is-error")).toBeNull();
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("holiday clip");
    expect(section("Current file").querySelector(".info-path code")?.textContent).toBe("C:\\media\\holiday clip.mp4");
    expect(server.logLines().some((line) => line.startsWith("status=Info load failed"))).toBe(false);
  });

  it("shows only the item's name and the file's path once the server turns out to run without a library while it plays", async () => {
    const { page, server } = await mountInfo();
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(ratingStars()).not.toBeNull());

    const message = "The catalog was saved by a newer version of ReelRoulette and was left unchanged.";
    server.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, libraryState: "newer", libraryMessage: message }));
    // The stream failing checks the version again.
    page.stream().fail();
    await waitFor(() => expect(section("Library").querySelector(".filter-hint.is-error")?.textContent).toBe(`Running without a library. ${message}`));

    expect(infoBody().querySelector("dl")).toBeNull();
    expect(ratingStars()).toBeNull();
    expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("holiday clip");
  });

  it("shows the file's tags, and nothing there for a file without tags", async () => {
    await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-beach"] }), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach"]));

    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(section("Current file").querySelector(".info-file-name")?.textContent).toBe("beach day"));
    await waitFor(() => expect(infoBody().querySelector("dl")).not.toBeNull());
    expect(infoBody().querySelector(".info-tags")).toBeNull();
    expect(section("Current file").textContent).not.toContain("None");
  });
});

/** A video whose item id needs encoding in a route. */
const ENCODED_VIDEO = { ...VIDEO, itemId: "item 7/a" };
const SHOW_IN_FILE_MANAGER_ROUTE = "/api/show-in-file-manager/item%207%2Fa";

/** The server's version for a browser on the server machine, while it has a desktop to open its file manager in. */
function offerFileManager(server: FakeServer): void {
  server.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, capabilities: ["api.showInFileManager"] }));
}

/** Plays the video and opens the Info tab on it, with or without the server offering Show in File Manager. */
async function openOnFile(options: { fileManager: boolean; setup?: (server: FakeServer) => void }): Promise<InfoPage> {
  const page = await mountInfo({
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

/** The item's name in `part`, the Current file section's unless given, which has a menu. */
function fileName(part = infoBody()): HTMLElement {
  return part.querySelector<HTMLElement>(".info-file-name")!;
}

/** The path in `part`, the Current file section's unless given, which has a menu. */
function filePath(part = infoBody()): HTMLElement {
  return part.querySelector<HTMLElement>(".info-path")!;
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

describe("Info tab's file menus", () => {
  beforeEach(() => {
    resetPage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("open on the item's name and on its path with Copy title, Copy name, Copy path, and Show in File Manager, tinting the one pressed", async () => {
    await openOnFile({ fileManager: true });
    expect([fileName().classList.contains("menu-surface"), filePath().classList.contains("menu-surface")]).toEqual([true, true]);

    expect(menuLabels(await openMenuOn(fileName()))).toEqual(new Set(["Copy title", "Copy name", "Copy path", "Show in File Manager"]));
    expect([fileName().classList.contains("is-menu-target"), filePath().classList.contains("is-menu-target")]).toEqual([true, false]);

    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy title", "Copy name", "Copy path", "Show in File Manager"]));
    expect([fileName().classList.contains("is-menu-target"), filePath().classList.contains("is-menu-target")]).toEqual([false, true]);
  });

  it("leave out Show in File Manager while the server doesn't list it", async () => {
    await openOnFile({ fileManager: false });
    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy title", "Copy name", "Copy path"]));
  });

  it("open at a long press with a finger", async () => {
    await openOnFile({ fileManager: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    fireEvent.pointerDown(filePath(), { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 140 });
    await vi.advanceTimersByTimeAsync(500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy title", "Copy name", "Copy path", "Show in File Manager"]));
    expect(filePath().classList.contains("is-menu-target")).toBe(true);
  });

  it("close when another item plays, which the item's name and path stay shown for", async () => {
    await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO)], picks: [VIDEO, OTHER_VIDEO] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(rows().Plays).toBe("1"));
    const path = filePath();
    await openMenuOn(path);

    await playNext(OTHER_VIDEO);
    expect(filePath()).toBe(path);
    expect(fileName().textContent).toBe(fileNameStem(OTHER_VIDEO.fileName));
    expect(contextMenuShown()).toBeNull();
  });

  it("open on a playing item no longer in the catalog", async () => {
    await mountInfo({ items: [] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(cards()).toHaveLength(12));

    expect(infoBody().querySelector("dl")).toBeNull();
    expect(menuLabels(await openMenuOn(filePath()))).toEqual(new Set(["Copy title", "Copy name", "Copy path"]));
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

  it("Copy title copies the name it shows, an untitled file's name without the extension, and says so with it", async () => {
    const writeText = stubClipboard(() => Promise.resolve());
    const { server } = await openOnFile({ fileManager: false });

    await pickOn(fileName(), "Copy title");
    await waitFor(() => expect(writeText.mock.calls).toEqual([["holiday clip"]]));
    await waitFor(() => expect(popupsShown()).toHaveLength(1));
    expect(popupsShown()[0]!.endsWith(" | holiday clip")).toBe(true);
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
function ratingStars(part = infoBody()): HTMLElement | null {
  return part.querySelector<HTMLElement>(".rating");
}

/**
 * Plays the video, whose pick and read give it `rating`, with its stars laid out, and opens the Info tab on it, with
 * the server taking ratings as `reply` answers them. The first pick is the one played, and carries `rating` too.
 */
async function openRated(
  rating: number | null,
  options: { items?: Record<string, unknown>[]; picks?: PickedItem[]; reply?: (call: FetchCall) => Response | Promise<Response> } = {}
): Promise<InfoPage> {
  stubStarLayout();
  const [first, ...rest] = options.picks ?? [VIDEO];
  const info = await mountInfo({
    items: options.items ?? [itemRow(VIDEO, rating === null ? {} : { rating })],
    picks: [rating === null ? first! : { ...first!, rating }, ...rest],
    setup: (server) => server.on("POST", "/api/rating", options.reply ?? ratingAnswer)
  });
  fireEvent.click(document.getElementById("now-playing-name")!);
  await waitFor(() => expect(ratingStars()).not.toBeNull());
  return info;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Presses `key` on the page, as a shortcut: - and = step the playing file's rating half a star down or up. */
async function pressShortcut(key: string): Promise<void> {
  fireEvent.keyDown(document.body, { key });
  fireEvent.keyUp(document.body, { key });
  await settle();
}

describe("Info tab's tag menus", () => {
  beforeEach(() => {
    resetPage();
  });

  function infoTag(name: string): HTMLElement {
    const found = [...infoBody().querySelectorAll<HTMLElement>(".info-tag")].find((tag) => tag.textContent === name);
    if (!found) {
      throw new Error(`The Info tab shows no tag ${name}.`);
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
    await mountInfo({ items: [itemRow(VIDEO, { tagIds: ["t-beach", "t-calm"] })] });
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));
    expect(infoTag("Beach").classList.contains("menu-surface")).toBe(true);

    expect(menuLabels(await openMenuOn(infoTag("Beach")))).toEqual(new Set(["Filter by this tag", "Copy name"]));
    expect(infoTag("Beach").classList.contains("is-menu-target")).toBe(true);
    fireEvent.click(menuItemIn(contextMenuShown()!, "Filter by this tag"));
    await waitFor(() => expect(filterIncluded()).toEqual(["Beach"]));
    expect(document.getElementById("panel-page-filter")!.hidden).toBe(false);
    expect(document.querySelector("#filter-dialog [data-tab][aria-selected='true']")?.getAttribute("data-tab")).toBe("tags");
    expect(document.getElementById("filter-apply-btn")!.classList.contains("has-pending")).toBe(true);

    // Back on the Info tab, the tag the filter includes has only Copy name.
    fireEvent.click(document.getElementById("now-playing-name")!);
    await waitFor(() => expect(tagChips()).toEqual(["Beach", "Calm"]));
    expect(menuLabels(await openMenuOn(infoTag("Beach")))).toEqual(new Set(["Copy name"]));
    expect(await copiedBy("Copy name")).toEqual(["Beach"]);
    expect(menuLabels(await openMenuOn(infoTag("Calm")))).toEqual(new Set(["Filter by this tag", "Copy name"]));
  });
});

describe("Info tab's rating", () => {
  beforeEach(() => {
    resetPage();
  });

  it("shows the file's rating in stars, with its Rating label", async () => {
    await openRated(3.5);

    const stars = ratingStars()!;
    expect(starsShown(stars)).toBe(3.5);
    const line = stars.closest(".info-rating")!;
    expect(line.querySelector(".info-rating-label")?.textContent).toBe("Rating");

    resetPage();
    await openRated(null);
    expect(starsShown(ratingStars()!)).toBe(0);
  });

  it("sets half a star less or the whole star on a click or tap on a star's left or right half, and clears it on the first star's left edge", async () => {
    const { page, server } = await openRated(null);

    await tapStars(ratingStars()!, xFor(3), "mouse");
    expect(starsShown(ratingStars()!)).toBe(3);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3 stars | holiday clip"]));

    // A second rating's popup replaces the first.
    await tapStars(ratingStars()!, xFor(1.5), "touch");
    expect(starsShown(ratingStars()!)).toBe(1.5);
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 1.5 stars | holiday clip"]));

    await tapStars(ratingStars()!, CLEAR_EDGE_X, "touch");
    expect(starsShown(ratingStars()!)).toBe(0);
    await waitFor(() => expect(popupsShown()).toEqual(["Rating cleared | holiday clip"]));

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
    const label = ratingStars()!.closest(".info-rating")!.querySelector(".info-rating-label")!;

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
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3.5 stars | holiday clip"]));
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
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 2.5 stars | holiday clip"]));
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
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 4 stars | holiday clip"]));
    expect(starsShown(ratingStars()!)).toBe(3);

    answers[1]!();
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 3 stars | holiday clip"]));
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
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 1 star | holiday clip"]));
    expect(ratingRequests(server)).toEqual([
      { itemId: "item-video", rating: 3, clientId: page.clientId() },
      { itemId: "item-video", rating: 1, clientId: page.clientId() }
    ]);
  });

  it("keeps a touch that starts on the stars their own, so it never scrolls the tab", async () => {
    useStylesheet();
    await openRated(2);

    expect(currentStyle(ratingStars()!).touchAction).toBe("none");
    expect(currentStyle(ratingStars()!.closest(".info-rating")!).touchAction).not.toBe("none");
  });
});

describe("Info tab's metadata", () => {
  beforeEach(() => {
    resetPage();
  });

  const TITLED = { ...VIDEO, title: "Rooftop at sunset" };
  const METADATA = { title: "Rooftop at sunset", releaseDate: "2019-06-01" };

  it("names the file by its title, with the rest of the metadata that's set as rows, which Copy title copies, while Copy name copies the file's name", async () => {
    const writeText = stubClipboard();
    await mountInfo({ picks: [TITLED], items: [itemRow(VIDEO, METADATA)] });
    await openInfoTab();
    const current = section("Current file");
    await waitFor(() => expect(rows(current).Plays).toBe("1"));

    expect(fileName(current).textContent).toBe("Rooftop at sunset");
    expect(rows(current)["Release date"]).toBe("2019-06-01");
    expect(Object.keys(rows(current))).not.toContain("Title");

    await pickOn(fileName(current), "Copy name");
    await pickOn(fileName(current), "Copy title");
    expect(writeText.mock.calls).toEqual([[VIDEO.fileName], ["Rooftop at sunset"]]);
  });

  it("loads again for another device's metadata change, so a cleared title names the file again", async () => {
    const { page, items } = await mountInfo({ picks: [TITLED], items: [itemRow(VIDEO, METADATA)] });
    await openInfoTab();
    const current = section("Current file");
    await waitFor(() => expect(rows(current)["Release date"]).toBe("2019-06-01"));

    items.set(VIDEO.itemId, itemRow(VIDEO, { releaseDate: "2020-01-15" }));
    emit(page, "itemMetadataChanged", {
      items: [{ itemId: VIDEO.itemId, sourceId: "s1", metadata: { title: null, releaseDate: "2020-01-15" } }],
      clientId: "another-client"
    });
    await waitFor(() => expect(rows(current)["Release date"]).toBe("2020-01-15"));
    expect(fileName(current).textContent).toBe(fileNameStem(VIDEO.fileName));
  });
});

describe("Info tab's metadata editor", () => {
  beforeEach(() => {
    resetPage();
    stubLayoutSize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const TITLED = { ...VIDEO, title: "Rooftop at sunset" };
  const METADATA = { title: "Rooftop at sunset", releaseDate: "2019-06-01" };

  function editButton(part: HTMLElement): HTMLButtonElement {
    return within(part).getByRole("button", { name: "Edit metadata", hidden: true }) as HTMLButtonElement;
  }

  function field(part: HTMLElement, label: string): HTMLInputElement {
    return within(part).getByLabelText(label) as HTMLInputElement;
  }

  function saveButton(part: HTMLElement): HTMLButtonElement {
    return within(part).getByRole("button", { name: "Save", hidden: true }) as HTMLButtonElement;
  }

  function editing(part: HTMLElement): boolean {
    return part.querySelector(".info-edit") !== null;
  }

  async function type(input: HTMLInputElement, text: string): Promise<void> {
    fireEvent.input(input, { target: { value: text } });
    await settle();
  }

  /** The Info tab's icon shows the unsaved-changes dot. */
  function tabDot(): boolean {
    const dot = document.getElementById("panel-tab-info")!.querySelector(".unsaved-dot");
    return dot !== null && !(dot as HTMLElement).hidden;
  }

  /** Plays the titled video and opens the Info tab's editor on it. */
  async function editCurrent(setup?: (server: FakeServer) => void): Promise<InfoPage & { current: HTMLElement }> {
    const info = await mountInfo({ picks: [TITLED, OTHER_VIDEO], items: [itemRow(VIDEO, METADATA), itemRow(OTHER_VIDEO)], setup });
    await openInfoTab();
    const current = section("Current file");
    await waitFor(() => expect(editButton(current).disabled).toBe(false));
    await click(editButton(current));
    return { ...info, current };
  }

  it("turns Current file's metadata into fields at its values, and Save sends only the fields changed and closes once the server takes them", async () => {
    let answered: unknown = null;
    const { page, server, items, current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", (call) => {
        answered = call.body;
        return json({ itemId: VIDEO.itemId, metadata: { ...METADATA, title: "Sunset from the roof" }, revision: 9 });
      });
    });
    expect([field(current, "Title").value, field(current, "Release date").value]).toEqual(["Rooftop at sunset", "2019-06-01"]);
    // An empty title shows the file's name without the extension.
    expect(field(current, "Title").placeholder).toBe(fileNameStem(VIDEO.fileName));
    expect([saveButton(current).disabled, saveButton(current).title, tabDot()]).toEqual([true, NO_METADATA_CHANGE_REASON, false]);
    expect([editButton(current).disabled, editButton(current).title]).toEqual([true, EDITING_REASON]);

    await type(field(current, "Title"), "Sunset from the roof");
    expect([saveButton(current).disabled, saveButton(current).classList.contains("has-pending"), tabDot()]).toEqual([false, true, true]);
    await click(saveButton(current));
    await waitFor(() => expect(editing(current)).toBe(false));
    expect(answered).toEqual({ itemId: VIDEO.itemId, metadata: { title: "Sunset from the roof" }, clientId: page.clientId() });
    expect(server.requests("POST", "/api/metadata")).toHaveLength(1);
    expect(tabDot()).toBe(false);

    // This device's own event shows the change.
    items.set(VIDEO.itemId, itemRow(VIDEO, { ...METADATA, title: "Sunset from the roof" }));
    emit(page, "itemMetadataChanged", {
      items: [{ itemId: VIDEO.itemId, sourceId: "s1", metadata: { ...METADATA, title: "Sunset from the roof" } }],
      clientId: page.clientId()
    });
    await waitFor(() => expect(fileName(current).textContent).toBe("Sunset from the roof"));
    expect(rows(current)["Release date"]).toBe("2019-06-01");
  });

  it("clears an emptied title, so the file shows its name again", async () => {
    const { page, server, items, current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", () => json({ itemId: VIDEO.itemId, metadata: { ...METADATA, title: null }, revision: 9 }));
    });
    await type(field(current, "Title"), "  ");
    await click(saveButton(current));
    await waitFor(() => expect(editing(current)).toBe(false));
    expect(server.requests("POST", "/api/metadata").map((call) => call.body.metadata)).toEqual([{ title: null }]);
    items.set(VIDEO.itemId, itemRow(VIDEO, { ...METADATA, title: undefined }));
    emit(page, "itemMetadataChanged", {
      items: [{ itemId: VIDEO.itemId, sourceId: "s1", metadata: { ...METADATA, title: null } }],
      clientId: page.clientId()
    });
    await waitFor(() => expect(fileName(current).textContent).toBe(fileNameStem(VIDEO.fileName)));
    // Editing again starts the Title at the file's name without the extension.
    await waitFor(() => expect(editButton(current).disabled).toBe(false));
    await click(editButton(current));
    expect(field(current, "Title").value).toBe("holiday clip");
  });

  it("starts an untitled file's Title at its file's name without the extension, which kept or emptied leaves Save disabled, and saves an edited title", async () => {
    let answered: unknown = null;
    await mountInfo({
      picks: [VIDEO, OTHER_VIDEO],
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO)],
      setup: (server) =>
        server.on("POST", "/api/metadata", (call) => {
          answered = call.body;
          return json({ itemId: VIDEO.itemId, metadata: { title: "Holiday", releaseDate: null }, revision: 9 });
        })
    });
    await openInfoTab();
    const current = section("Current file");
    await waitFor(() => expect(editButton(current).disabled).toBe(false));
    await click(editButton(current));
    expect(field(current, "Title").value).toBe("holiday clip");
    expect([saveButton(current).disabled, saveButton(current).title, tabDot()]).toEqual([true, NO_METADATA_CHANGE_REASON, false]);
    for (const text of ["", " holiday clip "]) {
      await type(field(current, "Title"), text);
      expect([saveButton(current).disabled, tabDot()], text).toEqual([true, false]);
    }
    await type(field(current, "Title"), "Holiday");
    expect([saveButton(current).disabled, tabDot()]).toEqual([false, true]);
    await click(saveButton(current));
    await waitFor(() => expect(editing(current)).toBe(false));
    expect(answered).toMatchObject({ itemId: VIDEO.itemId, metadata: { title: "Holiday" } });
  });

  it("clears an emptied release date, its field showing how a day is written while it's empty", async () => {
    const { page, server, items, current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", () => json({ itemId: VIDEO.itemId, metadata: { ...METADATA, releaseDate: null }, revision: 9 }));
    });
    await type(field(current, "Release date"), "");
    expect(field(current, "Release date").placeholder).toBe(RELEASE_DATE_PLACEHOLDER);
    await click(saveButton(current));
    await waitFor(() => expect(editing(current)).toBe(false));
    expect(server.requests("POST", "/api/metadata").map((call) => call.body.metadata)).toEqual([{ releaseDate: null }]);
    items.set(VIDEO.itemId, itemRow(VIDEO, { ...METADATA, releaseDate: undefined }));
    emit(page, "itemMetadataChanged", {
      items: [{ itemId: VIDEO.itemId, sourceId: "s1", metadata: { ...METADATA, releaseDate: null } }],
      clientId: page.clientId()
    });
    await waitFor(() => expect([rows(current).Plays, rows(current)["Release date"]]).toEqual(["1", undefined]));
  });

  it("flags a release date that isn't a day, holding Save, and Discard changes drops the changes", async () => {
    const { server, current } = await editCurrent();
    await type(field(current, "Release date"), "2019-06");
    expect(current.querySelector(".vfield-icon")).not.toBeNull();
    expect([saveButton(current).disabled, saveButton(current).title]).toEqual([true, RELEASE_DATE_PROBLEM]);
    fireEvent.keyDown(field(current, "Release date"), { key: "Enter" });
    await settle();

    await click(within(current).getByRole("button", { name: DISCARD_CHANGES_LABEL, hidden: true }));
    expect(editing(current)).toBe(false);
    expect(rows(current)["Release date"]).toBe("2019-06-01");
    expect(server.requests("POST", "/api/metadata")).toHaveLength(0);
  });

  it("keeps what was typed when the server refuses it, saying why", async () => {
    const { current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", () => json({ error: "The library is being replaced." }, 409));
    });
    await type(field(current, "Title"), "Holiday");
    await click(saveButton(current));
    await waitFor(() => expect(openNotices()).toEqual([`${METADATA_UPDATE_FAILED}: The library is being replaced.`]));
    expect([editing(current), field(current, "Title").value, saveButton(current).disabled]).toEqual([true, "Holiday", false]);
  });

  it("stays on its item while another plays, and saves to it", async () => {
    const { server, current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", () => json({ itemId: VIDEO.itemId, metadata: { ...METADATA, releaseDate: "2020-01-15" }, revision: 9 }));
    });
    await type(field(current, "Release date"), "2020-01-15");
    await playNext(OTHER_VIDEO);
    expect([editing(current), fileName(current).textContent, field(current, "Release date").value]).toEqual([true, "Rooftop at sunset", "2020-01-15"]);
    await click(saveButton(current));
    expect(server.requests("POST", "/api/metadata").map((call) => call.body.itemId)).toEqual([VIDEO.itemId]);
    await waitFor(() => expect(fileName(current).textContent).toBe(fileNameStem(OTHER_VIDEO.fileName)));
  });

  it("says why Edit can't open: while the file's info loads, once its read finds it gone, and once a load fails", async () => {
    const { page, server, items } = await mountInfo({ picks: [VIDEO, OTHER_VIDEO, THIRD_VIDEO], items: [itemRow(OTHER_VIDEO), itemRow(THIRD_VIDEO)] });
    await openInfoTab();
    const current = section("Current file");
    await waitFor(() => expect([editButton(current).disabled, editButton(current).title]).toEqual([true, INFO_GONE_REASON]));

    const held: Array<() => void> = [];
    server.on("POST", "/api/library/item", (call) => new Promise<Response>((resolve) => held.push(() => resolve(json(items.get(call.body.id))))));
    await playNext(OTHER_VIDEO);
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    expect([editButton(current).disabled, editButton(current).title]).toEqual([true, INFO_LOADING_REASON]);
    held.splice(0).forEach((answer) => answer());
    await waitFor(() => expect([editButton(current).disabled, editButton(current).title]).toEqual([false, EDIT_METADATA_LABEL]));

    server.on("POST", "/api/library/item", (call) => json(items.get(call.body.id)));
    server.on("GET", "/api/library/stats", () => json({ error: "The library is busy." }, 503));
    await playNext(THIRD_VIDEO);
    await waitFor(() => expect([editButton(current).disabled, editButton(current).title]).toEqual([true, INFO_FAILED_REASON]));

    // The next load is under way again, whatever the last one did.
    server.on("GET", "/api/library/stats", () => json(STATS));
    server.on("POST", "/api/library/item", (call) => new Promise<Response>((resolve) => held.push(() => resolve(json(items.get(call.body.id))))));
    emit(page, "itemTagsChanged", { resolvedItemIds: [THIRD_VIDEO.itemId], addedTagIds: [], removedTagIds: [] });
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    expect(editButton(current).title).toBe(INFO_LOADING_REASON);
    held.splice(0).forEach((answer) => answer());
    await waitFor(() => expect(editButton(current).disabled).toBe(false));
  });

  it("keeps the fields typed while another device changes the item, and saves only them, keeping that device's change to the rest", async () => {
    const { page, server, items, current } = await editCurrent((server) => {
      server.on("POST", "/api/metadata", () => json({ itemId: VIDEO.itemId, metadata: { title: "Sunset from the roof", releaseDate: "2020-01-15" }, revision: 9 }));
    });
    await type(field(current, "Release date"), " 2020-01-15 ");
    const reads = server.requests("POST", "/api/library/item").length;
    items.set(VIDEO.itemId, itemRow(VIDEO, { ...METADATA, title: "Sunset from the roof" }));
    emit(page, "itemMetadataChanged", {
      items: [{ itemId: VIDEO.itemId, sourceId: "s1", metadata: { ...METADATA, title: "Sunset from the roof" } }],
      clientId: "another-client"
    });
    await waitFor(() => expect(server.requests("POST", "/api/library/item").length).toBeGreaterThan(reads));
    await settle();
    expect([editing(current), field(current, "Release date").value, field(current, "Title").value]).toEqual([true, " 2020-01-15 ", "Rooftop at sunset"]);

    await click(saveButton(current));
    expect(server.requests("POST", "/api/metadata").map((call) => call.body.metadata)).toEqual([{ releaseDate: "2020-01-15" }]);
  });

  it("Stop asks before it drops Current file's changes, stopping nothing when they're kept, and closes the editor once they go", async () => {
    const { current } = await editCurrent();
    await type(field(current, "Title"), "Holiday");
    const stop = () => within(current).getByRole("button", { name: "Stop", hidden: true });

    await click(stop());
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), "Cancel"));
    expect([editing(current), field(current, "Title").value, document.getElementById("now-playing")!.style.display]).toEqual([true, "Holiday", "block"]);

    await click(stop());
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), DISCARD_CHANGES.confirmLabel));
    expect([editing(current), sectionBody(current), document.getElementById("now-playing")!.style.display]).toEqual([false, NOTHING_PLAYING_TEXT, "none"]);
  });

  it("Stop in the player's menu closes Current file's editor, asking nothing while it holds no changes", async () => {
    const { current } = await editCurrent();

    rightClick(document.getElementById("video")!, 120, 140);
    await settle();
    await click(menuItemIn(contextMenuShown()!, "Stop"));

    expect(findDialog(DISCARD_CHANGES.message)).toBeNull();
    expect([editing(current), sectionBody(current)]).toEqual([false, NOTHING_PLAYING_TEXT]);
  });

  it("drops both editors on a profile switch, after asking about their changes", async () => {
    const { current } = await editCurrent((server) => server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE]))));
    fireEvent.click(document.getElementById("panel-tab-library")!);
    const tile = () => document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="${OTHER_VIDEO.itemId}"]`);
    await waitFor(() => expect(tile()).not.toBeNull());
    await pickOn(tile()!, "Edit metadata…");
    const selected = section("Selected file");
    await waitFor(() => expect(editing(selected)).toBe(true));
    await type(field(current, "Title"), "Holiday");

    await chooseProfile("Travel");
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), DISCARD_CHANGES.confirmLabel));
    await waitFor(() => expect([editing(current), editing(selected)]).toEqual([false, false]));
  });

  it("asks before Show info or Edit metadata… leaves Selected file's changes, which the question's Cancel keeps", async () => {
    await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO), itemRow(THIRD_VIDEO)] });
    fireEvent.click(document.getElementById("right-panel-btn")!);
    await settle();
    const tile = (file: typeof VIDEO) => document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="${file.itemId}"]`);
    const onTile = async (file: typeof VIDEO, label: string) => {
      fireEvent.click(document.getElementById("panel-tab-library")!);
      await waitFor(() => expect(tile(file)).not.toBeNull());
      await pickOn(tile(file)!, label);
    };
    const selected = () => section("Selected file");
    await onTile(OTHER_VIDEO, "Edit metadata…");
    await waitFor(() => expect(editing(selected())).toBe(true));
    await type(field(selected(), "Title"), "Holiday");

    await onTile(THIRD_VIDEO, "Show info");
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), "Cancel"));
    expect([editing(selected()), fileName(selected()).textContent, field(selected(), "Title").value]).toEqual([true, fileNameStem(OTHER_VIDEO.fileName), "Holiday"]);

    await onTile(THIRD_VIDEO, "Edit metadata…");
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), DISCARD_CHANGES.confirmLabel));
    await waitFor(() => expect(fileName(selected()).textContent).toBe(fileNameStem(THIRD_VIDEO.fileName)));
    // The editor starts over on the new item, its Title at the item's file's name without the extension.
    expect([editing(selected()), field(selected(), "Title").value]).toEqual([true, "forest"]);

    // Edit metadata… on the item it already edits keeps what was typed, without asking.
    await type(field(selected(), "Title"), "Forest");
    await onTile(THIRD_VIDEO, "Edit metadata…");
    expect(findDialog(DISCARD_CHANGES.message)).toBeNull();
    expect(field(selected(), "Title").value).toBe("Forest");
  });

  it("Edit metadata… in a tile's menu opens Selected file on the tile's item, ready to edit", async () => {
    await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { title: "Beach day out" })] });
    fireEvent.click(document.getElementById("right-panel-btn")!);
    await settle();
    fireEvent.click(document.getElementById("panel-tab-library")!);
    const tile = () => document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="${OTHER_VIDEO.itemId}"]`);
    await waitFor(() => expect(tile()).not.toBeNull());
    await pickOn(tile()!, "Edit metadata…");
    const selected = section("Selected file");
    await waitFor(() => expect(editing(selected)).toBe(true));
    expect(document.getElementById("panel-page-info")!.hidden).toBe(false);
    expect([fileName(selected).textContent, field(selected, "Title").value]).toEqual(["Beach day out", "Beach day out"]);
  });
});

describe("Info tab's selected file", () => {
  beforeEach(() => {
    resetPage();
    stubLayoutSize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const current = () => section("Current file");
  const selected = () => section("Selected file");
  const tile = (file: typeof VIDEO) => document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="${file.itemId}"]`)!;

  async function openLibraryTab(): Promise<void> {
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await waitFor(() => expect(tile(VIDEO)).not.toBeNull());
  }

  /** Picks Show info in the menu of the file's tile. */
  async function showInfo(file: typeof VIDEO): Promise<void> {
    await openLibraryTab();
    await pickOn(tile(file), "Show info");
  }

  /** Plays the video, rated 2 stars, and shows the info of the other video, played 7 times and in another source. */
  async function mountSelected(setup?: (server: FakeServer) => void): Promise<InfoPage> {
    const info = await mountInfo({
      items: [itemRow(VIDEO, { rating: 2 }), itemRow(OTHER_VIDEO, { playCount: 7, sourceId: "s2" }), itemRow(THIRD_VIDEO)],
      picks: [{ ...VIDEO, rating: 2 }, THIRD_VIDEO],
      setup
    });
    await showInfo(OTHER_VIDEO);
    await waitFor(() => expect([rows(current()).Plays, rows(selected()).Plays]).toEqual(["1", "7"]));
    return info;
  }

  it("names a file Show info chose by its title, while its menu's Copy name copies the file's name", async () => {
    const writeText = stubClipboard();
    await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { title: "Beach day out", releaseDate: "2019-06-01" })] });
    await showInfo(OTHER_VIDEO);
    await waitFor(() => expect(rows(selected())["Release date"]).toBe("2019-06-01"));
    expect([fileName(selected()).textContent, filePath(selected()).textContent]).toEqual(["Beach day out", OTHER_VIDEO.id]);
    await pickOn(fileName(selected()), "Copy name");
    expect(writeText.mock.calls).toEqual([[OTHER_VIDEO.fileName]]);
  });

  it("shows a tile's file from Show info at once and scrolls to it, again once Current file's info loads above it", async () => {
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView");
    const scrolled = () => scrolls.mock.contexts.filter((element) => element === selected()).length;
    try {
      await mountInfo({ items: [itemRow(VIDEO), itemRow(OTHER_VIDEO, { playCount: 7, tagIds: ["t-beach"] })] });
      expect(sectionBody(selected())).toBe(NOTHING_SELECTED_TEXT);

      await showInfo(OTHER_VIDEO);
      expect(document.getElementById("panel-page-info")!.hidden).toBe(false);
      expect([fileName(selected()).textContent, filePath(selected()).textContent]).toEqual(["beach day", "C:\\media\\beach day.mp4"]);
      expect([rows(selected()).Plays, rows(current())]).toEqual(["7", {}]);
      expect(scrolled()).toBe(1);
      // Its tags are named from the tag catalog, which the tab loads as it first shows.
      await waitFor(() => expect(tagChips(selected())).toEqual(["Beach"]));

      await waitFor(() => expect(rows(current()).Plays).toBe("1"));
      await waitFor(() => expect(scrolled()).toBe(2));
      // Only the playing file has an adjustment.
      expect(Object.keys(rows(current())).filter((label) => !(label in rows(selected())))).toEqual(["Adjustment"]);

      // The same file again scrolls to it again.
      await showInfo(OTHER_VIDEO);
      expect(scrolled()).toBe(3);
    } finally {
      scrolls.mockRestore();
    }
  });

  it("names the tags every selected file has from the catalog by their ids, under their categories' headings, leaving out an id the catalog lacks", async () => {
    await mountInfo({
      items: [itemRow(VIDEO), itemRow(OTHER_VIDEO), itemRow(THIRD_VIDEO)],
      setup: (server) =>
        server.on("POST", "/api/library/item-summary", (call) => {
          const none = { mixed: false, value: null };
          return json({
            count: call.body.itemIds.length,
            favoriteCount: 0,
            blacklistedCount: 0,
            playedCount: 0,
            details: {
              playCount: 0,
              lastPlayedUtc: null,
              videoCount: 0,
              durationSeconds: 0,
              dateAddedUtc: none,
              dateCreatedUtc: none,
              rating: none,
              hasAudio: none,
              releaseDate: none,
              title: none,
              tagIds: ["t-loose", "t-gone", "t-calm"]
            }
          });
        })
    });
    await openLibraryTab();
    await pickOn(tile(OTHER_VIDEO), "Select");
    await click(tile(THIRD_VIDEO));
    await click(within(document.getElementById("library-selection-bar")!).getByRole("button", { name: "Selection actions", hidden: true }));
    await click(menuItemIn(document.getElementById("library-selection-menu")!, "Show info"));

    const several = () => [...infoBody().querySelectorAll<HTMLElement>(".info-section")].find((part) => part.querySelector("h3")?.textContent === SELECTED_FILES_HEADING)!;
    await waitFor(() =>
      expect(tagGroups(several())).toEqual([
        ["Mood", ["Calm"]],
        ["Uncategorized", ["Loose"]]
      ])
    );
  });

  it("stays while another file plays, until Show info on another tile or a page reload", async () => {
    const { page } = await mountSelected();
    await playNext(THIRD_VIDEO);
    expect([fileName(current()).textContent, fileName(selected()).textContent]).toEqual(["forest", "beach day"]);

    await showInfo(VIDEO);
    expect(fileName(selected()).textContent).toBe("holiday clip");

    page.unmount();
    await mountInfo();
    expect(sectionBody(selected())).toBe(NOTHING_SELECTED_TEXT);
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

    change({ tagIds: ["t-calm"] });
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTagIds: ["t-calm"], removedTagIds: [] });
    await waitFor(() => expect(tagChips(selected())).toEqual(["Calm"]));

    change({ fileName: "renamed.mp4", fullPath: "D:\\moved\\renamed.mp4" });
    emit(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" }) });
    await waitFor(() => expect([fileName(selected()).textContent, filePath(selected()).textContent]).toEqual(["renamed", "D:\\moved\\renamed.mp4"]));

    // Clearing playback stats sends a resync.
    change({ playCount: 0, lastPlayedUtc: undefined });
    emit(page, "resyncRequired", { reason: "playback-stats-cleared" });
    await waitFor(() => expect([rows(selected()).Plays, rows(selected())["Last played"]]).toEqual(["0", "Never"]));
    expect([rows(current()).Plays, starsShown(ratingStars(current())!), tagChips(current())]).toEqual(["1", 2, []]);
  });

  it.each([
    ["its file is deleted", "itemsRemoved", { itemIds: ["item-other"] }],
    ["a refresh finds it gone", "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" }) }]
  ])("goes back to its placeholder once %s, which ends the Library's selection", async (_, eventType, payload) => {
    const { page, items } = await mountSelected();

    items.delete("item-other");
    emit(page, eventType, payload);
    await waitFor(() => expect(sectionBody(selected())).toBe(NOTHING_SELECTED_TEXT));
    expect(rows(current()).Plays).toBe("1");
    expect(within(selected()).getByRole("button", { name: "Clear selection", hidden: true }).hasAttribute("disabled")).toBe(true);
  });

  it("goes back to its placeholder on a profile switch, and a load under way undoes neither that nor a newer choice", async () => {
    const { page, server, items } = await mountSelected((fake) => fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE]))));
    const held: Array<() => void> = [];
    server.on("POST", "/api/library/item", (call) => new Promise<Response>((resolve) => held.push(() => resolve(json(items.get(call.body.id))))));
    const release = async () => {
      held.splice(0).forEach((answer) => answer());
      await settle();
    };
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTagIds: [], removedTagIds: [] });
    await waitFor(() => expect(held).toHaveLength(2));

    await showInfo(THIRD_VIDEO);
    await release();
    expect(fileName(selected()).textContent).toBe("forest");

    await waitFor(() => expect(held).toHaveLength(2));
    await chooseProfile("Travel");
    await waitFor(() => expect(sectionBody(selected())).toBe(NOTHING_SELECTED_TEXT));
    await release();
    expect(sectionBody(selected())).toBe(NOTHING_SELECTED_TEXT);
  });

  it("shows the playing file's latest play, while Current file shows the time before this play, both exact with Show exact times", async () => {
    const { page } = await mountInfo();
    emit(page, "playbackRecorded", { itemId: "item-video", playCount: 1, previousLastPlayedUtc: new Date(2026, 9, 12, 7, 8, 9).toISOString() });
    await showInfo(VIDEO);
    await waitFor(() => expect(rows(current()).Plays).toBe("1"));
    expect(rows(selected())["Last played"]).toBe("Just now");
    expect(rows(current())["Last played"]).not.toBe("Just now");

    fireEvent.click(document.getElementById("info-exact-times-btn")!);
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
    await waitFor(() => expect(popupsShown()).toEqual(["Rated 4 stars | beach day"]));
  });

  it("has a menu on its name and path that acts on it and stays open while another file starts to play", async () => {
    const writeText = stubClipboard(() => Promise.resolve());
    await mountSelected();
    expect(menuLabels(await openMenuOn(fileName(selected())))).toEqual(new Set(["Copy title", "Copy name", "Copy path"]));
    const menu = await openMenuOn(filePath(selected()));

    await playNext(THIRD_VIDEO);
    expect(contextMenuShown()).toBe(menu);
    fireEvent.click(menuItemIn(menu, "Copy path"));
    await waitFor(() => expect(writeText.mock.calls).toEqual([[OTHER_VIDEO.id]]));
  });

  it("shows only its name and path while the server asks for pairing", async () => {
    const { page, server } = await mountSelected();
    server.on("GET", "/api/library/stats", () => status(401));
    emit(page, "itemTagsChanged", { resolvedItemIds: ["item-other"], addedTagIds: [], removedTagIds: [] });

    await waitFor(() => expect(rows(selected())).toEqual({}));
    expect([fileName(selected()).textContent, ratingStars(selected())]).toEqual(["beach day", null]);
  });
});

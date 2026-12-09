// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DATE_FILTERS, DATE_YEARS_PROBLEM, filterHeldReason } from "../../filter/filterDialogModel";
import { FILTER_SUMMARY_LABEL, dateRangeSummary } from "../../filter/filterSummaryModel";
import { statusLogLine } from "../../logging/relayLogLines";
import type { Profile } from "../../profiles/profileModel";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import { createFakePresets, type FakePresets } from "../fakePresetServer";
import { REMOTE_CONNECTIONS_OFF } from "../serverReasons";
import {
  chooseProfile,
  CLEAR_EDGE_X,
  click,
  closeNotices,
  contextMenuShown,
  copiedBy,
  currentStyle,
  DEFAULT_VIEWPORT,
  FakeServer,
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
  pickPreset,
  pointerDown,
  pointerMove,
  pointerUp,
  popupsShown,
  presetSelect,
  profileList,
  randomAnswer,
  ratingRequests,
  resetPage,
  rightClick,
  selectedPresetLabel,
  settle,
  setViewport,
  starsShown,
  status,
  stubReducedMotion,
  stubRowLayout,
  stubScroller,
  stubStarLayout,
  tapStars,
  TRAVEL_PROFILE,
  unauthorizedLogLine,
  useStylesheet,
  VERSION_ANSWER,
  xFor
} from "./pageHarness";

const SOURCES = [
  { id: "source-1", displayName: "Movies", rootPath: "C:\\media\\movies", isEnabled: true },
  { id: "source-2", displayName: null, rootPath: "C:\\media\\photos", isEnabled: true },
  { id: "source-3", displayName: "Archive", rootPath: "D:\\archive", isEnabled: false }
];

const TAG_MODEL = {
  categories: [
    { id: "cat-people", name: "People", sortOrder: 1 },
    { id: "cat-places", name: "Places", sortOrder: 0 },
    { id: "cat-empty", name: "Empty", sortOrder: 2 },
    { id: "cat-mood", name: "Mood", sortOrder: 1 }
  ],
  tags: [
    { id: "t-beach", name: "Beach", categoryId: "cat-places" },
    { id: "t-alps", name: "alps", categoryId: "cat-places" },
    { id: "t-bob", name: "Bob", categoryId: "cat-people" },
    { id: "t-alice", name: "Alice", categoryId: "cat-people" },
    { id: "t-calm", name: "Calm", categoryId: "cat-mood" }
  ],
  tagCounts: [],
  itemCount: 0
};

/** A catalog change that leaves the catalog as the tag model has it, such as a category's new sort order. */
const CATALOG_UNCHANGED = { reason: "category", categories: TAG_MODEL.categories, tags: TAG_MODEL.tags, merges: [] };

const FAVORITES_PRESET = { id: "preset-favorites", kind: "filter" as const, name: "Favorites", filterState: { favoritesMode: "only" } };
const BEACH_PRESET = { id: "preset-beach", kind: "filter" as const, name: "Beach days", filterState: { includedTagIds: ["t-beach"] } };
const RECENT_PRESET = { id: "preset-recent", kind: "filter" as const, name: "Recent", filterState: { onlyNeverPlayed: true } };

/** A preset that sets something in every part of the dialog. */
const RICH_PRESET = {
  id: "preset-rich",
  kind: "filter" as const,
  name: "Rich",
  filterState: {
    favoritesMode: "only",
    mediaTypeFilter: 1,
    audioFilter: 2,
    includedSourceIds: ["source-1"],
    minDuration: "00:01:30",
    maxDuration: "01:01:40",
    globalMatchMode: false,
    categoryLocalMatchModes: { "cat-people": 1 },
    includedTagIds: ["t-beach"],
    excludedTagIds: ["t-bob"]
  }
};

const VIDEO_ITEM = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

/** The fake server keeps presets by id, answering the per-preset routes as the server does. */
function servePresets(server: FakeServer, initial: FakePresets["list"]): FakePresets {
  const presets = createFakePresets(initial);
  server.on("GET", "/api/presets", (call) => presets.answer("GET", call.path, call.body)!);
  server.fallback((call) => presets.answer(call.method, call.path, call.body));
  return presets;
}

interface FilterPage {
  page: MountedPage;
  server: FakeServer;
  presets: FakePresets;
}

/** Mounts the page against the sources, tags, and presets above, and waits for it to be ready. */
async function mountFilter(
  presetList: FakePresets["list"] = [],
  setup: (server: FakeServer) => void = () => {}
): Promise<FilterPage> {
  const server = new FakeServer();
  server.on("GET", "/api/sources", () => json(SOURCES));
  server.on("POST", "/api/tag-editor/model", () => json(TAG_MODEL));
  server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
  const presets = servePresets(server, presetList);
  setup(server);
  const page = mountPage({ server });
  await pageReady(server);
  await settle();
  return { page, server, presets };
}


/** Types `text` and leaves the field, as a user does before pressing a button. */
async function type(element: Element, text: string): Promise<void> {
  fireEvent.input(element, { target: { value: text } });
  fireEvent.change(element);
  await settle();
}

function dialog(): HTMLElement {
  return document.getElementById("filter-dialog") as HTMLElement;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function panel(): HTMLElement {
  return panelElement();
}

/** Whether the panel is open on the Filter tab. */
function isOpen(): boolean {
  return !panel().hidden && !byId("panel-page-filter").hidden;
}

/** A tab of the panel's own tab row, apart from the Filter tab's section tabs. */
function panelTab(name: "Library" | "Filter" | "Tags"): HTMLButtonElement {
  // A tab's name says so while it holds unsaved changes.
  return within(panel().querySelector(".panel-tablist") as HTMLElement).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true }) as HTMLButtonElement;
}

/** Opens the panel with the panel button, unless it is open, and chooses the Filter tab. */
async function chooseFilterTab(): Promise<void> {
  if (panel().hidden) {
    await click(byId("right-panel-btn"));
  }
  await click(panelTab("Filter"));
}

async function openDialog(): Promise<void> {
  await chooseFilterTab();
  await waitFor(() => expect(isOpen()).toBe(true));
}

/** Closes the panel with its Close. */
async function closePanel(): Promise<void> {
  await click(panelCloseButton());
  expect(panel().hidden).toBe(true);
}

function dialogButton(name: string | RegExp): HTMLButtonElement {
  return within(dialog()).getByRole("button", { name }) as HTMLButtonElement;
}

function applyButton(): HTMLButtonElement {
  return dialogButton("Apply");
}

function discardButton(): HTMLButtonElement {
  return dialogButton("Discard changes");
}

function clearAllButton(): HTMLButtonElement {
  return dialogButton("Clear all filters");
}

/** Apply's unsaved-changes dot. */
function applyDot(): HTMLElement {
  return applyButton().querySelector<HTMLElement>(".unsaved-dot")!;
}

/**
 * Whether Apply shows that the tab has changes to apply: orange, with its unsaved-changes dot, and enabled, as Discard
 * changes is. Without changes, it shows neither, and both are disabled.
 */
function applyShowsChanges(): boolean {
  const changes = applyButton().classList.contains("has-pending");
  expect(applyDot().hidden).toBe(!changes);
  expect(applyButton().disabled).toBe(!changes);
  expect(discardButton().disabled).toBe(!changes);
  return changes;
}

async function apply(): Promise<void> {
  await click(applyButton());
}

async function showTab(name: "General" | "Tags" | "Presets"): Promise<void> {
  await click(within(dialog()).getByRole("tab", { name }));
}

/** The shown tab's name, without the red icon a flagged field adds. */
function selectedTab(): string {
  const tab = within(dialog()).getByRole("tab", { selected: true });
  return Array.from(tab.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("");
}

/** Whether a section's tab shows the red icon of a flagged field, not counting one that is fading out. */
function tabMarked(name: "General" | "Tags" | "Presets"): boolean {
  const tab = within(dialog()).getByRole("tab", { name });
  const marked = tab.querySelector(".section-problem:not(.is-fading-out)") !== null;
  expect(tab.title).toBe(marked ? "A field here is not valid" : "");
  return marked;
}

/** A field's red icon, or null while it is not flagged, as while it fades out. */
function fieldIcon(field: HTMLElement): HTMLElement | null {
  return field.closest(".vfield")?.querySelector<HTMLElement>(".vfield-icon:not(.is-fading-out)") ?? null;
}

/** Whether a field shows its red icon, not counting one that is fading out. */
function flagged(field: HTMLElement): boolean {
  return fieldIcon(field) !== null;
}

/** The tooltip beside a flagged field's red icon, which says what the field expects. */
function tooltipOf(field: HTMLElement): HTMLElement | null {
  return field.closest(".vfield")?.querySelector<HTMLElement>(".vfield-tip") ?? null;
}

/** Whether a flagged field's tooltip shows, not counting one that is fading out. */
function tooltipShown(field: HTMLElement): boolean {
  const tip = tooltipOf(field);
  return !!tip && tip.classList.contains("is-shown") && !tip.classList.contains("is-fading-out");
}

/**
 * Whether a field holds the action, and whether the action shows it: the red badge of a flagged field, or the red dot
 * Add Preset and Update show in its place, not one fading out, or, for Apply, which has no badge, its unsaved-changes
 * dot turned red.
 */
function heldState(button: HTMLButtonElement): { held: boolean; marked: boolean } {
  const held = button.classList.contains("shows-problem");
  const dot = button.querySelector<HTMLElement>(".unsaved-dot");
  if (dot) {
    expect(button.querySelector(".btn-problem")).toBeNull();
    return { held, marked: !dot.hidden && button.classList.contains("shows-problem") };
  }
  return { held, marked: button.querySelector(".btn-problem:not(.is-fading-out), .held-dot:not(.is-fading-out)") !== null };
}

function heading(): string {
  return byId("filter-dialog-heading").textContent ?? "";
}

function box(label: string): HTMLInputElement {
  return within(dialog()).getByLabelText(label) as HTMLInputElement;
}

type FlagFilterName = "Favorites" | "Blacklisted";
type FlagMode = "off" | "only" | "excluded";

/** Found while its tab is hidden too, as `box` finds checkboxes. */
function flagSelect(name: FlagFilterName): HTMLSelectElement {
  return within(dialog()).getByRole("combobox", { name: `${name} filter`, hidden: true }) as HTMLSelectElement;
}

/** What a flag filter's row shows: its checkbox, its dropdown's choice, and whether the dropdown can be used. */
function flagRow(name: FlagFilterName): { checked: boolean; choice: string; disabled: boolean } {
  return { checked: box(name).checked, choice: flagSelect(name).value, disabled: flagSelect(name).disabled };
}

async function chooseFlag(name: FlagFilterName, choice: "only" | "excluded"): Promise<void> {
  fireEvent.change(flagSelect(name), { target: { value: choice } });
  await settle();
}

/** Sets a flag filter to a mode through its checkbox and dropdown. */
async function setFlag(name: FlagFilterName, mode: FlagMode): Promise<void> {
  if (box(name).checked !== (mode !== "off")) {
    await click(box(name));
  }
  if (mode !== "off") {
    await chooseFlag(name, mode);
  }
}

const FAVORITES_DEFAULT = { checked: false, choice: "only", disabled: true };
const BLACKLISTED_DEFAULT = { checked: true, choice: "excluded", disabled: false };

/** The Filter tab's tag chip named `name`, in the category titled `title` when given. */
function chip(name: string, title?: string): HTMLElement {
  const found = Array.from((title ? category(title) : dialog()).querySelectorAll<HTMLElement>(".tag-chip")).find(
    (candidate) => candidate.querySelector(".tag-chip-label")?.textContent === name
  );
  if (!found) {
    throw new Error(`No tag chip named ${name}.`);
  }
  return found;
}

function chipState(name: string, title?: string): string {
  const element = chip(name, title);
  const include = within(element).getByTitle("Include").classList.contains("is-selected");
  const exclude = within(element).getByTitle("Exclude").classList.contains("is-selected");
  if (element.classList.contains("state-all") && include && !exclude) {
    return "include";
  }
  if (element.classList.contains("state-none") && exclude && !include) {
    return "exclude";
  }
  if (!element.classList.contains("state-all") && !element.classList.contains("state-none") && !include && !exclude) {
    return "none";
  }
  throw new Error(`Tag chip ${name} shows a mixed state.`);
}

async function includeTag(name: string): Promise<void> {
  await click(within(chip(name)).getByTitle("Include"));
}

async function excludeTag(name: string): Promise<void> {
  await click(within(chip(name)).getByTitle("Exclude"));
}

function category(title: string): HTMLElement {
  const found = Array.from(dialog().querySelectorAll<HTMLElement>(".tag-category")).find(
    (candidate) => candidate.querySelector(".tag-category-name")?.textContent === title
  );
  if (!found) {
    throw new Error(`No tag category named ${title}.`);
  }
  return found;
}

function categoryTitles(): string[] {
  return Array.from(dialog().querySelectorAll(".tag-category-name")).map((node) => node.textContent ?? "");
}

function chipNames(title: string): string[] {
  return Array.from(category(title).querySelectorAll(".tag-chip-label")).map((node) => node.textContent ?? "");
}

function categoryGrid(title: string): HTMLElement {
  return category(title).querySelector(".tag-grid") as HTMLElement;
}

/** A category's match mode, by its accessible name. */
function matchMode(title: string): HTMLSelectElement {
  return within(category(title)).getByRole("combobox", { name: `Match mode for ${title}`, hidden: true }) as HTMLSelectElement;
}

function categoryToggle(title: string): HTMLButtonElement {
  return category(title).querySelector(".tag-category-toggle") as HTMLButtonElement;
}

/** A tag category's Search field. */
function searchField(title: string): HTMLInputElement {
  return within(category(title)).getByRole("searchbox", { name: `Search ${title}`, hidden: true }) as HTMLInputElement;
}

function presetSelectInDialog(): HTMLSelectElement {
  return byId<HTMLSelectElement>("filter-dialog-preset-select");
}

/** Chooses the preset Choose Preset names `name`, or Default for an empty name. Its options' values are ids. */
async function chooseInDialog(name: string): Promise<void> {
  const option = [...presetSelectInDialog().options].find((candidate) => (name ? candidate.textContent === name : candidate.value === ""));
  fireEvent.change(presetSelectInDialog(), { target: { value: option?.value ?? "no-such-preset" } });
  await settle();
}

/** The name of the preset Choose Preset has chosen, or empty for Default. */
function chosenInDialog(): string {
  const select = presetSelectInDialog();
  return select.value === "" ? "" : ([...select.options].find((option) => option.value === select.value)?.textContent ?? "");
}

function loadButton(): HTMLButtonElement {
  return byId<HTMLButtonElement>("filter-load-preset-btn");
}

/** Chooses a preset, or Default for an empty name, and loads its filter into the tab with Load. */
async function loadInDialog(name: string): Promise<void> {
  await chooseInDialog(name);
  await click(loadButton());
}

function presetRows(): string[] {
  return Array.from(dialog().querySelectorAll(".preset-name")).map((node) => node.textContent ?? "");
}

function presetRow(name: string): HTMLElement {
  const found = Array.from(dialog().querySelectorAll<HTMLElement>(".preset-row")).find(
    (candidate) => candidate.querySelector(".preset-name")?.textContent === name
  );
  if (!found) {
    throw new Error(`No preset row named ${name}.`);
  }
  return found;
}

function presetHandle(name: string): HTMLButtonElement {
  return within(presetRow(name)).getByRole("button", { name: `Reorder ${name}` }) as HTMLButtonElement;
}

/**
 * Drags a preset by its handle `places` rows down, or up when negative, with the preset rows laid out 40 px tall, one
 * under another: pressed at its middle, moved past the start distance, and dropped just past the middle of the row it
 * lands on.
 */
async function dragPreset(name: string, places: number): Promise<void> {
  stubRowLayout("#filter-dialog .preset-row", () => 40);
  const from = presetRows().indexOf(name);
  const start = from * 40 + 20;
  const past = Math.sign(places) * 10;
  pointerDown(presetHandle(name), start);
  await pointerMove(start + past);
  await pointerMove((from + places) * 40 + 20 + past);
  await pointerUp();
}

/** The in-app dialogs open, in document order: Edit Preset, inside the filter dialog, comes before a confirmation. */
function appDialogs(): HTMLDialogElement[] {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog"));
}

function topDialog(): HTMLDialogElement {
  return appDialogs().at(-1)!;
}

function buttonIn(container: HTMLElement, text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === text);
  if (!found) {
    throw new Error(`No ${text} button in the dialog.`);
  }
  return found;
}

/** Presses a button the way a browser does: it takes focus, then it is clicked. */
async function press(button: HTMLElement): Promise<void> {
  button.focus();
  fireEvent.click(button);
  await settle();
}

/** Opens a preset row's menu with a right-click on its name and returns it. */
async function openPresetMenu(name: string): Promise<HTMLElement> {
  rightClick(presetRow(name).querySelector(".preset-name")!);
  await settle();
  return contextMenuShown()!;
}

/** A source's row, the label around its checkbox. */
function sourceRow(label: string): HTMLLabelElement {
  return box(label).closest("label")!;
}

/** Opens a source's menu with a right-click on its row and returns it, or null when it has none. */
async function openSourceMenu(label: string): Promise<HTMLElement | null> {
  rightClick(sourceRow(label));
  await settle();
  return contextMenuShown();
}

/** Picks an item in the menu showing. */
async function pickInMenu(label: string): Promise<void> {
  await press(menuItemIn(contextMenuShown()!, label));
}

/** Opens Edit Preset from a preset row's menu and returns it. */
async function editPreset(name: string): Promise<HTMLDialogElement> {
  await openPresetMenu(name);
  await pickInMenu("Edit…");
  const edit = topDialog();
  expect(edit.querySelector("h3")?.textContent).toBe("Edit Preset");
  return edit;
}

/** Deletes a preset through Edit Preset, confirming. */
async function deletePreset(name: string): Promise<void> {
  const edit = await editPreset(name);
  await press(buttonIn(edit, "Delete"));
  await press(buttonIn(topDialog(), "Delete"));
  expect(appDialogs()).toEqual([]);
}

async function addPreset(name: string): Promise<void> {
  fireEvent.input(byId("filter-new-preset-name"), { target: { value: name } });
  await click(dialogButton("Add preset"));
}

/** Whether the page has relayed `text`, a message or a state with no message, whatever was playing. */
function relayed(server: FakeServer, text: string): boolean {
  return server.logLines().some((line) => line.startsWith(`status=${text} hasCurrent=`));
}

/** Expects the in-app notice to show `message`, alone, with the `last.log` line a message gets, then closes it. */
async function expectNotice(server: FakeServer, message: string, logText = message): Promise<void> {
  await waitFor(() => expect(openNotices()).toEqual([message]));
  await waitFor(() => expect(server.logLines()).toContain(statusLogLine(logText, null, 0)));
  await closeNotices();
  expect(openNotices()).toEqual([]);
}

/** The header's pairing prompt, found while it is hidden too. */
function pairingPrompt(): HTMLElement {
  return screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
}

function libraryQueries(server: FakeServer): any[] {
  return server.requests("POST", "/api/library/query").map((call) => call.body);
}

/** Asks for a random pick with Next and returns what it sent. */
async function nextPick(server: FakeServer): Promise<any> {
  await click(screen.getByRole("button", { name: "Next" }));
  const picks = server.requests("POST", "/api/random");
  return picks[picks.length - 1]!.body;
}

/** Applies the Filter tab and waits for the library to start over with the new filter. Beside the player it stays open. */
async function applyAndWait(server: FakeServer): Promise<any> {
  const before = libraryQueries(server).length;
  await apply();
  await waitFor(() => expect(libraryQueries(server).length).toBe(before + 1));
  expect(isOpen()).toBe(true);
  // A second Apply within a second relays nothing more, as the relay holds back a repeat.
  await waitFor(() => expect(relayed(server, "Filters applied.")).toBe(true));
  return libraryQueries(server)[before].filterState;
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    keys.push(storage.key(i) ?? "");
  }
  return keys.sort();
}

beforeEach(() => {
  resetPage();
});

describe("opening and closing", () => {
  it("opens on General from the panel's Filter tab after loading sources, tags, and presets", async () => {
    const { server } = await mountFilter([FAVORITES_PRESET]);
    const presetLoads = server.requests("GET", "/api/presets").length;
    expect(isOpen()).toBe(false);

    await openDialog();

    expect(server.requests("GET", "/api/sources")).toHaveLength(1);
    expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toEqual([{ itemIds: [] }]);
    expect(server.requests("GET", "/api/presets")).toHaveLength(presetLoads + 1);
    expect(heading()).toBe("Preset: Default");
    expect(selectedTab()).toBe("General");
    expect(byId("filter-panel-general").style.display).toBe("block");
    expect(byId("filter-panel-tags").style.display).toBe("none");
    expect(byId("filter-panel-presets").style.display).toBe("none");
    expect(applyShowsChanges()).toBe(false);
  });

  it("has Clear all filters, Discard changes, and Apply, each with its tooltip", async () => {
    await mountFilter();
    await openDialog();
    const footer = dialog().querySelector(".preset-tab-footer")!;
    expect(
      new Set(Array.from(footer.querySelectorAll("button")).map((button) => [button.id, button.getAttribute("aria-label"), button.title]))
    ).toEqual(
      new Set([
        ["filter-clear-all-btn", "Clear all filters", "Clear all filters"],
        ["filter-discard-btn", "Discard changes", "Discard changes"],
        ["filter-apply-btn", "Apply", "Apply"]
      ])
    );
    // Only Apply has a dot.
    expect(footer.querySelectorAll(".unsaved-dot")).toHaveLength(1);
  });

  it("its sections are 44 px tabs, the active one marked by aria-selected and a color the others don't have", async () => {
    await mountFilter();
    await openDialog();
    useStylesheet();
    const tabs = within(dialog()).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);

    const [general, tags] = tabs.map((tab) => currentStyle(tab));
    expect(general!.minHeight).toBe("44px");
    expect(general!.color).not.toBe(tags!.color);
  });

  it("keeps Choose Preset's row on one line, the dropdown shrinking to the room Load and Update leave", async () => {
    await mountFilter();
    await openDialog();
    useStylesheet();
    const select = dialog().querySelector("#filter-dialog-preset-select") as HTMLSelectElement;
    expect(getComputedStyle(select.parentElement!).flexWrap).toBe("nowrap");
    const chosen = getComputedStyle(select);
    expect([chosen.flexShrink, chosen.minWidth]).toEqual(["1", "0"]);
  });

  it("enables Apply and Discard changes, with Apply orange and its dot, only while there are changes, after a change put back and after Clear all too", async () => {
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    expect(applyShowsChanges()).toBe(false);

    await click(box("Only never played"));
    expect(applyShowsChanges()).toBe(true);
    await click(box("Only never played"));
    expect(applyShowsChanges()).toBe(false);

    // Rich is applied, so the default filter is a change.
    await click(clearAllButton());
    expect(applyShowsChanges()).toBe(true);
    await click(discardButton());
    expect(applyShowsChanges()).toBe(false);
    expect(heading()).toBe("Preset: Rich");
    expect(box("Videos only").checked).toBe(true);
  });

  it("disables Clear all filters while the filter is the default one, right after pressing it too, and not for a change to the preset list alone", async () => {
    await mountFilter([RICH_PRESET, FAVORITES_PRESET]);
    await openDialog();
    expect(clearAllButton().disabled).toBe(true);

    // A duration counts as its field reads, before the field is left, and text that isn't valid is a change.
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    for (const [text, disabled] of [["1:30", false], ["1:7x", false], ["", true]] as const) {
      fireEvent.input(min, { target: { value: text } });
      await settle();
      expect(clearAllButton().disabled, text).toBe(disabled);
    }

    await click(box("Only never played"));
    expect(clearAllButton().disabled).toBe(false);
    await click(clearAllButton());
    expect(clearAllButton().disabled).toBe(true);
    expect(box("Only never played").checked).toBe(false);

    await showTab("Presets");
    await dragPreset("Rich", 1);
    expect(applyShowsChanges()).toBe(true);
    expect(clearAllButton().disabled).toBe(true);
    await loadInDialog("Favorites");
    expect(clearAllButton().disabled).toBe(false);
  });

  it("switches tabs, showing the chosen panel and hiding the others", async () => {
    await mountFilter();
    await openDialog();

    await showTab("Presets");
    expect(selectedTab()).toBe("Presets");
    expect(byId("filter-panel-general").style.display).toBe("none");
    expect(byId("filter-panel-presets").style.display).not.toBe("none");
    await showTab("Tags");
    expect(selectedTab()).toBe("Tags");
    expect(byId("filter-panel-tags").style.display).not.toBe("none");
    expect(byId("filter-panel-presets").style.display).toBe("none");
  });

  it("the panel's Close and another tab keep its changes and its section, applying and saving nothing, and the changes show again", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
    const queries = libraryQueries(server).length;
    await openDialog();
    // Favorites excluded, which no preset has, so Draft can take it.
    await click(box("Favorites"));
    await chooseFlag("Favorites", "excluded");
    await showTab("Presets");
    await addPreset("Draft");
    await dragPreset("Favorites", 1);
    await deletePreset("Recent");
    expect(presetRows()).toEqual(["Beach days", "Favorites", "Draft"]);

    for (const [way, leaveTab] of [
      ["the panel's Close", closePanel],
      ["another tab", () => click(panelTab("Library"))]
    ] as Array<[string, () => Promise<void>]>) {
      await leaveTab();
      expect(appDialogs(), way).toEqual([]);
      await openDialog();
      expect(selectedTab(), way).toBe("Presets");
      expect(presetRows(), way).toEqual(["Beach days", "Favorites", "Draft"]);
      expect(applyShowsChanges(), way).toBe(true);
      await showTab("General");
      expect(flagRow("Favorites").checked, way).toBe(true);
      await showTab("Presets");
    }

    expect(presets.writes).toHaveLength(0);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect((await nextPick(server)).filterState.favoritesMode).toBe("off");
  });

  it("Discard changes drops its changes at once, without asking, and stays open, beside the player and as the overlay, showing the applied filter and the saved presets again", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
    const queries = libraryQueries(server).length;

    for (const [way, viewport] of [
      ["beside the player", DEFAULT_VIEWPORT],
      ["as the overlay", { width: 600, height: 800 }]
    ] as const) {
      await openDialog();
      await showTab("General");
      expect(discardButton().disabled, way).toBe(true);
      await click(box("Favorites"));
      await chooseFlag("Favorites", "excluded");
      expect(applyShowsChanges(), way).toBe(true);
      await showTab("Presets");
      expect(presetRows(), way).toEqual(["Favorites", "Beach days", "Recent"]);
      await addPreset("Draft");
      await dragPreset("Favorites", 1);
      await deletePreset("Recent");
      expect(presetRows(), way).toEqual(["Beach days", "Favorites", "Draft"]);
      setViewport(viewport);
      await settle();

      await click(discardButton());
      expect(appDialogs(), way).toEqual([]);
      expect(isOpen(), way).toBe(true);
      expect(selectedTab(), way).toBe("Presets");
      expect(presetRows(), way).toEqual(presets.list.map((preset) => preset.name));
      expect(applyShowsChanges(), way).toBe(false);
      await showTab("General");
      expect(flagRow("Favorites"), way).toEqual(FAVORITES_DEFAULT);
      await closePanel();
      setViewport(DEFAULT_VIEWPORT);
      await settle();
    }

    expect(presets.writes).toHaveLength(0);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect((await nextPick(server)).filterState.favoritesMode).toBe("off");
    await openDialog();
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(applyShowsChanges()).toBe(false);
    await showTab("Presets");
    expect(presetRows()).toEqual(presets.list.map((preset) => preset.name));
  });

  it("shows but loads nothing while the server runs without a library, nor on a server event, with no notice", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/sources", () => json(SOURCES));
    server.on("POST", "/api/tag-editor/model", () => json(TAG_MODEL));
    server.on("GET", "/api/version", () =>
      json({ ...VERSION_ANSWER, libraryState: "missing", libraryMessage: "The library file is missing." })
    );
    const page = mountPage({ server });
    await waitFor(() => expect(selectedPresetLabel()).toBe("Running without a library"));

    await chooseFilterTab();
    expect(isOpen()).toBe(true);
    page.stream().emit("tagCatalogChanged", 40, CATALOG_UNCHANGED);
    page.stream().emit("sourceStateChanged", 41, { sourceId: "source-1", isEnabled: false });
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS + 50));
    await settle();
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(0);
    expect(server.requests("GET", "/api/presets")).toHaveLength(0);
    expect(dialog().querySelector("input")).toBeNull();
    // Before the tab first loads, its footer has nothing to act on.
    expect([clearAllButton(), discardButton(), applyButton()].map((button) => button.disabled)).toEqual([true, true, true]);
    expect(applyDot().hidden).toBe(true);
    expect(openNotices()).toEqual([]);
  });

  it("says why when its sources or tags cannot load as it shows, and loads them when it shows again, while a server event's load that fails says nothing", async () => {
    let tagModelStatus = 200;
    let sourcesStatus = 500;
    const { page, server } = await mountFilter([], (server) => {
      server.on("GET", "/api/sources", () => (sourcesStatus === 200 ? json(SOURCES) : status(sourcesStatus)));
      server.on("POST", "/api/tag-editor/model", () =>
        tagModelStatus === 200 ? json(TAG_MODEL) : tagModelStatus === 403 ? json({ error: REMOTE_CONNECTIONS_OFF }, 403) : status(tagModelStatus)
      );
    });

    await chooseFilterTab();
    await expectNotice(server, "Filter load failed.", "Filter load failed (HTTP 500).");
    expect(isOpen()).toBe(true);
    expect(dialog().querySelector("input")).toBeNull();

    sourcesStatus = 200;
    tagModelStatus = 403;
    await click(panelTab("Library"));
    await chooseFilterTab();
    await expectNotice(server, `Filter load failed: ${REMOTE_CONNECTIONS_OFF}`, "Filter load failed (HTTP 403).");
    expect(dialog().querySelector("input")).toBeNull();

    tagModelStatus = 200;
    await click(panelTab("Library"));
    await chooseFilterTab();
    await waitFor(() => expect(dialog().querySelector("input")).not.toBeNull());
    expect(selectedTab()).toBe("General");
    expect(box("Movies (C:\\media\\movies)").checked).toBe(true);

    tagModelStatus = 503;
    page.stream().emit("tagCatalogChanged", 40, CATALOG_UNCHANGED);
    await waitFor(() => expect(server.logLines()).toContain("filter=event-load-failed status=503"));
    expect(openNotices()).toEqual([]);
    expect(box("Movies (C:\\media\\movies)").checked).toBe(true);
  });

  it("leaves the preset dropdown as it was when the server can't be reached", async () => {
    const { server } = await mountFilter([BEACH_PRESET]);
    const presetLabels = () => Array.from(presetSelect().options, (option) => option.textContent);
    expect(presetLabels()).toEqual(["Default", "Beach days"]);
    const unreachable = () => Promise.reject(new TypeError("Failed to fetch"));
    server.on("GET", "/api/sources", unreachable);
    server.on("POST", "/api/tag-editor/model", unreachable);
    server.on("GET", "/api/presets", unreachable);

    await chooseFilterTab();
    await expectNotice(server, "Filter load failed: Couldn't reach the server.", "Filter load failed: Couldn't reach the server.");
    expect(presetLabels()).toEqual(["Default", "Beach days"]);
  });

  it("says a tag model that isn't JSON, such as a proxy's page, is an unexpected response, naming its content type only in the log", async () => {
    const { server } = await mountFilter([], (server) => {
      server.on("POST", "/api/tag-editor/model", () => new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    });
    await chooseFilterTab();
    await expectNotice(
      server,
      "Filter load failed: The server sent an unexpected response.",
      "Filter load failed: The server sent an unexpected response (text/html)."
    );
    expect(dialog().querySelector("input")).toBeNull();
  });

  it.each([
    ["tag model", "POST", "/api/tag-editor/model"],
    ["sources", "GET", "/api/sources"]
  ] as const)("shows only the pairing prompt when its %s answers 401, and logs it", async (_name, method, path) => {
    const { server } = await mountFilter([], (server) => {
      server.on(method, path, () => status(401));
    });
    expect(pairingPrompt().style.display).toBe("none");

    await chooseFilterTab();
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    await click(panelTab("Library"));
    await chooseFilterTab();
    expect(server.requests(method, path)).toHaveLength(2);
    expect(openNotices()).toEqual([]);
    expect(server.logLines().some((line) => /^status=Filter load failed|^filter=event-load-failed/.test(line))).toBe(false);
    expect(dialog().querySelector("input")).toBeNull();
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine(`${method} ${path}`)));
  });

  it("says when there are no sources, tags, or presets", async () => {
    await mountFilter([], (server) => {
      server.on("GET", "/api/sources", () => json([]));
      server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await openDialog();

    expect(within(dialog()).getByText("No sources returned from server.")).toBeTruthy();
    await showTab("Tags");
    expect(within(dialog()).getByText("No tags yet. Add them in the Tags tab.")).toBeTruthy();
    expect(byId("filter-global-match")).toBeNull();
    await showTab("Presets");
    expect(within(dialog()).getByText("No presets")).toBeTruthy();
  });
});

describe("General tab", () => {
  it("shows the applied filter", async () => {
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();

    expect(heading()).toBe("Preset: Rich");
    expect(flagRow("Favorites")).toEqual({ checked: true, choice: "only", disabled: false });
    expect(flagRow("Blacklisted")).toEqual(BLACKLISTED_DEFAULT);
    expect(box("Only never played").checked).toBe(false);
    expect(box("Videos only").checked).toBe(true);
    expect(box("All (Videos and Photos)").checked).toBe(false);
    expect(box("Only videos without audio").checked).toBe(true);
    expect(box("Movies (C:\\media\\movies)").checked).toBe(true);
    expect(box("C:\\media\\photos").checked).toBe(false);
    expect(box("Archive (D:\\archive)").checked).toBe(false);
    expect(box("Archive (D:\\archive)").disabled).toBe(true);
    expect(byId<HTMLInputElement>("filter-min-dur-text").value).toBe("01:30");
    expect(byId<HTMLInputElement>("filter-max-dur-text").value).toBe("01:01:40");
  });

  it("shows Apply's changes after a change, and not once the change is undone", async () => {
    await mountFilter();
    await openDialog();

    await click(box("Favorites"));
    expect(applyShowsChanges()).toBe(true);
    expect(heading()).toBe("Preset: Default*");

    await click(box("Favorites"));
    expect(applyShowsChanges()).toBe(false);
    expect(heading()).toBe("Preset: Default");
  });

  it("applies to the library, the next random pick, and the preset dropdown", async () => {
    const { server } = await mountFilter();
    await openDialog();

    await click(box("Favorites"));
    await click(box("Only never played"));
    await click(box("Photos only"));
    await click(box("Only videos with audio"));
    const applied = await applyAndWait(server);

    const expected = { favoritesMode: "only", onlyNeverPlayed: true, mediaTypeFilter: 2, audioFilter: 1 };
    expect(applied).toMatchObject(expected);
    expect(libraryQueries(server).at(-1)).toMatchObject({ offset: 0, search: "" });
    const pick = await nextPick(server);
    expect(pick.filterState).toMatchObject(expected);
    expect(selectedPresetLabel()).toBe("Default*");
  });

  it("an empty duration means no limit, as its placeholder says", async () => {
    const { server } = await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    const max = byId<HTMLInputElement>("filter-max-dur-text");
    expect(min.placeholder).toBe("No minimum");
    expect(max.placeholder).toBe("No maximum");

    await type(min, "");
    expect(flagged(min)).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect(applyShowsChanges()).toBe(true);
    const applied = await applyAndWait(server);
    expect(applied.minDuration).toBeUndefined();
    expect(applied.maxDuration).toBe("01:01:40");

    await openDialog();
    expect(min.value).toBe("");
    await type(max, "");
    await type(max, "2:00");
    expect((await applyAndWait(server)).maxDuration).toBe("00:02:00");
  });

  it("flags a duration that is not valid as it is typed, with its red icon and its tooltip in the field", async () => {
    await mountFilter();
    await openDialog();
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    expect(fieldIcon(min)).toBeNull();

    for (const text of ["1:7x", "12abc", "1:75"]) {
      fireEvent.input(min, { target: { value: text } });
      await settle();
      expect(flagged(min), text).toBe(true);
      expect(tooltipOf(min)?.textContent, text).toBe("Use MM:SS, HH:MM:SS, or seconds.");
    }
    expect(min.closest(".vfield")?.contains(tooltipOf(min))).toBe(true);
    expect(within(dialog()).getAllByText("Use MM:SS, HH:MM:SS, or seconds.")).toHaveLength(1);
    expect(tabMarked("General")).toBe(true);

    fireEvent.input(min, { target: { value: "1:07" } });
    await settle();
    expect(fieldIcon(min)).toBeNull();
    expect(tabMarked("General")).toBe(false);
  });

  /** A red icon's or tooltip's state: shown, fading out while still rendered, or gone. */
  function fade(element: Element | null): "shown" | "fading" | "gone" {
    return !element ? "gone" : element.classList.contains("is-fading-out") ? "fading" : "shown";
  }

  /** The minimum duration's icon and shown tooltip, General's badge, and Add Preset's red dot. */
  function minimumMarks(min: HTMLInputElement): Array<"shown" | "fading" | "gone"> {
    const field = min.closest(".vfield")!;
    const general = within(dialog()).getByRole("tab", { name: "General" });
    const add = byId("filter-add-preset-btn");
    return [field.querySelector(".vfield-icon"), field.querySelector(".vfield-tip.is-shown"), general.querySelector(".section-problem"), add.querySelector(".held-dot")].map(fade);
  }

  it("fades a corrected duration's icon and tooltip, General's badge, and a held action's red dot out, rendered until they have faded", async () => {
    await mountFilter();
    await openDialog();
    // With a name, the duration holds Add Preset.
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    min.focus();
    await type(min, "abc");
    expect(minimumMarks(min)).toEqual(["shown", "shown", "shown", "shown"]);

    // Only the look lingers: Add Preset and the tab's title change at once, and the tooltip keeps the problem it said.
    await type(min, "1:07");
    expect(minimumMarks(min)).toEqual(["fading", "fading", "fading", "fading"]);
    expect([heldState(byId<HTMLButtonElement>("filter-add-preset-btn")).held, tabMarked("General")]).toEqual([false, false]);
    expect(min.closest(".vfield")!.querySelector(".vfield-tip")!.textContent).toBe("Use MM:SS, HH:MM:SS, or seconds.");

    // Flagged again while they fade, they show again.
    await type(min, "1:7x");
    expect(minimumMarks(min)).toEqual(["shown", "shown", "shown", "shown"]);
    await type(min, "");
    await waitFor(() => expect(minimumMarks(min)).toEqual(["gone", "gone", "gone", "gone"]));
  });

  it("with reduced motion, takes a corrected duration's icon and tooltip, General's badge, and a held action's red dot away at once", async () => {
    stubReducedMotion();
    await mountFilter();
    await openDialog();
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    min.focus();
    await type(min, "abc");
    expect(minimumMarks(min)).toEqual(["shown", "shown", "shown", "shown"]);
    await type(min, "1:07");
    expect(minimumMarks(min)).toEqual(["gone", "gone", "gone", "gone"]);
  });

  it("shows the tooltip while the field has focus, while the pointer is on the icon, and after a tap on the icon", async () => {
    await mountFilter();
    await openDialog();
    const max = byId<HTMLInputElement>("filter-max-dur-text");
    fireEvent.input(max, { target: { value: "abc" } });
    await settle();
    expect(tooltipShown(max)).toBe(false);

    max.focus();
    await settle();
    expect(tooltipShown(max)).toBe(true);
    max.blur();
    await settle();
    expect(tooltipShown(max)).toBe(false);

    fireEvent.pointerEnter(fieldIcon(max)!, { pointerType: "mouse" });
    await settle();
    expect(tooltipShown(max)).toBe(true);
    fireEvent.pointerLeave(fieldIcon(max)!, { pointerType: "mouse" });
    await settle();
    expect(tooltipShown(max)).toBe(false);

    fireEvent.pointerDown(fieldIcon(max)!, { pointerType: "touch" });
    await settle();
    expect(document.activeElement).toBe(max);
    expect(tooltipShown(max)).toBe(true);
  });

  it("holds Apply while a duration is not valid, with or without other changes, and moves to it without a message or log line", async () => {
    const { server } = await mountFilter();
    await openDialog();
    const queries = libraryQueries(server).length;
    const logsBefore = server.logLines().length;
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    const max = byId<HTMLInputElement>("filter-max-dur-text");

    await type(min, "abc");
    // A duration that isn't valid is a change, which Apply holds.
    expect(applyShowsChanges()).toBe(true);
    expect(heldState(applyButton())).toEqual({ held: true, marked: true });
    expect(applyButton().title).toBe("Correct the minimum duration to apply.");
    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(min);
    expect(isOpen()).toBe(true);
    expect(min.value).toBe("abc");

    await click(box("Only never played"));
    expect(applyShowsChanges()).toBe(true);
    await type(max, "1:75");
    await type(min, "90");
    expect(applyButton().title).toBe("Correct the maximum duration to apply.");
    await showTab("Presets");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(max);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    await type(max, "");
    expect(heldState(applyButton())).toEqual({ held: false, marked: false });
    expect(applyButton().title).toBe("Apply");
    const applied = await applyAndWait(server);
    expect(applied.minDuration).toBe("00:01:30");
    expect(applied.maxDuration).toBeUndefined();
  });

  it("flags a maximum duration below the minimum on Max, holding Apply, which moves to it, and not the same length in both", async () => {
    const { server } = await mountFilter();
    await openDialog();
    const queries = libraryQueries(server).length;
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    const max = byId<HTMLInputElement>("filter-max-dur-text");

    await type(max, "1:00");
    await type(min, "10:00");
    expect(flagged(min)).toBe(false);
    expect(flagged(max)).toBe(true);
    expect(tooltipOf(max)?.textContent).toBe("Use a maximum at or above the minimum.");
    expect(heldState(applyButton())).toEqual({ held: true, marked: true });
    expect(applyButton().title).toBe("Correct the maximum duration to apply.");
    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(max);
    expect(libraryQueries(server)).toHaveLength(queries);

    await type(min, "1:00");
    expect(flagged(max)).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect(await applyAndWait(server)).toMatchObject({ minDuration: "00:01:00", maxDuration: "00:01:00" });
  });

  it("a held Apply shows its dot in another color, with no badge, and its reason as its tooltip", async () => {
    await mountFilter();
    await openDialog();
    useStylesheet();
    await type(byId("filter-min-dur-text"), "abc");

    expect(applyButton().classList.contains("shows-problem")).toBe(true);
    expect(applyButton().querySelector(".btn-problem")).toBeNull();
    expect(applyDot().hidden).toBe(false);
    const heldColor = currentStyle(applyDot()).backgroundColor;
    expect(applyButton().title).toBe("Correct the minimum duration to apply.");
    expect(applyButton().getAttribute("aria-label")).toBe("Apply");

    await type(byId("filter-min-dur-text"), "1:30");
    expect(applyButton().classList.contains("shows-problem")).toBe(false);
    expect(currentStyle(applyDot()).backgroundColor).not.toBe(heldColor);
  });

  it("a held Apply moves to its field within the press, showing its section before it focuses the field, without preventScroll or a scroll first", async () => {
    await mountFilter();
    await openDialog();
    const min = byId<HTMLInputElement>("filter-min-dur-text");
    await type(min, "abc");
    await showTab("Tags");
    expect(byId("filter-panel-general").style.display).toBe("none");

    /** Each focus call, with whether it asked not to scroll and how General's section showed at that moment. */
    const focuses: Array<{ element: HTMLElement; preventScroll: boolean; general: string }> = [];
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      focuses.push({ element: this, preventScroll: options?.preventScroll === true, general: byId("filter-panel-general").style.display });
      focus.call(this, options);
    });
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView");
    try {
      // A browser's click, which no test helper wraps, so nothing renders between the press and its focus.
      applyButton().dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(document.activeElement).toBe(min);
      expect(focuses).toEqual([{ element: min, preventScroll: false, general: "block" }]);
      expect(scrolls).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }

    await settle();
    expect(selectedTab()).toBe("General");
    expect(byId("filter-panel-tags").style.display).toBe("none");
    expect(tooltipShown(min)).toBe(true);
  });

  it("marks a flagged section's tab with a badge out of its flow", async () => {
    await mountFilter();
    await openDialog();
    useStylesheet();
    await type(byId("filter-min-dur-text"), "abc");
    await showTab("Tags");

    const tab = within(dialog()).getByRole("tab", { name: "General" });
    expect(tabMarked("General")).toBe(true);
    const badge = tab.querySelector<HTMLElement>(".section-problem")!;
    const style = currentStyle(badge);
    expect(currentStyle(tab).position).toBe("relative");
    expect(style.position).toBe("absolute");
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    expect(selectedTab()).toBe("Tags");
  });

  it("loads a preset whose durations the server sends with fractional seconds as before", async () => {
    const fractional = {
      id: "preset-fraction",
      kind: "filter" as const,
      name: "Fraction",
      filterState: { minDuration: "00:01:30.5000000", maxDuration: "01:00:00.2500000" }
    };
    const { server } = await mountFilter([fractional]);
    await pickPreset("preset-fraction");
    await openDialog();
    expect(byId<HTMLInputElement>("filter-min-dur-text").value).toBe("01:30");
    expect(byId<HTMLInputElement>("filter-max-dur-text").value).toBe("01:00:00");
    expect(flagged(byId("filter-min-dur-text"))).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect(heading()).toBe("Preset: Fraction");

    // Apply needs a change, and the durations go with it as they were loaded.
    await click(box("Only never played"));
    const applied = await applyAndWait(server);
    expect(applied).toMatchObject({ minDuration: "00:01:30", maxDuration: "01:00:00" });
  });

  it("applies a duration typed just before Apply", async () => {
    const { server } = await mountFilter();
    await openDialog();

    fireEvent.input(byId("filter-max-dur-text"), { target: { value: "1:00:00" } });
    expect((await applyAndWait(server)).maxDuration).toBe("01:00:00");
  });

  it("keeps the preset it is named for while a duration that is not valid is left, and Apply keeps it", async () => {
    const short = { id: "preset-short", kind: "filter" as const, name: "Short", filterState: { maxDuration: "00:01:00" } };
    const { server } = await mountFilter([FAVORITES_PRESET, short]);
    await pickPreset("preset-short");
    await openDialog();
    expect(heading()).toBe("Preset: Short");
    const max = byId<HTMLInputElement>("filter-max-dur-text");

    // Without the duration, the filter would be the default one, named Default.
    await type(max, "abc");
    expect(heading()).toBe("Preset: Short*");
    await click(box("Only never played"));
    await click(box("Only never played"));
    expect(heading()).toBe("Preset: Short*");
    await type(max, "2:00");
    expect(heading()).toBe("Preset: Short*");

    expect((await applyAndWait(server)).maxDuration).toBe("00:02:00");
    expect(heading()).toBe("Preset: Short*");
    expect(selectedPresetLabel()).toBe("Short*");
  });

  it("stores only the checked sources, and no sources once all are checked", async () => {
    const { server } = await mountFilter();
    await openDialog();
    expect(box("Movies (C:\\media\\movies)").checked).toBe(true);
    expect(box("C:\\media\\photos").checked).toBe(true);
    expect(box("Archive (D:\\archive)").checked).toBe(true);

    await click(box("Movies (C:\\media\\movies)"));
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-2", "source-3"]);

    await openDialog();
    expect(box("Movies (C:\\media\\movies)").checked).toBe(false);
    await click(box("Movies (C:\\media\\movies)"));
    expect((await applyAndWait(server)).includedSourceIds).toEqual([]);
  });

  it("flags Sources while no enabled source is checked, with one icon, holding Apply, which moves to it", async () => {
    const { server } = await mountFilter();
    await openDialog();
    const queries = libraryQueries(server).length;
    const logsBefore = server.logLines().length;
    const movies = box("Movies (C:\\media\\movies)");
    const photos = box("C:\\media\\photos");
    // The disabled source stays checked, and doesn't count.
    expect(box("Archive (D:\\archive)")).toMatchObject({ checked: true, disabled: true });

    await click(movies);
    expect(flagged(movies)).toBe(false);
    await click(photos);
    expect(flagged(movies)).toBe(true);
    expect(tooltipOf(movies)?.textContent).toBe("Check at least one source.");
    expect(dialog().querySelectorAll(".vfield-icon")).toHaveLength(1);
    expect(tabMarked("General")).toBe(true);
    // It is a change, which the problem holds, rather than no change meaning every source.
    expect(applyShowsChanges()).toBe(true);
    expect(heldState(applyButton())).toEqual({ held: true, marked: true });
    expect(applyButton().title).toBe("Check at least one source to apply.");
    photos.focus();
    await settle();
    expect(tooltipShown(movies)).toBe(true);
    photos.blur();

    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(movies);
    expect(isOpen()).toBe(true);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    await click(photos);
    expect(flagged(movies)).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-2", "source-3"]);
  });

  it("counts unchecking the last enabled source as a change, which Apply holds, while the filter keeps the sources applied", async () => {
    const { server } = await mountFilter();
    await openDialog();
    await click(box("Movies (C:\\media\\movies)"));
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-2", "source-3"]);

    await openDialog();
    expect(applyShowsChanges()).toBe(false);
    await click(box("C:\\media\\photos"));
    expect(applyShowsChanges()).toBe(true);
    expect(heldState(applyButton())).toEqual({ held: true, marked: true });
    expect(applyButton().title).toBe("Check at least one source to apply.");
  });

  it("keeps every source unchecked, still flagged, when the tab loads its sources again on coming back to it", async () => {
    const { server } = await mountFilter();
    await openDialog();
    await click(box("Movies (C:\\media\\movies)"));
    await click(box("C:\\media\\photos"));
    expect(flagged(box("Movies (C:\\media\\movies)"))).toBe(true);

    await click(panelTab("Library"));
    await openDialog();
    await waitFor(() => expect(server.requests("GET", "/api/sources")).toHaveLength(2));
    await settle();
    expect(box("Movies (C:\\media\\movies)").checked).toBe(false);
    expect(box("C:\\media\\photos").checked).toBe(false);
    expect(flagged(box("Movies (C:\\media\\movies)"))).toBe(true);
    expect(heldState(applyButton())).toEqual({ held: true, marked: true });
  });
});

describe("Favorites and Blacklisted filters", () => {
  const MODES: readonly FlagMode[] = ["off", "only", "excluded"];
  const FILTERS: readonly FlagFilterName[] = ["Favorites", "Blacklisted"];

  /** The mode fields, as the WebUI writes them. */
  function written(favorites: FlagMode, blacklisted: FlagMode) {
    return { favoritesMode: favorites, blacklistedMode: blacklisted };
  }

  it("shows each as a checkbox and an only-or-excluded dropdown, Favorites off and Blacklisted excluded", async () => {
    await mountFilter();
    await openDialog();

    for (const [name, id] of [["Favorites", "filter-fav"], ["Blacklisted", "filter-bl"]] as const) {
      expect(box(name).id).toBe(id);
      expect(box(name).type).toBe("checkbox");
      expect(flagSelect(name).id).toBe(`${id}-mode`);
      expect(new Set(Array.from(flagSelect(name).options).map((option) => [option.value, option.textContent]))).toEqual(
        new Set([
          ["only", "only"],
          ["excluded", "excluded"]
        ])
      );
    }
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(flagRow("Blacklisted")).toEqual(BLACKLISTED_DEFAULT);
  });

  it("turns each dropdown off with its checkbox, keeping its choice until the checkbox is on again", async () => {
    const { server } = await mountFilter();
    await openDialog();

    await click(box("Favorites"));
    expect(flagRow("Favorites")).toEqual({ checked: true, choice: "only", disabled: false });
    await chooseFlag("Favorites", "excluded");
    await click(box("Favorites"));
    expect(flagRow("Favorites")).toEqual({ checked: false, choice: "excluded", disabled: true });
    expect(applyShowsChanges()).toBe(false);

    await chooseFlag("Blacklisted", "only");
    await click(box("Blacklisted"));
    expect(flagRow("Blacklisted")).toEqual({ checked: false, choice: "only", disabled: true });
    expect(applyShowsChanges()).toBe(true);

    await click(box("Favorites"));
    await click(box("Blacklisted"));
    expect(flagRow("Favorites")).toEqual({ checked: true, choice: "excluded", disabled: false });
    expect(flagRow("Blacklisted")).toEqual({ checked: true, choice: "only", disabled: false });
    expect(await applyAndWait(server)).toMatchObject(written("excluded", "only"));
  });

  it.each(FILTERS.flatMap((name) => MODES.map((mode) => [name, mode] as const)))(
    "applies and saves %s %s",
    async (name, mode) => {
      const { server, presets } = await mountFilter();
      const expected = name === "Favorites" ? written(mode, "excluded") : written("off", mode);
      await openDialog();

      // Apply needs a change, and a preset a filter other than the default one, which Favorites off and Blacklisted
      // excluded are.
      await click(box("Only never played"));
      // Set another mode first, so each mode is reached from a different one.
      await setFlag(name, mode === "only" ? "excluded" : "only");
      await setFlag(name, mode);
      expect(await applyAndWait(server)).toMatchObject(expected);
      expect((await nextPick(server)).filterState).toMatchObject(expected);

      await openDialog();
      await showTab("Presets");
      await addPreset("Flags");
      await applyAndWait(server);
      expect(presets.summaries()).toEqual(["add Flags"]);
      expect(presets.writes[0]!.body).toMatchObject({ name: "Flags", filterState: expected });
    }
  );

  it("Clear all filters shows Favorites off with only and Blacklisted on with excluded", async () => {
    await mountFilter();
    await openDialog();
    await setFlag("Favorites", "excluded");
    await setFlag("Blacklisted", "only");

    await click(clearAllButton());
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(flagRow("Blacklisted")).toEqual(BLACKLISTED_DEFAULT);
    // The applied filter is the default, so there is nothing to apply.
    expect(applyShowsChanges()).toBe(false);
  });

  it("choosing a preset shows its modes, with the default choice for a filter that is off", async () => {
    const pairs = MODES.flatMap((favorites) => MODES.map((blacklisted) => [favorites, blacklisted] as const));
    const list = pairs.map(([favorites, blacklisted]) => ({
      id: `preset-${favorites}-${blacklisted}`,
      kind: "filter" as const,
      name: `Favorites ${favorites}, Blacklisted ${blacklisted}`,
      filterState: { favoritesMode: favorites, blacklistedMode: blacklisted }
    }));
    await mountFilter(list);
    await openDialog();

    for (const [favorites, blacklisted] of pairs) {
      // A choice left with its checkbox off is not kept when a preset loads.
      await setFlag("Favorites", "excluded");
      await click(box("Favorites"));
      await setFlag("Blacklisted", "only");
      await click(box("Blacklisted"));
      // A filter no preset has, so Load has a filter to load.
      await click(box("Only never played"));
      await showTab("Presets");
      await loadInDialog(`Favorites ${favorites}, Blacklisted ${blacklisted}`);
      await showTab("General");
      expect(box("Only never played").checked).toBe(false);
      expect(flagRow("Favorites")).toEqual(
        favorites === "off" ? FAVORITES_DEFAULT : { checked: true, choice: favorites, disabled: false }
      );
      expect(flagRow("Blacklisted")).toEqual(
        blacklisted === "off" ? { checked: false, choice: "excluded", disabled: true } : { checked: true, choice: blacklisted, disabled: false }
      );
    }
  });
});

describe("Favorites only with Blacklisted only", () => {
  it("is flagged with one icon, and holds Apply, Add Preset, and Update", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Favorites");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await showTab("General");
    const queries = libraryQueries(server).length;
    const logsBefore = server.logLines().length;

    expect(flagRow("Favorites")).toMatchObject({ checked: true, choice: "only" });
    expect(flagged(flagSelect("Blacklisted"))).toBe(false);
    flagSelect("Blacklisted").focus();
    await chooseFlag("Blacklisted", "only");
    expect(flagged(flagSelect("Blacklisted"))).toBe(true);
    expect(tooltipOf(flagSelect("Blacklisted"))?.textContent).toBe("Nothing is both a favorite and blacklisted. Use excluded for one of them.");
    // The pick gave up focus, so only the red icon shows, and the tooltip waits for the pointer or a held action.
    expect(document.activeElement).toBe(document.body);
    expect(tooltipShown(flagSelect("Blacklisted"))).toBe(false);
    expect(dialog().querySelectorAll(".vfield-icon")).toHaveLength(1);
    expect(tabMarked("General")).toBe(true);
    const presetButton = (name: string) => within(dialog()).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
    for (const button of [applyButton(), presetButton("Add preset"), presetButton("Update preset")]) {
      expect(heldState(button), button.id).toEqual({ held: true, marked: true });
    }
    // Add Preset and Update show the red dot where Apply's sits, in place of the badge.
    for (const button of [presetButton("Add preset"), presetButton("Update preset")]) {
      expect(button.querySelector(".held-dot"), button.id).not.toBeNull();
      expect(button.querySelector(".btn-problem"), button.id).toBeNull();
    }
    expect(presetButton("Update preset").title).toBe("Change Favorites or Blacklisted first.");

    flagSelect("Favorites").focus();
    await settle();
    expect(tooltipShown(flagSelect("Blacklisted"))).toBe(true);

    for (const button of ["Update preset", "Add preset"]) {
      await showTab("Presets");
      await click(dialogButton(button));
      expect(selectedTab(), button).toBe("General");
      expect(document.activeElement, button).toBe(flagSelect("Blacklisted"));
    }
    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(presetRows()).toEqual(["Favorites"]);
    expect(presets.writes).toHaveLength(0);
    expect(libraryQueries(server)).toHaveLength(queries);
    // A field problem shows in its field, and isn't relayed.
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    await chooseFlag("Favorites", "excluded");
    expect(flagged(flagSelect("Blacklisted"))).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect(await applyAndWait(server)).toMatchObject({ favoritesMode: "excluded", blacklistedMode: "only" });
  });

  it("is not flagged while either filter is off", async () => {
    await mountFilter();
    await openDialog();
    await setFlag("Favorites", "only");
    await chooseFlag("Blacklisted", "only");
    expect(flagged(flagSelect("Blacklisted"))).toBe(true);
    await setFlag("Blacklisted", "off");
    expect(flagged(flagSelect("Blacklisted"))).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
  });
});

/** Min Rating's stars, found while their tab is hidden too, as `box` finds checkboxes. */
function minRatingStars(): HTMLElement {
  return dialog().querySelector<HTMLElement>(".min-rating-row .rating")!;
}

describe("Only unrated and Min Rating", () => {
  it("show Only files this browser can play as a checkbox, and Only unrated unchecked and Min Rating's stars empty for none", async () => {
    await mountFilter();
    await openDialog();
    expect(box("Only files this browser can play").type).toBe("checkbox");
    expect(box("Only unrated").checked).toBe(false);
    expect(starsShown(minRatingStars())).toBe(0);
  });

  it("the stars change only the tab's filter until Apply, never a rating, and a tap on the first star's left edge clears them", async () => {
    stubStarLayout();
    const { server } = await mountFilter();
    await openDialog();

    await tapStars(minRatingStars(), xFor(3.5));
    expect(starsShown(minRatingStars())).toBe(3.5);
    expect(applyShowsChanges()).toBe(true);
    expect((await nextPick(server)).filterState).not.toHaveProperty("minRating");

    await tapStars(minRatingStars(), xFor(3), "touch");
    expect(starsShown(minRatingStars())).toBe(3);
    expect(await applyAndWait(server)).toMatchObject({ minRating: 3, onlyUnrated: false });
    expect((await nextPick(server)).filterState).toMatchObject({ minRating: 3 });

    await tapStars(minRatingStars(), CLEAR_EDGE_X);
    expect(starsShown(minRatingStars())).toBe(0);
    expect(await applyAndWait(server)).not.toHaveProperty("minRating");
    expect(ratingRequests(server)).toEqual([]);
  });

  it("are flagged together on Only unrated with a minimum, with one icon, and hold Apply, Add Preset, and Update", async () => {
    stubStarLayout();
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Favorites");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await showTab("General");
    const queries = libraryQueries(server).length;
    const unrated = box("Only unrated");

    await click(unrated);
    expect(flagged(unrated)).toBe(false);
    await tapStars(minRatingStars(), xFor(5));
    // After the first press, which starts the audio stage and logs it.
    const logsBefore = server.logLines().length;
    expect(flagged(unrated)).toBe(true);
    expect(tooltipOf(unrated)?.textContent).toBe("Nothing unrated has a minimum rating. Clear one of them.");
    expect(dialog().querySelectorAll(".vfield-icon")).toHaveLength(1);
    expect(tabMarked("General")).toBe(true);
    const presetButton = (name: string) => within(dialog()).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
    for (const button of [applyButton(), presetButton("Add preset"), presetButton("Update preset")]) {
      expect(heldState(button), button.id).toEqual({ held: true, marked: true });
    }
    expect(applyButton().title).toBe("Clear Only unrated or Min Rating to apply.");
    expect(presetButton("Update preset").title).toBe("Clear Only unrated or Min Rating first.");
    expect(presetButton("Add preset").title).toBe("Clear Only unrated or Min Rating first.");
    // A pick on the stars gives focus to neither, so the tooltip waits for the pointer over the icon.
    expect(tooltipShown(unrated)).toBe(false);

    for (const button of ["Update preset", "Add preset"]) {
      await showTab("Presets");
      await click(dialogButton(button));
      expect(selectedTab(), button).toBe("General");
      expect(document.activeElement, button).toBe(unrated);
    }
    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(unrated);
    expect(presets.writes).toHaveLength(0);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    await tapStars(minRatingStars(), CLEAR_EDGE_X, "touch");
    expect(flagged(unrated)).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    const applied = await applyAndWait(server);
    expect(applied).toMatchObject({ onlyUnrated: true, favoritesMode: "only" });
    expect(applied).not.toHaveProperty("minRating");
  });

  it("are saved in a preset, and loading it shows them again", async () => {
    stubStarLayout();
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await tapStars(minRatingStars(), xFor(2.5));
    await showTab("Presets");
    await addPreset("Good ones");
    expect(await applyAndWait(server)).toMatchObject({ minRating: 2.5 });
    expect(presets.writes[0]!.body.filterState).toMatchObject({ minRating: 2.5, onlyUnrated: false });

    await click(clearAllButton());
    await showTab("General");
    expect(starsShown(minRatingStars())).toBe(0);
    await showTab("Presets");
    await loadInDialog("Good ones");
    await showTab("General");
    expect(starsShown(minRatingStars())).toBe(2.5);
    expect(heading()).toBe("Preset: Good ones");
  });
});

type DateFilterLabel = "Added" | "Created" | "Released";

/** Today on this device while a test chooses Custom range: 22 October 2026. */
const TODAY = new Date(2026, 9, 22, 12, 0, 0);

const RANGE_PRESET = {
  id: "preset-ranges",
  kind: "filter" as const,
  name: "Recently added",
  filterState: { addedRange: "last30Days", createdRange: { from: "2020-01-01", to: "2020-12-31" } }
};

function dateSelect(name: DateFilterLabel): HTMLSelectElement {
  return byId<HTMLSelectElement>(`filter-${name.toLowerCase()}`);
}

/** A custom range's From or To, which shows only while Custom range is chosen. */
function dateField(name: DateFilterLabel, end: "from" | "to"): HTMLInputElement {
  return byId<HTMLInputElement>(`filter-${name.toLowerCase()}-${end}`);
}

/** Chooses a date filter's range by its option value, on `TODAY`, which Custom range fills an empty date with. */
async function chooseRange(name: DateFilterLabel, value: string): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  try {
    fireEvent.change(dateSelect(name), { target: { value } });
  } finally {
    vi.useRealTimers();
  }
  await settle();
}

describe("Date Filter", () => {
  it("has Added, Created, and Released each a dropdown, Released with its own presets, with From and To only while Custom range is chosen", async () => {
    await mountFilter();
    await openDialog();
    const options = (name: DateFilterLabel) => new Set([...dateSelect(name).options].map((option) => [option.value, option.textContent]));
    for (const name of ["Added", "Created", "Released"] as const) {
      expect(within(dialog()).getByLabelText(name)).toBe(dateSelect(name));
      expect(dateSelect(name).value).toBe("");
      expect(byId(`filter-${name.toLowerCase()}-range`)).toBeNull();
    }
    for (const name of ["Added", "Created"] as const) {
      expect(options(name)).toEqual(
        new Set([
          ["", "Any time"],
          ["last7Days", "Last 7 days"],
          ["last30Days", "Last 30 days"],
          ["last90Days", "Last 90 days"],
          ["thisYear", "This year"],
          ["custom", "Custom range"]
        ])
      );
    }
    expect(options("Released")).toEqual(
      new Set([
        ["", "Any time"],
        ["thisYear", "This year"],
        ["lastYear", "Last year"],
        ["last5Years", "Last 5 years"],
        ["last10Years", "Last 10 years"],
        ["custom", "Custom range"]
      ])
    );

    await chooseRange("Created", "custom");
    expect(byId("filter-added-range")).toBeNull();
    for (const end of ["from", "to"] as const) {
      const field = dateField("Created", end);
      expect(field.type).toBe("date");
      expect(field.getAttribute("aria-label")).toBe(`Created ${end}`);
      expect([field.min, field.max]).toEqual(["1800-01-01", "2099-12-31"]);
      expect(field.closest(".date-range")?.id).toBe("filter-created-range");
    }
    await chooseRange("Created", "thisYear");
    expect(byId("filter-created-range")).toBeNull();
  });

  it("choosing Custom range fills an empty From and To with today, a date picker's change alone sets a date, and Apply sends each choice", async () => {
    const { server } = await mountFilter();
    await openDialog();

    await chooseRange("Added", "custom");
    expect([dateField("Added", "from").value, dateField("Added", "to").value]).toEqual(["2026-10-22", "2026-10-22"]);
    expect(fieldIcon(dateField("Added", "from"))).toBeNull();
    expect(heldState(applyButton()).held).toBe(false);
    expect(applyShowsChanges()).toBe(true);
    expect(heading()).toBe("Preset: Default*");

    // Some date pickers report only on change.
    fireEvent.change(dateField("Added", "from"), { target: { value: "2026-01-03" } });
    await settle();
    await chooseRange("Created", "last30Days");
    let applied = await applyAndWait(server);
    expect(applied.addedRange).toEqual({ from: "2026-01-03", to: "2026-10-22" });
    expect(Object.keys(applied.addedRange)).toEqual(["from", "to"]);
    expect(applied.createdRange).toBe("last30Days");
    expect((await nextPick(server)).filterState).toMatchObject({ addedRange: { from: "2026-01-03", to: "2026-10-22" }, createdRange: "last30Days" });

    // A date already there stays.
    await chooseRange("Created", "custom");
    await type(dateField("Created", "to"), "2026-03-31");
    await chooseRange("Created", "thisYear");
    await type(dateField("Added", "to"), "2026-01-31");
    await chooseRange("Created", "custom");
    expect([dateField("Created", "from").value, dateField("Created", "to").value]).toEqual(["2026-10-22", "2026-03-31"]);

    await chooseRange("Added", "");
    await chooseRange("Created", "");
    applied = await applyAndWait(server);
    expect(applied).not.toHaveProperty("addedRange");
    expect(applied).not.toHaveProperty("createdRange");
  });

  it("leaving Custom range keeps its dates until Apply, which sends the preset and drops them", async () => {
    const { server } = await mountFilter();
    await openDialog();

    await chooseRange("Added", "custom");
    await type(dateField("Added", "from"), "2026-01-03");
    await type(dateField("Added", "to"), "2026-03-31");
    await chooseRange("Added", "last7Days");
    expect(byId("filter-added-range")).toBeNull();
    await chooseRange("Added", "custom");
    expect([dateField("Added", "from").value, dateField("Added", "to").value]).toEqual(["2026-01-03", "2026-03-31"]);

    // Dates kept for another choice don't count, so the filter reads as Last 7 days.
    await chooseRange("Added", "last7Days");
    expect(await applyAndWait(server)).toMatchObject({ addedRange: "last7Days" });
    await chooseRange("Added", "custom");
    expect([dateField("Added", "from").value, dateField("Added", "to").value]).toEqual(["2026-10-22", "2026-10-22"]);
  });

  it("flags an empty date, a date outside 1800 to 2099, and a To before its From, holding Apply, Add Preset, and Update, and a held press moves to the date", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Favorites");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await showTab("General");
    await chooseRange("Added", "custom");
    const queries = libraryQueries(server).length;
    const logsBefore = server.logLines().length;
    const from = dateField("Added", "from");
    const to = dateField("Added", "to");
    const presetButton = (name: string) => within(dialog()).getByRole("button", { name, hidden: true }) as HTMLButtonElement;

    await type(from, "");
    expect(fieldIcon(from)).not.toBeNull();
    expect(tooltipOf(from)?.textContent).toBe("Choose a start date.");
    expect(fieldIcon(to)).toBeNull();
    expect(tabMarked("General")).toBe(true);
    expect(heading()).toBe("Preset: Favorites*");
    for (const button of [applyButton(), presetButton("Add preset"), presetButton("Update preset")]) {
      expect(heldState(button), button.id).toEqual({ held: true, marked: true });
    }
    expect(applyButton().title).toBe("Correct the Added dates to apply.");
    expect(presetButton("Add preset").title).toBe("Correct the Added dates first.");
    expect(presetButton("Update preset").title).toBe("Correct the Added dates first.");

    for (const button of ["Update preset", "Add preset"]) {
      await showTab("Presets");
      await click(dialogButton(button));
      expect(selectedTab(), button).toBe("General");
      expect(document.activeElement, button).toBe(from);
    }
    await showTab("Tags");
    await apply();
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(from);

    await type(from, "2026-10-23");
    expect(fieldIcon(from)).toBeNull();
    expect(fieldIcon(to)).not.toBeNull();
    expect(tooltipOf(to)?.textContent).toBe("Choose an end date on or after the start date.");
    await showTab("Tags");
    await apply();
    expect(document.activeElement).toBe(to);

    await type(to, "2100-01-01");
    expect(tooltipOf(to)?.textContent).toBe(DATE_YEARS_PROBLEM);
    await type(to, "");
    expect(tooltipOf(to)?.textContent).toBe("Choose an end date.");

    await chooseRange("Created", "custom");
    await type(dateField("Created", "from"), "1799-12-31");
    expect(tooltipOf(dateField("Created", "from"))?.textContent).toBe(DATE_YEARS_PROBLEM);
    expect(applyButton().title).toBe("Correct the Added dates to apply.");
    await type(to, "2026-12-31");
    expect(applyButton().title).toBe("Correct the Created dates to apply.");
    expect(presetButton("Update preset").title).toBe("Correct the Created dates first.");
    await showTab("Tags");
    await apply();
    expect(document.activeElement).toBe(dateField("Created", "from"));
    expect(presetRows()).toEqual(["Favorites"]);
    expect(presets.writes).toHaveLength(0);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    // Leaving Custom range clears its problems.
    await chooseRange("Created", "");
    expect(tabMarked("General")).toBe(false);
    expect(heldState(applyButton()).held).toBe(false);
    expect(await applyAndWait(server)).toMatchObject({ favoritesMode: "only", addedRange: { from: "2026-10-23", to: "2026-12-31" } });
  });

  it("are saved in a preset, which shows unstarred when picked or loaded, and Update keeps them", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, RANGE_PRESET]);
    await pickPreset("preset-ranges");
    expect(selectedPresetLabel()).toBe("Recently added");
    await openDialog();
    expect(heading()).toBe("Preset: Recently added");
    expect(dateSelect("Added").value).toBe("last30Days");
    expect(byId("filter-added-range")).toBeNull();
    expect(dateSelect("Created").value).toBe("custom");
    expect([dateField("Created", "from").value, dateField("Created", "to").value]).toEqual(["2020-01-01", "2020-12-31"]);
    expect(applyShowsChanges()).toBe(false);

    await click(box("Only never played"));
    expect(heading()).toBe("Preset: Recently added*");
    await showTab("Presets");
    await click(dialogButton("Update preset"));
    expect(heading()).toBe("Preset: Recently added");
    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["update preset-ranges"]);
    expect(presets.list[1]!.filterState).toMatchObject({
      onlyNeverPlayed: true,
      addedRange: "last30Days",
      createdRange: { from: "2020-01-01", to: "2020-12-31" }
    });
    await waitFor(() => expect(selectedPresetLabel()).toBe("Recently added"));

    await click(clearAllButton());
    await showTab("Presets");
    await loadInDialog("Recently added");
    expect(heading()).toBe("Preset: Recently added");
    await showTab("General");
    expect(dateSelect("Created").value).toBe("custom");
    expect(applyShowsChanges()).toBe(false);
  });

  it("keeps the preset it is named for while a custom date is typed or has a problem, and Apply keeps it", async () => {
    const q1 = { id: "preset-q1", kind: "filter" as const, name: "Q1", filterState: { addedRange: { from: "2026-01-03", to: "2026-03-31" } } };
    const { server } = await mountFilter([FAVORITES_PRESET, q1]);
    await pickPreset("preset-q1");
    await openDialog();
    expect(heading()).toBe("Preset: Q1");

    // A desktop browser's date field is empty while a part is cleared, and passes through years such as 0002 while a
    // year is typed. Without the range, the filter would be the default one, named Default.
    for (const text of ["", "0002-02-01", "0020-02-01", "0202-02-01", "2026-02-01"]) {
      await type(dateField("Added", "from"), text);
      expect(heading(), text).toBe("Preset: Q1*");
    }
    await click(box("Only never played"));
    await type(dateField("Added", "from"), "");
    await click(box("Only never played"));
    await type(dateField("Added", "from"), "2026-02-01");
    expect(heading()).toBe("Preset: Q1*");

    expect(await applyAndWait(server)).toMatchObject({ addedRange: { from: "2026-02-01", to: "2026-03-31" } });
    expect(heading()).toBe("Preset: Q1*");
    expect(selectedPresetLabel()).toBe("Q1*");
  });
});

/** The Library tab's Filters line. */
function filtersLineText(): string {
  return document.querySelector("#library-filter-summary .library-line-text")?.textContent ?? "";
}

const RECENT_RELEASES_PRESET = {
  id: "preset-recent-releases",
  kind: "filter" as const,
  name: "Recent releases",
  filterState: { releasedRange: "last5Years" }
};

/** Released's label, which the Filters line names it by. */
const RELEASED_LABEL = DATE_FILTERS.find(({ range }) => range === "released")!.label;

describe("Released", () => {
  it("applies each preset and a custom range reaching before 1970, named on the Filters line, holds Apply while the range ends before it starts, and Any time applies none", async () => {
    const { server } = await mountFilter();
    await openDialog();
    await chooseRange("Released", "last5Years");
    let applied = await applyAndWait(server);
    expect(applied.releasedRange).toBe("last5Years");
    expect((await nextPick(server)).filterState.releasedRange).toBe("last5Years");
    await waitFor(() => expect(filtersLineText()).toBe(`${FILTER_SUMMARY_LABEL}${RELEASED_LABEL} ${dateRangeSummary("last5Years")}`));
    for (const preset of ["thisYear", "lastYear", "last10Years"]) {
      await chooseRange("Released", preset);
      expect((await applyAndWait(server)).releasedRange, preset).toBe(preset);
    }

    await chooseRange("Released", "custom");
    const from = dateField("Released", "from");
    const to = dateField("Released", "to");
    expect(from.closest(".date-range")?.id).toBe("filter-released-range");
    await type(from, "1927-01-01");
    await type(to, "1926-12-31");
    expect([flagged(from), flagged(to)]).toEqual([false, true]);
    expect(heldState(applyButton()).held).toBe(true);
    expect(applyButton().title).toBe(filterHeldReason("apply", "releasedTo"));
    await type(to, "1969-12-31");
    expect(flagged(to)).toBe(false);
    applied = await applyAndWait(server);
    expect(applied.releasedRange).toEqual({ from: "1927-01-01", to: "1969-12-31" });
    expect(Object.keys(applied.releasedRange)).toEqual(["from", "to"]);

    await chooseRange("Released", "");
    applied = await applyAndWait(server);
    expect(applied).not.toHaveProperty("releasedRange");
    await waitFor(() => expect(document.getElementById("library-filter-summary")!.hidden).toBe(true));
  });

  it("is saved in a preset, which shows unstarred when picked, and Update keeps another choice", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, RECENT_RELEASES_PRESET]);
    await pickPreset("preset-recent-releases");
    expect(selectedPresetLabel()).toBe("Recent releases");
    await openDialog();
    expect(heading()).toBe("Preset: Recent releases");
    expect(dateSelect("Released").value).toBe("last5Years");
    expect(applyShowsChanges()).toBe(false);

    await chooseRange("Released", "last10Years");
    expect(heading()).toBe("Preset: Recent releases*");
    await showTab("Presets");
    await click(dialogButton("Update preset"));
    expect(heading()).toBe("Preset: Recent releases");
    await applyAndWait(server);
    expect(presets.list[1]!.filterState).toMatchObject({ releasedRange: "last10Years" });
  });
});

describe("Tags tab", () => {
  it("lists categories by sort order and name, each with its tags by name", async () => {
    await mountFilter();
    await openDialog();
    await showTab("Tags");

    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    expect((byId<HTMLSelectElement>("filter-global-match")).value).toBe("and");
  });

  it("each category's Search field shows only its tags that hold the typed text, keeping the others' and what the filter uses", async () => {
    await mountFilter();
    await openDialog();
    await showTab("Tags");
    await includeTag("Bob");

    await type(searchField("People"), "ALI");
    expect(chipNames("People")).toEqual(["Alice"]);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    expect(category("People").querySelector(".category-count")!.textContent).toBe("1");
    await type(searchField("People"), " ");
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    expect(chipState("Bob")).toBe("include");
  });

  it("include and exclude chips toggle and replace each other, and apply", async () => {
    const { server } = await mountFilter();
    await openDialog();
    await showTab("Tags");

    await includeTag("Beach");
    expect(chipState("Beach")).toBe("include");
    expect(applyShowsChanges()).toBe(true);
    await excludeTag("Beach");
    expect(chipState("Beach")).toBe("exclude");
    await excludeTag("Beach");
    expect(chipState("Beach")).toBe("none");
    expect(applyShowsChanges()).toBe(false);

    await includeTag("Alice");
    await excludeTag("Calm");
    await includeTag("Calm");
    await excludeTag("Bob");
    expect(chipState("Calm")).toBe("include");
    const applied = await applyAndWait(server);
    expect(applied.includedTagIds).toEqual(["t-alice", "t-calm"]);
    expect(applied.excludedTagIds).toEqual(["t-bob"]);
  });

  it("applies the category combination and each category's match mode", async () => {
    const { server } = await mountFilter();
    await openDialog();
    await showTab("Tags");
    expect(Array.from(matchMode("People").options).map((option) => option.textContent)).toEqual(["AND", "OR"]);

    fireEvent.change(byId("filter-global-match"), { target: { value: "or" } });
    await settle();
    expect(applyShowsChanges()).toBe(true);
    fireEvent.change(matchMode("People"), { target: { value: "1" } });
    await settle();

    const applied = await applyAndWait(server);
    expect(applied.globalMatchMode).toBe(false);
    expect(applied.categoryLocalMatchModes).toEqual({ "cat-people": 1 });

    await openDialog();
    await showTab("Tags");
    expect(byId<HTMLSelectElement>("filter-global-match").value).toBe("or");
    expect(matchMode("People").value).toBe("1");
    expect(matchMode("Places").value).toBe("0");
  });

  it("shows nothing for a filter tag the catalog lacks", async () => {
    const ghost = { id: "preset-ghost", kind: "filter" as const, name: "Ghost", filterState: { includedTagIds: ["t-beach", "t-ghost"] } };
    await mountFilter([ghost]);
    await pickPreset(ghost.id);
    await openDialog();
    await showTab("Tags");

    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    expect(chipState("Beach")).toBe("include");
    expect(dialog().querySelectorAll(".tag-chip.state-all")).toHaveLength(1);
    expect(applyShowsChanges()).toBe(false);
  });

  it("start collapsed, and the header's name or padding expands and collapses one, while its match mode keeps its own action", async () => {
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Tags");
    for (const title of categoryTitles()) {
      expect(categoryGrid(title).hidden, title).toBe(true);
      expect(categoryToggle(title).title, title).toBe("Expand category");
    }

    await click(categoryToggle("Places"));
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryToggle("Places").title).toBe("Collapse category");
    await click(category("Places").querySelector(".tag-category-header")!);
    expect(categoryGrid("Places").hidden).toBe(true);

    const mode = matchMode("People");
    await click(mode);
    fireEvent.change(mode, { target: { value: "0" } });
    await settle();
    expect(categoryGrid("People").hidden).toBe(true);
    expect(applyShowsChanges()).toBe(true);
  });

  it("remember on this device which are expanded, apart from the Tags tab's, after a page refresh too", async () => {
    const { page } = await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Tags");
    await click(categoryToggle("Places"));
    await click(categoryToggle("Mood"));
    expect(JSON.parse(localStorage.getItem("rr_device.filter.expandedTagCategories") ?? "")).toEqual(["cat-places", "cat-mood"]);
    expect(localStorage.getItem("rr_device.tags.expandedCategories")).toBeNull();

    await closePanel();
    await openDialog();
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryGrid("People").hidden).toBe(true);

    page.unmount();
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Tags");
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryGrid("Mood").hidden).toBe(false);
    expect(categoryGrid("People").hidden).toBe(true);
  });

  /** A category's count of its tags in use, and its unsaved-changes dot. */
  const count = (title: string) => category(title).querySelector<HTMLElement>(".category-count")!;
  const dot = (title: string) => category(title).querySelector<HTMLElement>(".category-dot")!;

  it("show, expanded and collapsed, how many of their tags the filter uses, and the dot while that differs from the applied filter", async () => {
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Tags");
    // Rich includes Beach and excludes Bob.
    expect([count("Places").hidden, count("Places").textContent, count("Places").title]).toEqual([false, "1", "1 tag in the filter"]);
    expect(count("Mood").hidden).toBe(true);
    expect(dot("Places").hidden).toBe(true);
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 1 tag in the filter");

    await click(categoryToggle("Places"));
    expect(categoryGrid("Places").hidden).toBe(false);
    expect([count("Places").hidden, count("Places").textContent]).toEqual([false, "1"]);
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 1 tag in the filter");
    await includeTag("alps");
    expect([count("Places").hidden, count("Places").textContent, count("Places").title]).toEqual([false, "2", "2 tags in the filter"]);
    expect(dot("Places").hidden).toBe(false);
    expect(dot("Places").title).toBe("Unsaved changes");
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 2 tags in the filter, unsaved changes");

    await click(categoryToggle("Places"));
    expect(categoryGrid("Places").hidden).toBe(true);
    expect([count("Places").hidden, count("Places").textContent]).toEqual([false, "2"]);
    expect(dot("Places").hidden).toBe(false);
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 2 tags in the filter, unsaved changes");
    expect(dot("People").hidden).toBe(true);

    // A count of 0 stays hidden, and out of the toggle's name, expanded too.
    await click(categoryToggle("Mood"));
    expect(categoryGrid("Mood").hidden).toBe(false);
    expect(count("Mood").hidden).toBe(true);
    expect(categoryToggle("Mood").getAttribute("aria-label")).toBe("Mood");
  });

  for (const state of ["collapsed", "expanded"] as const) {
    it(`clear a category's dot once Apply applies its change, with the category ${state}`, async () => {
      const { server } = await mountFilter();
      await openDialog();
      await showTab("Tags");
      await click(categoryToggle("Places"));
      await includeTag("Beach");
      if (state === "collapsed") {
        await click(categoryToggle("Places"));
      }
      expect(categoryGrid("Places").hidden).toBe(state === "collapsed");
      expect(dot("Places").hidden).toBe(false);

      await applyAndWait(server);
      expect(categoryGrid("Places").hidden).toBe(state === "collapsed");
      expect(dot("Places").hidden).toBe(true);
      expect([count("Places").hidden, count("Places").textContent]).toEqual([false, "1"]);
      expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 1 tag in the filter");
    });
  }

  it("name each category's match mode for its category, with Match mode as its tooltip", async () => {
    await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Tags");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    for (const title of categoryTitles()) {
      expect(matchMode(title).title, title).toBe("Match mode");
    }
  });
});

describe("Tags tab and the tag catalog", () => {
  /** The categories the Filter tab shows expanded. */
  const expandedTitles = () => categoryTitles().filter((title) => !categoryGrid(title).hidden);

  it("Filter by this tag expands only the category that holds the tag, though another category has a tag of its name", async () => {
    // A person named Beach, apart from the place.
    const model = { ...TAG_MODEL, tags: [...TAG_MODEL.tags, { id: "t-beach-person", name: "Beach", categoryId: "cat-people" }] };
    await mountFilter([], (server) => server.on("POST", "/api/tag-editor/model", () => json(model)));
    await click(byId("right-panel-btn"));
    await click(panelTab("Tags"));
    const people = await waitFor(() => {
      const found = [...byId("tag-editor-body").querySelectorAll<HTMLElement>(".tag-category")].find(
        (candidate) => candidate.querySelector(".tag-category-name")?.textContent === "People"
      );
      expect(found).toBeTruthy();
      return found!;
    });
    const beach = [...people.querySelectorAll<HTMLElement>(".tag-chip-label")].find((label) => label.textContent === "Beach")!;
    rightClick(beach);
    await settle();
    await click(menuItemIn(contextMenuShown()!, "Filter by this tag"));

    await waitFor(() => expect(chipState("Beach", "People")).toBe("include"));
    expect(chipState("Beach", "Places")).toBe("none");
    expect(expandedTitles()).toEqual(["People"]);
  });

  it("takes another device's merge and delete into the applied filter, its preset, the library, and the tab's unsaved changes", async () => {
    let model = TAG_MODEL;
    const { page, server, presets } = await mountFilter([BEACH_PRESET], (server) => server.on("POST", "/api/tag-editor/model", () => json(model)));
    await pickPreset(BEACH_PRESET.id);
    await openDialog();
    await showTab("Tags");
    await includeTag("Alice");
    await excludeTag("Calm");
    const queries = libraryQueries(server).length;

    // Beach merged into alps, which the server takes into the preset too.
    model = { ...TAG_MODEL, tags: TAG_MODEL.tags.filter((tag) => tag.id !== "t-beach") };
    presets.list = presets.list.map((preset) => (preset.id === BEACH_PRESET.id ? { ...preset, filterState: { includedTagIds: ["t-alps"] } } : preset));
    page.stream().emit("tagCatalogChanged", 40, { reason: "tag", categories: model.categories, tags: model.tags, merges: [{ fromId: "t-beach", intoId: "t-alps" }] });
    await waitFor(() => expect(chipState("alps")).toBe("include"));
    expect([chipState("Alice"), chipState("Calm"), applyShowsChanges()]).toEqual(["include", "exclude", true]);
    expect(selectedPresetLabel()).toBe("Beach days");
    await waitFor(() => expect(libraryQueries(server).length).toBe(queries + 1));
    expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-alps"]);

    // Calm deleted, with its category Mood.
    model = { ...model, categories: model.categories.filter((each) => each.id !== "cat-mood"), tags: model.tags.filter((tag) => tag.id !== "t-calm") };
    page.stream().emit("tagCatalogChanged", 41, { reason: "category", categories: model.categories, tags: model.tags, merges: [] });
    await waitFor(() => expect(categoryTitles()).toEqual(["Places", "People"]));
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS + 50));
    await settle();

    const applied = await applyAndWait(server);
    expect([applied.includedTagIds, applied.excludedTagIds]).toEqual([["t-alps", "t-alice"], []]);
    expect(presets.writes).toHaveLength(0);
  });

  it("follows a merge missed while events were down into the applied preset, though the catalog answers before the presets reload lands", async () => {
    let model = TAG_MODEL;
    const { page, server, presets } = await mountFilter([BEACH_PRESET], (server) => server.on("POST", "/api/tag-editor/model", () => json(model)));
    await pickPreset(BEACH_PRESET.id);
    await openDialog();
    await showTab("Tags");
    expect(chipState("Beach")).toBe("include");

    // Beach was merged into alps while the event stream was down, which the server took into the preset too.
    model = { ...TAG_MODEL, tags: TAG_MODEL.tags.filter((tag) => tag.id !== "t-beach") };
    presets.list = presets.list.map((preset) => (preset.id === BEACH_PRESET.id ? { ...preset, filterState: { includedTagIds: ["t-alps"] } } : preset));
    const releasePresets = server.hold("GET", "/api/presets");
    const catalogLoads = server.requests("POST", "/api/tag-editor/model").length;
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    // The tab loads the catalog the resync dropped, which answers while the presets are still on their way.
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model").length).toBeGreaterThan(catalogLoads));
    await settle();
    expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-beach"]);

    releasePresets();
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-alps"]));
    expect(selectedPresetLabel()).toBe("Beach days");
    await waitFor(() => expect(chipState("alps")).toBe("include"));
  });

  it("drops a tag another device deleted while this one missed the event, once a resync brings the catalog, from the applied filter, the library's query, and the tab's unsaved changes", async () => {
    let model = TAG_MODEL;
    const { page, server } = await mountFilter([], (server) => server.on("POST", "/api/tag-editor/model", () => json(model)));
    await openDialog();
    await showTab("Tags");
    await includeTag("Alice");
    await includeTag("Beach");
    await applyAndWait(server);
    await excludeTag("Calm");
    const queries = libraryQueries(server).length;

    // Beach and Calm were deleted while the event stream was down, and the resync is all the page hears of it.
    model = { ...TAG_MODEL, tags: TAG_MODEL.tags.filter((tag) => tag.id !== "t-beach" && tag.id !== "t-calm") };
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    // The resync reloads the library at once, and again once the catalog drops Beach from the query's filter.
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-alice"]));
    expect(libraryQueries(server).length).toBeGreaterThan(queries + 1);
    // Excluding Calm was the tab's only unsaved change, and it left with Calm.
    await waitFor(() => expect(applyShowsChanges()).toBe(false));
    expect(chipState("Alice")).toBe("include");
  });

  it("drops a tag deleted while this device missed the event, once a resync brings the catalog, though the presets fail to reload", async () => {
    let model = TAG_MODEL;
    const { page, server } = await mountFilter([], (server) => server.on("POST", "/api/tag-editor/model", () => json(model)));
    await openDialog();
    await showTab("Tags");
    await includeTag("Alice");
    await includeTag("Beach");
    await applyAndWait(server);
    await excludeTag("Calm");

    // Beach and Calm were deleted while the event stream was down, and the presets reload the resync asks for fails.
    model = { ...TAG_MODEL, tags: TAG_MODEL.tags.filter((tag) => tag.id !== "t-beach" && tag.id !== "t-calm") };
    server.on("GET", "/api/presets", () => status(500));
    const presetLoads = server.requests("GET", "/api/presets").length;
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    await waitFor(() => expect(server.requests("GET", "/api/presets").length).toBe(presetLoads + 1));
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-alice"]));
    await waitFor(() => expect(applyShowsChanges()).toBe(false));
    expect(chipState("Alice")).toBe("include");
  });
});

describe("Presets tab", () => {
  it("choosing a preset loads nothing, Load loads its filter, and the heading follows the working filter", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    expect(Array.from(presetSelectInDialog().options).map((option) => option.textContent)).toEqual([
      "Default",
      "Favorites",
      "Beach days"
    ]);
    // On Default with the default filter, Load has nothing to load.
    expect(chosenInDialog()).toBe("");
    expect(loadButton().disabled).toBe(true);

    await chooseInDialog("Beach days");
    expect(chosenInDialog()).toBe("Beach days");
    expect(heading()).toBe("Preset: Default");
    expect(chipState("Beach")).toBe("none");
    expect(applyShowsChanges()).toBe(false);
    expect(loadButton().disabled).toBe(false);

    await click(loadButton());
    expect(heading()).toBe("Preset: Beach days");
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(chipState("Beach")).toBe("include");
    expect(applyShowsChanges()).toBe(true);
    expect(loadButton().disabled).toBe(true);

    await click(box("Favorites"));
    expect(heading()).toBe("Preset: Beach days*");
    expect(chosenInDialog()).toBe("Beach days");
    expect(loadButton().disabled).toBe(false);
    await click(box("Favorites"));
    expect(heading()).toBe("Preset: Beach days");

    // Default loads the default filter, and keeps the preset list's changes.
    await chooseInDialog("");
    expect(heading()).toBe("Preset: Beach days");
    await dragPreset("Beach days", -1);
    await click(loadButton());
    expect(heading()).toBe("Preset: Default");
    expect(chipState("Beach")).toBe("none");
    expect(presetRows()).toEqual(["Beach days", "Favorites"]);
    expect(chosenInDialog()).toBe("");
    expect(applyShowsChanges()).toBe(true);
  });

  it("a preset loaded with Load applies as that preset in the preset dropdown and in random picks", async () => {
    const { server } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");

    await loadInDialog("Beach days");
    const applied = await applyAndWait(server);
    expect(applied.includedTagIds).toEqual(["t-beach"]);
    expect(selectedPresetLabel()).toBe("Beach days");
    expect((await nextPick(server)).filterState.includedTagIds).toEqual(["t-beach"]);
  });

  it("Add Preset needs a new name, adds the working filter, and Apply creates it", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");
    const logsBefore = server.logLines().length;
    const name = byId<HTMLInputElement>("filter-new-preset-name");
    const addButton = () => dialogButton("Add preset");
    const disabledWithoutIcon = () => {
      expect(addButton().disabled).toBe(true);
      expect(heldState(addButton())).toEqual({ held: false, marked: false });
      expect(addButton().classList.contains("shows-problem")).toBe(false);
      expect(addButton().title).toBe("Add preset");
    };

    expect(flagged(name)).toBe(false);
    disabledWithoutIcon();
    await click(addButton());
    expect(document.activeElement).not.toBe(name);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    expect(tabMarked("Presets")).toBe(false);

    fireEvent.input(name, { target: { value: "x" } });
    fireEvent.input(name, { target: { value: "" } });
    await settle();
    expect(flagged(name)).toBe(false);
    disabledWithoutIcon();
    expect(tabMarked("Presets")).toBe(false);

    await addPreset("FAVORITES");
    expect(flagged(name)).toBe(true);
    expect(tooltipOf(name)?.textContent).toBe("Use a name no other preset has.");
    disabledWithoutIcon();
    expect(tabMarked("Presets")).toBe(true);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    expect(name.value).toBe("FAVORITES");
    expect(selectedTab()).toBe("Presets");
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    const max = byId<HTMLInputElement>("filter-max-dur-text");
    fireEvent.input(name, { target: { value: "  Unplayed  " } });
    await showTab("General");
    await type(max, "1:75");
    await showTab("Presets");
    expect(addButton().disabled).toBe(false);
    expect(heldState(addButton())).toEqual({ held: true, marked: true });
    expect(addButton().title).toBe("Correct the maximum duration first.");
    expect(tabMarked("Presets")).toBe(false);
    await click(addButton());
    expect(selectedTab()).toBe("General");
    expect(document.activeElement).toBe(max);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    await type(max, "");
    await showTab("Presets");

    await click(addButton());
    expect(flagged(name)).toBe(false);
    expect(presetRows()).toEqual(["Favorites", "Beach days", "Unplayed"]);
    expect(Array.from(presetSelectInDialog().options).map((option) => option.textContent)).toContain("Unplayed");
    expect(byId<HTMLInputElement>("filter-new-preset-name").value).toBe("");
    expect(selectedTab()).toBe("Presets");
    expect(heading()).toBe("Preset: Unplayed");
    // Choose Preset stays where it was, while the section stays in view.
    expect(chosenInDialog()).toBe("");

    const applied = await applyAndWait(server);
    expect(applied.onlyNeverPlayed).toBe(true);
    expect(presets.summaries()).toEqual(["add Unplayed"]);
    expect(presets.writes[0]!.body.filterState).toMatchObject({ onlyNeverPlayed: true, favoritesMode: "off" });
    expect(presets.list.map((preset) => preset.name)).toEqual(["Favorites", "Beach days", "Unplayed"]);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Unplayed"));
    // The new preset goes by the id the server gave it.
    expect(presetSelect().value).toBe("preset-3");
  });

  it("Update saves the working filter into the chosen preset", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");

    await loadInDialog("Favorites");
    expect(dialogButton("Update preset").title).toBe('Preset "Favorites" already has this filter.');
    await click(box("Blacklisted"));
    expect(heading()).toBe("Preset: Favorites*");
    await click(dialogButton("Update preset"));
    await waitFor(() =>
      expect(server.logLines()).toContain("status=Updated preset locally — Apply to save. hasCurrent=false attempt=0")
    );
    expect(server.logLines().some((line) => line.includes("Favorites"))).toBe(false);
    expect(heading()).toBe("Preset: Favorites");
    expect(applyShowsChanges()).toBe(true);

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["update preset-favorites"]);
    expect(presets.list[0]).toMatchObject({ name: "Favorites", filterState: { favoritesMode: "only", blacklistedMode: "off" } });
    expect(presets.list[1]).toEqual(BEACH_PRESET);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Favorites"));
  });

  it("Update saves the working filter into the preset Choose Preset has chosen, while the heading names another", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Beach days");
    await click(box("Only never played"));
    expect(heading()).toBe("Preset: Beach days*");

    await chooseInDialog("Favorites");
    await click(dialogButton("Update preset"));
    expect(heading()).toBe("Preset: Favorites");

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["update preset-favorites"]);
    expect(presets.list[0]).toMatchObject({
      name: "Favorites",
      filterState: { favoritesMode: "off", includedTagIds: ["t-beach"], onlyNeverPlayed: true }
    });
    expect(presets.list[1]).toEqual(BEACH_PRESET);
  });

  it("each preset row's only button is its drag handle, named for it, since Edit Preset opens from its menu", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");

    for (const name of ["Favorites", "Beach days"]) {
      const buttons = Array.from(presetRow(name).querySelectorAll("button"));
      expect(buttons.map((button) => button.getAttribute("aria-label")), name).toEqual([`Reorder ${name}`]);
      expect(buttons.map((button) => button.title), name).toEqual(["Drag to reorder"]);
    }
  });

  describe("dragging a preset", () => {
    async function mountLaidOut() {
      const page = await mountFilter([FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
      await openDialog();
      await showTab("Presets");
      useStylesheet();
      // Preset rows 40 px tall, one under another.
      stubRowLayout("#filter-dialog .preset-row", () => 40);
      return page;
    }

    const transforms = () => Array.from(dialog().querySelectorAll<HTMLElement>(".preset-row")).map((row) => row.style.transform);

    it("follows the pointer past each preset its middle crosses, and moves there until Apply saves it", async () => {
      const { server, presets } = await mountLaidOut();

      pointerDown(presetHandle("Recent"), 90);
      await pointerMove(80);
      expect(presetRow("Recent").classList.contains("is-dragging")).toBe(true);
      // Its middle, at 25, is past Beach days' at 60 but not Favorites' at 20.
      await pointerMove(15);
      expect(transforms()).toEqual(["", "translateY(40px)", "translateY(-75px)"]);
      // Past Favorites' middle too, it stops at the top of the list, though the pointer goes on.
      await pointerMove(5);
      expect(transforms()).toEqual(["translateY(40px)", "translateY(40px)", "translateY(-80px)"]);
      expect(presetRows()).toEqual(["Favorites", "Beach days", "Recent"]);
      expect(applyShowsChanges()).toBe(false);

      await pointerUp();
      expect(presetRows()).toEqual(["Recent", "Favorites", "Beach days"]);
      expect(transforms()).toEqual(["", "", ""]);
      expect(presetRow("Recent").classList.contains("is-dragging")).toBe(false);
      expect(Array.from(presetSelectInDialog().options).map((option) => option.textContent)).toEqual([
        "Default",
        "Recent",
        "Favorites",
        "Beach days"
      ]);
      expect(applyShowsChanges()).toBe(true);
      expect(presets.writes).toHaveLength(0);

      await applyAndWait(server);
      expect(presets.summaries()).toEqual(["reorder preset-recent,preset-favorites,preset-beach"]);
    });

    it("stays under the pointer while the list scrolls, and lands where the pointer is", async () => {
      await mountLaidOut();
      // The tab's body scrolls the preset list with the rest of its section. It reaches well past the presets, so the
      // pointer stays away from its edges and it scrolls only when told to.
      const list = dialog().querySelector<HTMLElement>(".preset-tab-body")!;
      stubScroller(list, -200, 600, 1200);

      pointerDown(presetHandle("Favorites"), 20);
      await pointerMove(30);
      expect(transforms()).toEqual(["translateY(10px)", "", ""]);
      // Scrolled 50 px with the pointer still, its middle, at 80 in the list, is past Beach days' at 60.
      list.scrollTop = 50;
      fireEvent.scroll(list);
      expect(transforms()).toEqual(["translateY(60px)", "translateY(-40px)", ""]);

      await pointerUp();
      expect(presetRows()).toEqual(["Beach days", "Favorites", "Recent"]);
    });

    it("keeps the list where it was scrolled after a drop", async () => {
      await mountLaidOut();
      // The tab's body scrolls the preset list with the rest of its section. It reaches well past the presets, so the
      // pointer stays away from its edges and it scrolls only when told to.
      const list = dialog().querySelector<HTMLElement>(".preset-tab-body")!;
      stubScroller(list, -200, 600, 1200);
      list.scrollTop = 30;

      pointerDown(presetHandle("Favorites"), 20);
      await pointerMove(30);
      // Its middle, at 100 in the list, is past Beach days' at 90.
      await pointerMove(70);
      expect(transforms()).toEqual(["translateY(50px)", "translateY(-40px)", ""]);
      // As the transforms go and the presets move, the browser may scroll the list, before the page renders.
      await pointerUp(() => {
        list.scrollTop = 0;
      });
      expect(presetRows()).toEqual(["Beach days", "Favorites", "Recent"]);
      expect(list.scrollTop).toBe(30);
    });

    it("leaves the order for a tap on a handle, and starts only on the handle, so a drag on a preset's name scrolls", async () => {
      await mountLaidOut();
      expect(getComputedStyle(presetHandle("Favorites")).touchAction).toBe("none");
      expect(getComputedStyle(presetRow("Favorites")).touchAction).not.toBe("none");

      pointerDown(presetHandle("Favorites"), 10);
      await pointerMove(14);
      expect(presetRow("Favorites").classList.contains("is-dragging")).toBe(false);
      await pointerUp();

      pointerDown(presetRow("Favorites").querySelector(".preset-name")!, 10);
      await pointerMove(100);
      expect(presetRow("Favorites").classList.contains("is-dragging")).toBe(false);
      await pointerUp();
      expect(presetRows()).toEqual(["Favorites", "Beach days", "Recent"]);
      expect(transforms()).toEqual(["", "", ""]);
      expect(applyShowsChanges()).toBe(false);
    });
  });

  it("Edit Preset's Delete asks first in a dialog above it, and deleting the chosen preset leaves the heading on Default", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Beach days");
    await click(box("Favorites"));
    await click(box("Favorites"));

    const edit = await editPreset("Beach days");
    const name = byId<HTMLInputElement>("filter-preset-edit-name");
    expect(edit.contains(name)).toBe(true);
    expect(name.value).toBe("Beach days");
    expect(document.activeElement).toBe(name);
    fireEvent.input(name, { target: { value: "Shore" } });
    const remove = buttonIn(edit, "Delete");
    await press(remove);

    const confirm = topDialog();
    expect(appDialogs()).toEqual([edit, confirm]);
    expect(confirm.getAttribute("role")).toBe("alertdialog");
    expect(document.getElementById(confirm.getAttribute("aria-labelledby")!)?.textContent).toBe('Delete preset "Beach days"?');
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));

    await press(buttonIn(confirm, "Cancel"));
    expect(appDialogs()).toEqual([edit]);
    expect(name.value).toBe("Shore");
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    expect(heading()).toBe("Preset: Beach days");

    await press(remove);
    await press(buttonIn(topDialog(), "Delete"));
    expect(appDialogs()).toEqual([]);
    expect(presetRows()).toEqual(["Favorites"]);
    expect(heading()).toBe("Preset: Default*");
    expect(chosenInDialog()).toBe("");
    expect(chipState("Beach")).toBe("include");
    expect(applyShowsChanges()).toBe(true);

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["delete preset-beach"]);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default*"));
  });

  it("Edit Preset flags a name another preset has, disables Save for it and an empty name, and renames, keeping the heading on the renamed preset", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");

    let edit = await editPreset("Beach days");
    await press(byId("filter-preset-edit-save-btn"));
    expect(appDialogs()).toEqual([]);
    expect(applyShowsChanges()).toBe(false);
    edit = await editPreset("Beach days");
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: "Other" } });
    // Pressed as a mouse does, whose pointerup starts the audio gain stage now, so its log line comes before the edit
    // whose log is read below.
    const cancel = buttonIn(edit, "Cancel");
    fireEvent.pointerDown(cancel, { pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(cancel, { pointerType: "mouse", button: 0 });
    await press(cancel);
    expect(appDialogs()).toEqual([]);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);

    await loadInDialog("Beach days");
    const logsBefore = server.logLines().length;
    edit = await editPreset("Beach days");
    const name = byId<HTMLInputElement>("filter-preset-edit-name");
    const save = byId<HTMLButtonElement>("filter-preset-edit-save-btn");
    expect(edit.contains(save)).toBe(true);

    fireEvent.input(name, { target: { value: "favorites " } });
    await settle();
    expect(flagged(name)).toBe(true);
    expect(tooltipOf(name)?.textContent).toBe("Use a name no other preset has.");
    expect(save.disabled).toBe(true);
    expect(save.classList.contains("shows-problem")).toBe(false);
    await press(save);
    fireEvent.keyDown(name, { key: "Enter" });
    await settle();
    expect(appDialogs()).toEqual([edit]);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    fireEvent.input(name, { target: { value: "   " } });
    await settle();
    expect(flagged(name)).toBe(false);
    expect(save.disabled).toBe(true);
    await press(save);
    expect(appDialogs()).toEqual([edit]);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);

    fireEvent.input(name, { target: { value: "  Sunny days " } });
    await settle();
    expect(save.disabled).toBe(false);
    await press(save);
    expect(appDialogs()).toEqual([]);
    expect(presetRows()).toEqual(["Favorites", "Sunny days"]);
    expect(heading()).toBe("Preset: Sunny days");
    expect(chosenInDialog()).toBe("Sunny days");
    expect(server.logLines().slice(logsBefore)).toEqual([]);

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["rename preset-beach Sunny days"]);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Sunny days"));
  });

  it("keeps the dialog open and applies nothing when the presets cannot be saved", async () => {
    // As the overlay, which a successful Apply closes.
    setViewport({ width: 600, height: 800 });
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    // A refusal without a reason, as for a body the server can't read.
    presets.writeFailure = { status: 500 };
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");
    await addPreset("Unplayed");
    const queries = libraryQueries(server).length;

    await apply();
    await expectNotice(server, "Saving presets failed.", "Saving presets failed (HTTP 500).");
    expect(isOpen()).toBe(true);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(presetRows()).toEqual(["Favorites", "Unplayed"]);
    expect((await nextPick(server)).filterState.onlyNeverPlayed).toBe(false);

    presets.writeFailure = null;
    await apply();
    await waitFor(() => expect(libraryQueries(server)).toHaveLength(queries + 1));
    await waitFor(() => expect(relayed(server, "Filters applied.")).toBe(true));
    expect(panel().hidden).toBe(true);
    expect(presets.list.map((preset) => preset.name)).toEqual(["Favorites", "Unplayed"]);
  });
});

describe("presets that would take each other's names or filters", () => {
  async function renamePreset(name: string, to: string): Promise<void> {
    await editPreset(name);
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: to } });
    await press(byId("filter-preset-edit-save-btn"));
  }

  /** Apply shows as unavailable, as a held Apply does, with its dot red, and `reason` as its tooltip. */
  function blockedSaying(reason: string): void {
    const button = applyButton();
    expect(button.disabled).toBe(false);
    expect(heldState(button)).toEqual({ held: true, marked: true });
    expect(button.title).toBe(reason);
  }

  /** Pressing Apply shows `reason` in a notice, whose log line is `logText`, and saves and applies nothing. */
  async function pressShows(server: FakeServer, presets: FakePresets, reason: string, logText: string): Promise<void> {
    const queries = libraryQueries(server).length;
    await apply();
    await waitFor(() => expect(openNotices()).toEqual([reason]));
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine(logText, null, 0)));
    expect(server.logLines().some((line) => line.includes("Favorites"))).toBe(false);
    await closeNotices();
    expect(presets.writes).toEqual([]);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(isOpen()).toBe(true);
  }

  it("Apply shows as unavailable while two swap names or three rotate them, saying why in a notice when pressed, and a chain applies", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
    await openDialog();
    await showTab("Presets");
    await renamePreset("Favorites", "Spare");
    await renamePreset("Beach days", "Favorites");
    await renamePreset("Spare", "Beach days");
    const swap = 'Presets "Beach days" and "Favorites" would take each other\'s names. Apply in two steps: give one of them another name, apply, then rename it.';
    blockedSaying(swap);
    await pressShows(server, presets, swap, "Presets would take each other's names. Apply in two steps.");

    await click(discardButton());
    await renamePreset("Recent", "Spare");
    await renamePreset("Beach days", "Recent");
    await renamePreset("Favorites", "Beach days");
    await renamePreset("Spare", "Favorites");
    blockedSaying('Presets "Beach days", "Recent", and "Favorites" would take each other\'s names. Apply in two steps: give one of them another name, apply, then rename it.');

    await click(discardButton());
    await renamePreset("Recent", "Latest");
    await renamePreset("Beach days", "Recent");
    await renamePreset("Favorites", "Beach days");
    expect(heldState(applyButton()).held).toBe(false);
    expect(applyShowsChanges()).toBe(true);
    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["rename preset-recent Latest", "rename preset-beach Recent", "rename preset-favorites Beach days"]);
  });

  it("Apply shows as unavailable while two presets swap filters, saying why in a notice when pressed", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, RECENT_PRESET]);
    await openDialog();
    await showTab("Presets");
    // Through a filter of Favorites' own on the way, since no two presets may share one.
    await loadInDialog("Favorites");
    await click(box("Only videos with known duration"));
    await click(dialogButton("Update preset"));
    await click(box("Only videos with known duration"));
    await chooseInDialog("Recent");
    await click(dialogButton("Update preset"));
    await loadInDialog("");
    await click(box("Only never played"));
    await chooseInDialog("Favorites");
    await click(dialogButton("Update preset"));
    const swap = 'Presets "Favorites" and "Recent" would take each other\'s filters. Apply in two steps: give one of them another filter, apply, then update it.';
    blockedSaying(swap);
    await pressShows(server, presets, swap, "Presets would take each other's filters. Apply in two steps.");
  });
});

describe("a preset save the server refuses", () => {
  it("shows the server's reason, logs only the status, keeps the changes that didn't land, and applies nothing", async () => {
    const { server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await editPreset("Beach days");
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: "Sunny days" } });
    await press(byId("filter-preset-edit-save-btn"));
    await loadInDialog("Favorites");
    await click(box("Only never played"));
    await click(dialogButton("Update preset"));
    // Another device saves that filter in a preset of its own first.
    presets.list = [...presets.list, { id: "preset-other", kind: "filter" as const, name: "Other", filterState: { favoritesMode: "only", onlyNeverPlayed: true } }];
    const queries = libraryQueries(server).length;

    await apply();

    const reason = 'Saving presets failed: Preset "Other" already has this filter.';
    await waitFor(() => expect(openNotices()).toEqual([reason]));
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Saving presets failed (HTTP 409).", null, 0)));
    expect(server.logLines().some((line) => line.includes("Other"))).toBe(false);
    await closeNotices();
    expect(presets.summaries()).toEqual(["rename preset-beach Sunny days", "update preset-favorites (409)"]);
    // The rename landed; Favorites' filter didn't, and stays unsaved, with the other device's preset taken in.
    expect(presetRows()).toEqual(["Favorites", "Sunny days", "Other"]);
    expect(applyShowsChanges()).toBe(true);
    expect(isOpen()).toBe(true);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect((await nextPick(server)).filterState.onlyNeverPlayed).toBe(false);
  });
});

describe("presets save answered with 401", () => {
  it("shows only the pairing prompt, applies nothing, and logs it", async () => {
    setViewport({ width: 600, height: 800 });
    const { server, presets } = await mountFilter([FAVORITES_PRESET]);
    presets.writeFailure = { status: 401 };
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");
    await addPreset("Unplayed");
    const queries = libraryQueries(server).length;
    expect(pairingPrompt().style.display).toBe("none");

    await apply();
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    await settle();
    expect(openNotices()).toEqual([]);
    expect(isOpen()).toBe(true);
    expect(libraryQueries(server)).toHaveLength(queries);
    expect(presetRows()).toEqual(["Favorites", "Unplayed"]);
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/presets/add")));
  });
});

describe("preset dropdown, server events, and clear all", () => {

  // The tab shows the applied filter again after a preset is picked in the Library tab, which it leaves for that.
  it("shows a preset picked in the Library tab when it shows again, without the changes it was left with", async () => {
    await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await click(box("Only never played"));
    expect(applyShowsChanges()).toBe(true);
    expect(panelTab("Filter").getAttribute("aria-label")).toBe("Filter, unsaved changes");

    // The pick is made on the Library tab, while the Filter tab is hidden, and drops its changes then.
    await pickPreset("preset-favorites");
    expect(panelTab("Filter").getAttribute("aria-label")).toBe("Filter");
    expect(isOpen()).toBe(true);
    expect(flagRow("Favorites")).toEqual({ checked: true, choice: "only", disabled: false });
    expect(box("Only never played").checked).toBe(false);
    expect(heading()).toBe("Preset: Favorites");
    expect(applyShowsChanges()).toBe(false);
    await showTab("Presets");
    expect(chosenInDialog()).toBe("Favorites");
  });

  it("a source enabled or disabled loads sources, tags, and presets again and keeps the working filter, and a load that fails says nothing", async () => {
    let sources = SOURCES;
    let tagModel = TAG_MODEL;
    let sourcesStatus = 200;
    const { page, server, presets } = await mountFilter([FAVORITES_PRESET], (server) => {
      server.on("GET", "/api/sources", () => (sourcesStatus === 200 ? json(sources) : status(sourcesStatus)));
      server.on("POST", "/api/tag-editor/model", () => json(tagModel));
    });
    await openDialog();
    await click(box("Only never played"));

    sources = [...SOURCES, { id: "source-4", displayName: "Phone", rootPath: "E:\\phone", isEnabled: true }];
    tagModel = { ...TAG_MODEL, tags: [...TAG_MODEL.tags, { id: "t-snow", name: "Snow", categoryId: "cat-places" }] };
    presets.list = [...presets.list, RECENT_PRESET];
    page.stream().emit("sourceStateChanged", 40, { sourceId: "source-4", isEnabled: true });

    await waitFor(() => expect(box("Phone (E:\\phone)").checked).toBe(true));
    expect(box("Only never played").checked).toBe(true);
    expect(applyShowsChanges()).toBe(true);
    await showTab("Tags");
    expect(chipNames("Places")).toEqual(["alps", "Beach", "Snow"]);
    await showTab("Presets");
    expect(presetRows()).toEqual(["Favorites", "Recent"]);
    expect(heading()).toBe("Preset: Recent");

    sourcesStatus = 500;
    page.stream().emit("sourceStateChanged", 41, { sourceId: "source-4", isEnabled: false });
    await waitFor(() => expect(server.logLines()).toContain("filter=event-load-failed status=500"));
    expect(openNotices()).toEqual([]);
    expect(isOpen()).toBe(true);
    expect(presetRows()).toEqual(["Favorites", "Recent"]);
  });

  it("a source added, renamed, or removed lists the sources again and keeps the working filter", async () => {
    let sources = SOURCES;
    const { page } = await mountFilter([FAVORITES_PRESET], (server) => {
      server.on("GET", "/api/sources", () => json(sources));
    });
    await openDialog();
    await click(box("Only never played"));
    const phone = { id: "source-4", displayName: "Phone", rootPath: "E:\\phone", isEnabled: true };

    sources = [...SOURCES, phone];
    page.stream().emit("sourceAdded", 40, { source: phone });
    await waitFor(() => expect(box("Phone (E:\\phone)").checked).toBe(true));

    const tablet = { ...phone, displayName: "Tablet" };
    sources = [...SOURCES, tablet];
    page.stream().emit("sourceUpdated", 41, { source: tablet });
    await waitFor(() => expect(box("Tablet (E:\\phone)").checked).toBe(true));

    sources = SOURCES;
    page.stream().emit("sourceRemoved", 42, { sourceId: "source-4" });
    await waitFor(() => expect(within(dialog()).queryByLabelText("Tablet (E:\\phone)")).toBeNull());
    expect(box("Movies (C:\\media\\movies)").checked).toBe(true);
    expect(box("Only never played").checked).toBe(true);
    expect(applyShowsChanges()).toBe(true);
  });

  it("a tag catalog change's load keeps unsaved preset changes and Apply's changes, with a preset another device added at the end, and Apply then saves them", async () => {
    const { page, server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await dragPreset("Favorites", 1);
    expect(presetRows()).toEqual(["Beach days", "Favorites"]);

    presets.list = [...presets.list, RECENT_PRESET];
    page.stream().emit("tagCatalogChanged", 40, CATALOG_UNCHANGED);
    await waitFor(() => expect(presetRows()).toEqual(["Beach days", "Favorites", "Recent"]));
    expect(applyShowsChanges()).toBe(true);

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["reorder preset-beach,preset-favorites,preset-recent"]);
  });

  it("takes another device's preset change while it shows, keeping an unsaved rename, as the preset dropdown does", async () => {
    const { page, server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await editPreset("Beach days");
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: "Shore" } });
    await press(byId("filter-preset-edit-save-btn"));
    expect(presetRows()).toEqual(["Favorites", "Shore"]);

    presets.list = [...presets.list, RECENT_PRESET];
    page.stream().emit("presetCatalogChanged", 50, { presetId: RECENT_PRESET.id, clientId: "another-client" });
    await waitFor(() => expect(presetRows()).toEqual(["Favorites", "Shore", "Recent"]));
    expect(applyShowsChanges()).toBe(true);
    expect(Array.from(document.querySelectorAll<HTMLOptionElement>("#preset-select option")).map((option) => option.textContent)).toEqual([
      "Default",
      "Favorites",
      "Beach days",
      "Recent"
    ]);

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["rename preset-beach Shore"]);
  });

  it("Clear all filters goes back to the default filter and drops unsaved preset changes", async () => {
    const { server, presets } = await mountFilter([RICH_PRESET, FAVORITES_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await showTab("Presets");
    await addPreset("Temporary");

    await click(clearAllButton());
    expect(heading()).toBe("Preset: Default");
    // Rich is applied, so Apply has the default filter to apply, and Clear all has nothing more to clear.
    expect(applyShowsChanges()).toBe(true);
    expect(clearAllButton().disabled).toBe(true);
    expect(presetRows()).toEqual(["Rich", "Favorites"]);
    // Choose Preset keeps its choice while the saved presets have it.
    expect(chosenInDialog()).toBe("Rich");
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(box("All (Videos and Photos)").checked).toBe(true);
    expect(box("Movies (C:\\media\\movies)").checked && box("C:\\media\\photos").checked && box("Archive (D:\\archive)").checked).toBe(true);
    expect(byId<HTMLInputElement>("filter-min-dur-text").value).toBe("");
    await showTab("Tags");
    expect(chipState("Beach")).toBe("none");
    expect(chipState("Bob")).toBe("none");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    expect(byId<HTMLSelectElement>("filter-global-match").value).toBe("and");

    const applied = await applyAndWait(server);
    expect(applied).toMatchObject({ favoritesMode: "off", mediaTypeFilter: 0, includedTagIds: [], includedSourceIds: [] });
    expect(applied.minDuration).toBeUndefined();
    expect(presets.writes).toHaveLength(0);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default"));
  });

  it("Clear all is kept, with its dots and Apply's changes, through another tab until Apply", async () => {
    const { server } = await mountFilter([RICH_PRESET]);
    await pickPreset("preset-rich");
    await openDialog();
    await click(clearAllButton());
    expect(applyShowsChanges()).toBe(true);
    expect(panelTab("Filter").getAttribute("aria-label")).toBe("Filter, unsaved changes");
    await showTab("Tags");
    // Rich includes Beach, which Clear all took out.
    expect(category("Places").querySelector<HTMLElement>(".category-dot")!.hidden).toBe(false);

    await click(panelTab("Library"));
    await openDialog();
    expect(applyShowsChanges()).toBe(true);
    expect(chipState("Beach")).toBe("none");
    await showTab("General");
    expect(flagRow("Favorites")).toEqual(FAVORITES_DEFAULT);
    expect(byId<HTMLInputElement>("filter-min-dur-text").value).toBe("");

    const applied = await applyAndWait(server);
    expect(applied).toMatchObject({ favoritesMode: "off", includedTagIds: [] });
    expect(panelTab("Filter").getAttribute("aria-label")).toBe("Filter");
  });
});

describe("unsaved state", () => {
  /** Beach days, saved with an AND entry for its category, which says nothing. */
  const BEACH_LEFTOVER_PRESET = {
    id: "preset-beach",
    kind: "filter" as const,
    name: "Beach days",
    filterState: { includedTagIds: ["t-beach"], categoryLocalMatchModes: { "cat-places": 0 } }
  };
  const EVERY_SOURCE_PRESET = {
    id: "preset-every",
    kind: "filter" as const,
    name: "Every source",
    filterState: { includedSourceIds: ["source-1", "source-2", "source-3"] }
  };

  /** Whether the Filter tab shows its unsaved-changes dot. */
  function dotted(): boolean {
    return panelTab("Filter").getAttribute("aria-label") === "Filter, unsaved changes";
  }

  /** Whether the panel button shows its unsaved-changes dot, which follows the Filter tab's while the Tags tab has none. */
  function panelDotted(): boolean {
    return byId("right-panel-btn").getAttribute("aria-label")!.endsWith(", unsaved changes");
  }

  /** The heading, whether Apply shows changes to apply, and the Filter tab's and the panel button's dots. */
  function marks(): { heading: string; apply: boolean; dot: boolean; panelDot: boolean } {
    return { heading: heading(), apply: applyShowsChanges(), dot: dotted(), panelDot: panelDotted() };
  }

  async function setLocalMode(title: string, value: "0" | "1"): Promise<void> {
    fireEvent.change(matchMode(title), { target: { value } });
    await settle();
  }

  it("a Local match mode set back to ALL matches the preset again, a preset saved with a leftover AND entry included, and once applied too", async () => {
    const { server } = await mountFilter([BEACH_LEFTOVER_PRESET]);
    await pickPreset("preset-beach");
    expect(selectedPresetLabel()).toBe("Beach days");
    await openDialog();
    await showTab("Tags");
    expect(marks()).toEqual({ heading: "Preset: Beach days", apply: false, dot: false, panelDot: false });

    await setLocalMode("Places", "1");
    expect(marks()).toEqual({ heading: "Preset: Beach days*", apply: true, dot: true, panelDot: true });
    await setLocalMode("Places", "0");
    expect(marks()).toEqual({ heading: "Preset: Beach days", apply: false, dot: false, panelDot: false });

    await setLocalMode("People", "1");
    expect((await applyAndWait(server)).categoryLocalMatchModes).toEqual({ "cat-people": 1 });
    await waitFor(() => expect(selectedPresetLabel()).toBe("Beach days*"));
    await setLocalMode("People", "0");
    expect(marks()).toEqual({ heading: "Preset: Beach days", apply: true, dot: true, panelDot: true });
    expect((await applyAndWait(server)).categoryLocalMatchModes).toBeUndefined();
    await waitFor(() => expect(selectedPresetLabel()).toBe("Beach days"));
    expect(marks()).toEqual({ heading: "Preset: Beach days", apply: false, dot: false, panelDot: false });
  });

  it("sources checked back as they were match a preset that names every source again, and once applied too", async () => {
    const { server } = await mountFilter([EVERY_SOURCE_PRESET]);
    await pickPreset("preset-every");
    await openDialog();
    expect(marks()).toEqual({ heading: "Preset: Every source", apply: false, dot: false, panelDot: false });

    await click(box("Movies (C:\\media\\movies)"));
    expect(marks()).toEqual({ heading: "Preset: Every source*", apply: true, dot: true, panelDot: true });
    await click(box("Movies (C:\\media\\movies)"));
    expect(marks()).toEqual({ heading: "Preset: Every source", apply: false, dot: false, panelDot: false });
    await click(box("Only never played"));
    await click(box("Only never played"));
    expect(marks()).toEqual({ heading: "Preset: Every source", apply: false, dot: false, panelDot: false });

    await click(box("C:\\media\\photos"));
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-1", "source-3"]);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Every source*"));
    await click(box("C:\\media\\photos"));
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-1", "source-2", "source-3"]);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Every source"));
    expect(marks()).toEqual({ heading: "Preset: Every source", apply: false, dot: false, panelDot: false });
  });

  it("each change put back clears the dot and Apply's changes, and a real change still shows them", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    const clear = { heading: "Preset: Default", apply: false, dot: false, panelDot: false };

    await showTab("Tags");
    await includeTag("Beach");
    expect(marks()).toEqual({ heading: "Preset: Beach days", apply: true, dot: true, panelDot: true });
    await includeTag("Beach");
    expect(marks()).toEqual(clear);
    await excludeTag("Bob");
    await includeTag("Bob");
    expect(dotted()).toBe(true);
    await includeTag("Bob");
    expect(marks()).toEqual(clear);
    fireEvent.change(byId("filter-global-match"), { target: { value: "or" } });
    await settle();
    expect(dotted()).toBe(true);
    fireEvent.change(byId("filter-global-match"), { target: { value: "and" } });
    await settle();
    expect(marks()).toEqual(clear);
    await setLocalMode("People", "1");
    expect(dotted()).toBe(true);
    await setLocalMode("People", "0");
    expect(marks()).toEqual(clear);

    await showTab("Presets");
    await dragPreset("Favorites", 1);
    expect(presetRows()).toEqual(["Beach days", "Favorites"]);
    expect(marks()).toEqual({ ...clear, apply: true, dot: true, panelDot: true });
    await dragPreset("Favorites", -1);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);
    expect(marks()).toEqual(clear);

    // The server keeps a name's case, so a rename that changes only case is a change.
    await editPreset("Favorites");
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: "favorites" } });
    await settle();
    await press(byId("filter-preset-edit-save-btn"));
    expect(presetRows()).toEqual(["favorites", "Beach days"]);
    expect(marks()).toEqual({ ...clear, apply: true, dot: true, panelDot: true });
  });

  for (const which of ["min", "max"] as const) {
    it(`a ${which}imum typed, left, and emptied clears the heading's star, the dot, and Apply's changes before the field is left again`, async () => {
      await mountFilter();
      await openDialog();
      const field = byId<HTMLInputElement>(`filter-${which}-dur-text`);

      await type(field, "1:30");
      expect(marks()).toEqual({ heading: "Preset: Default*", apply: true, dot: true, panelDot: true });
      field.focus();
      fireEvent.input(field, { target: { value: "" } });
      await settle();
      expect(document.activeElement).toBe(field);
      expect(marks()).toEqual({ heading: "Preset: Default", apply: false, dot: false, panelDot: false });
    });
  }

  /**
   * The events a browser fires as the user types into a focused field, one input event per keystroke, each in a task
   * of its own, with nothing wrapping them.
   */
  async function keystrokes(field: HTMLInputElement, texts: readonly string[]): Promise<void> {
    for (const text of texts) {
      field.value = text;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await settle();
    }
  }

  /** Each shorter text as the user erases `text` a character at a time, down to empty. */
  function erasing(text: string): string[] {
    return Array.from({ length: text.length }, (_, index) => text.slice(0, text.length - index - 1));
  }

  /** Each longer text as the user types `text` a character at a time. */
  function typing(text: string): string[] {
    return Array.from({ length: text.length }, (_, index) => text.slice(0, index + 1));
  }

  /** Leaving a field the user changed, as a browser does: its change event, then blur. */
  async function leave(field: HTMLInputElement): Promise<void> {
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.blur();
    await settle();
  }

  for (const which of ["min", "max"] as const) {
    for (const text of ["1:00", "abc"]) {
      it(`a ${which}imum of "${text}" typed, left, and erased with a browser's events has no changes, in the field and after leaving it`, async () => {
        await mountFilter();
        await openDialog();
        const field = byId<HTMLInputElement>(`filter-${which}-dur-text`);
        const clear = { heading: "Preset: Default", apply: false, dot: false, panelDot: false };

        field.focus();
        await keystrokes(field, typing(text));
        await leave(field);
        expect(marks()).toEqual({ heading: "Preset: Default*", apply: true, dot: true, panelDot: true });

        field.focus();
        await keystrokes(field, erasing(text));
        expect(document.activeElement).toBe(field);
        expect(field.value).toBe("");
        expect(marks()).toEqual(clear);

        await leave(field);
        expect(field.value).toBe("");
        expect(marks()).toEqual(clear);
      });
    }
  }

  it("a resync's load takes the server's list for a preset list put back as it was, and Apply saves none", async () => {
    const { page, server, presets } = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await dragPreset("Favorites", 1);
    expect(presetRows()).toEqual(["Beach days", "Favorites"]);
    await dragPreset("Favorites", -1);

    presets.list = [...presets.list, RECENT_PRESET];
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    await waitFor(() => expect(presetRows()).toEqual(["Favorites", "Beach days", "Recent"]));
    expect(applyShowsChanges()).toBe(false);
    expect(dotted()).toBe(false);

    await showTab("General");
    await click(box("Only never played"));
    await applyAndWait(server);
    expect(presets.writes).toHaveLength(0);
  });
});

describe("presets need a filter of their own", () => {
  const DEFAULT_REASON = "Choose a filter to save as a preset.";
  const addButton = () => byId<HTMLButtonElement>("filter-add-preset-btn");
  const updateButton = () => byId<HTMLButtonElement>("filter-update-preset-btn");
  const shared = (name: string) => `Preset "${name}" already has this filter.`;

  /** The button is disabled, with `reason` as its tooltip, and no field holds it. */
  function expectReason(button: HTMLButtonElement, reason: string): void {
    expect(button.disabled, button.id).toBe(true);
    expect(button.title, button.id).toBe(reason);
    expect(heldState(button), button.id).toEqual({ held: false, marked: false });
  }

  /** The button can be pressed, with its own tooltip. */
  function expectAvailable(button: HTMLButtonElement, title: string): void {
    expect(button.disabled, button.id).toBe(false);
    expect(button.title, button.id).toBe(title);
  }

  it("Add Preset and Update are unavailable while the filter is the default, with why as their tooltip, and Update on Default says it is the default filter already", async () => {
    await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await showTab("Presets");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await settle();
    expectReason(addButton(), DEFAULT_REASON);
    // On Default, Update writes into the default filter, which the filter is already.
    expectReason(updateButton(), "Default already has this filter.");
    await chooseInDialog("Favorites");
    expectReason(updateButton(), DEFAULT_REASON);

    await showTab("General");
    await click(box("Only never played"));
    expectAvailable(addButton(), "Add preset");
    expectAvailable(updateButton(), "Update preset");
    await chooseInDialog("");
    expectAvailable(updateButton(), "Update Default");
  });

  it("Add Preset and Update are unavailable while a preset has the filter, the chosen one included, naming it", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await chooseInDialog("Beach days");

    // Another preset's filter.
    await click(box("Favorites"));
    expectReason(addButton(), shared("Favorites"));
    expectReason(updateButton(), shared("Favorites"));

    // The chosen preset's own filter, which updating it would leave as it is.
    await click(loadButton());
    expect(heading()).toBe("Preset: Beach days");
    expectReason(addButton(), shared("Beach days"));
    expectReason(updateButton(), shared("Beach days"));

    await click(box("Only never played"));
    expectAvailable(addButton(), "Add preset");
    expectAvailable(updateButton(), "Update preset");
  });

  it("a duration that reads as another preset's filter disables them before its field is left", async () => {
    const short = { id: "preset-short", kind: "filter" as const, name: "Short", filterState: { maxDuration: "00:02:00" } };
    await mountFilter([FAVORITES_PRESET, short]);
    await openDialog();
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await chooseInDialog("Favorites");
    const max = byId<HTMLInputElement>("filter-max-dur-text");
    fireEvent.input(max, { target: { value: "2:00" } });
    await settle();
    expect(heading()).toBe("Preset: Default*");
    expectReason(addButton(), shared("Short"));
    expectReason(updateButton(), shared("Short"));

    fireEvent.change(max);
    await settle();
    expect(heading()).toBe("Preset: Short");
    expect(chosenInDialog()).toBe("Favorites");
    expectReason(updateButton(), shared("Short"));
  });

  it("gives the default filter's reason before naming a preset that holds the default filter", async () => {
    const everything = { id: "preset-everything", kind: "filter" as const, name: "Everything", filterState: {} };
    await mountFilter([everything, FAVORITES_PRESET]);
    await openDialog();
    await showTab("Presets");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
    await chooseInDialog("Favorites");
    await settle();
    expectReason(addButton(), DEFAULT_REASON);
    expectReason(updateButton(), DEFAULT_REASON);
  });

  it("Load and Update are named and titled for a preset, or for Default while it is chosen, and Add preset either way", async () => {
    await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");
    for (const [chosen, acts] of [["Favorites", "preset"], ["", "Default"]] as const) {
      await chooseInDialog(chosen);
      for (const [button, label] of [
        [loadButton(), `Load ${acts}`],
        [updateButton(), `Update ${acts}`],
        [addButton(), "Add preset"]
      ] as const) {
        expect(button.getAttribute("aria-label"), label).toBe(label);
        expect(button.title, label).toBe(label);
      }
    }
  });
});

describe("Choose Preset", () => {
  it("starts over on the heading's preset, its base while starred, each time the Presets section comes into view, with or without unsaved changes, and a choice lasts while it stays in view", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Beach days");
    await click(box("Favorites"));
    expect(heading()).toBe("Preset: Beach days*");

    for (const [way, comeBack] of [
      ["its sub-tab", async () => {
        await showTab("General");
        await showTab("Presets");
      }],
      ["the panel's Close", async () => {
        await closePanel();
        await openDialog();
      }],
      ["another panel tab", async () => {
        await click(panelTab("Library"));
        await openDialog();
      }]
    ] as Array<[string, () => Promise<void>]>) {
      await chooseInDialog("Favorites");
      await settle();
      expect(chosenInDialog(), way).toBe("Favorites");
      await comeBack();
      expect(selectedTab(), way).toBe("Presets");
      expect(applyShowsChanges(), way).toBe(true);
      expect(chosenInDialog(), way).toBe("Beach days");
    }

    // Without unsaved changes, on Default.
    await click(discardButton());
    expect(applyShowsChanges()).toBe(false);
    await chooseInDialog("Favorites");
    await showTab("Tags");
    await showTab("Presets");
    expect(chosenInDialog()).toBe("");
  });
});

describe("names and storage", () => {
  it("shows source, tag, and preset names as text", async () => {
    await mountFilter([{ id: "preset-mine", kind: "filter" as const, name: "<u>Mine</u>", filterState: { favoritesMode: "only" } }], (server) => {
      server.on("GET", "/api/sources", () => json([{ id: "source-x", displayName: "<b>Movies</b>", rootPath: "C:\\m", isEnabled: true }]));
      server.on("POST", "/api/tag-editor/model", () =>
        json({ categories: [{ id: "cat-x", name: "<em>Places</em>", sortOrder: 0 }], tags: [{ name: "<i>Beach</i>", categoryId: "cat-x" }], tagCounts: [], itemCount: 0 })
      );
    });
    await openDialog();

    expect(within(dialog()).getByText("<b>Movies</b> (C:\\m)")).toBeTruthy();
    expect(within(dialog()).getByText("<em>Places</em>")).toBeTruthy();
    expect(within(dialog()).getByText("<i>Beach</i>")).toBeTruthy();
    expect(within(dialog()).getByText("<u>Mine</u>", { selector: ".preset-name" })).toBeTruthy();
    expect(dialog().querySelector("b, em, i, u")).toBeNull();
  });

  it("adds only its expanded categories to the device's memory, and nothing to browser storage of its own", async () => {
    const { server } = await mountFilter([FAVORITES_PRESET]);
    await openDialog();
    await click(box("Favorites"));
    await showTab("Tags");
    await includeTag("Beach");
    await click(categoryToggle("Mood"));
    await showTab("Presets");
    await addPreset("Beach favorites");
    await applyAndWait(server);

    // The panel and the Library tab remember their state on this device, which their own tests cover.
    expect(storageKeys(localStorage).filter((key) => !key.startsWith("rr_device."))).toEqual(["rr_clientId"]);
    expect(storageKeys(localStorage)).toContain("rr_device.filter.expandedTagCategories");
    expect(storageKeys(sessionStorage)).toEqual(["rr_sessionId"]);
  });
});

describe("controls kept in place", () => {
  // Added after the dialog moved to a component. `app.js` rebuilt a panel on each change, which dropped focus, the
  // preset list's scroll position, and a typed preset name; keeping them is intended.
  it("keeps the clicked controls, the preset list, and a typed preset name while a panel changes", async () => {
    await mountFilter([FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
    await openDialog();
    await showTab("Tags");

    const include = within(chip("Beach")).getByTitle("Include");
    include.focus();
    await click(include);
    expect(chipState("Beach")).toBe("include");
    expect(within(chip("Beach")).getByTitle("Include")).toBe(include);
    expect(document.activeElement).toBe(include);
    const toggle = categoryToggle("Places");
    await click(toggle);
    expect(categoryToggle("Places")).toBe(toggle);

    await showTab("Presets");
    const list = dialog().querySelector(".preset-list");
    fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Draft" } });
    await dragPreset("Favorites", 1);
    expect(presetRows()).toEqual(["Beach days", "Favorites", "Recent"]);
    expect(dialog().querySelector(".preset-list")).toBe(list);
    expect(byId<HTMLInputElement>("filter-new-preset-name").value).toBe("Draft");
  });
});

describe("menus on presets and sources", () => {
  const APPLY_FIRST = "Apply or discard the Filter tab's changes first";
  const SOURCE_OFF = "This source is turned off on the server";
  const MOVIES = "Movies (C:\\media\\movies)";
  const PHOTOS = "C:\\media\\photos";
  const ARCHIVE = "Archive (D:\\archive)";

  async function mountPresets(): Promise<FilterPage> {
    const page = await mountFilter([FAVORITES_PRESET, BEACH_PRESET]);
    await openDialog();
    await showTab("Presets");
    return page;
  }

  it("a preset row's menu offers Apply while the preset isn't the applied filter, and Load into filter and Update from filter while the tab's filter isn't the preset's, tinting the row", async () => {
    await mountPresets();
    const every = new Set(["Apply", "Load into filter", "Update from filter", "Edit…", "Copy name", "Delete…"]);
    expect(menuLabels(await openPresetMenu("Favorites"))).toEqual(every);
    expect(presetRow("Favorites").classList.contains("is-menu-target")).toBe(true);
    expect(await copiedBy("Copy name")).toEqual(["Favorites"]);

    // Favorites is applied, and the tab starts over on it.
    await pickPreset("preset-favorites");
    await showTab("Presets");
    expect(menuLabels(await openPresetMenu("Favorites"))).toEqual(new Set(["Edit…", "Copy name", "Delete…"]));
    expect(menuLabels(await openPresetMenu("Beach days"))).toEqual(every);

    // Beach days' filter in the tab, not yet applied.
    await pickInMenu("Load into filter");
    expect(menuLabels(await openPresetMenu("Beach days"))).toEqual(new Set(["Apply", "Edit…", "Copy name", "Delete…"]));
    expect(menuLabels(await openPresetMenu("Favorites"))).toEqual(new Set(["Load into filter", "Update from filter", "Edit…", "Copy name", "Delete…"]));
  });

  it("Apply applies the preset at once, as the Library tab's preset dropdown does, and is disabled while the tab holds unsaved changes", async () => {
    const { server } = await mountPresets();
    const before = libraryQueries(server).length;
    await openPresetMenu("Beach days");
    await pickInMenu("Apply");
    await waitFor(() => expect(libraryQueries(server).length).toBe(before + 1));
    expect(libraryQueries(server)[before].filterState.includedTagIds).toEqual(["t-beach"]);
    expect(selectedPresetLabel()).toBe("Beach days");
    expect(heading()).toBe("Preset: Beach days");
    expect(applyShowsChanges()).toBe(false);

    // A filter change, and a preset change, would be dropped.
    await click(box("Only never played"));
    let item = menuItemIn(await openPresetMenu("Favorites"), "Apply");
    expect([item.disabled, item.title]).toEqual([true, APPLY_FIRST]);
    await click(discardButton());
    await addPreset("Mine");
    await click(discardButton());
    const edit = await editPreset("Favorites");
    fireEvent.input(byId("filter-preset-edit-name"), { target: { value: "Faves" } });
    await press(byId("filter-preset-edit-save-btn"));
    expect(edit.open).toBe(false);
    item = menuItemIn(await openPresetMenu("Faves"), "Apply");
    expect([item.disabled, item.title]).toEqual([true, APPLY_FIRST]);
    expect(libraryQueries(server).length).toBe(before + 1);
  });

  it("Load into filter loads the preset's filter until Apply, keeping Choose Preset's choice", async () => {
    const { server } = await mountPresets();
    await chooseInDialog("Favorites");
    await openPresetMenu("Beach days");
    await pickInMenu("Load into filter");
    expect(heading()).toBe("Preset: Beach days");
    expect(chosenInDialog()).toBe("Favorites");
    expect(applyShowsChanges()).toBe(true);
    expect((await applyAndWait(server)).includedTagIds).toEqual(["t-beach"]);
  });

  it("Update from filter saves the tab's filter into the preset until Apply, saying so, and is disabled with Update preset's reasons", async () => {
    const { server, presets } = await mountPresets();
    const updateItem = async (name: string) => menuItemIn(await openPresetMenu(name), "Update from filter");
    let item = await updateItem("Favorites");
    expect([item.disabled, item.title]).toEqual([true, "Choose a filter to save as a preset."]);

    await click(box("Only never played"));
    item = await updateItem("Favorites");
    expect(item.disabled).toBe(false);
    await press(item);
    await waitFor(() => expect(popupsShown()).toContain('Updated preset "Favorites" locally — Apply to save.'));
    expect(heading()).toBe("Preset: Favorites");
    expect(presets.summaries()).toEqual([]);

    // Favorites has the tab's filter now, which no other preset may take.
    item = await updateItem("Beach days");
    expect([item.disabled, item.title]).toEqual([true, 'Preset "Favorites" already has this filter.']);
    // A field that would hold Update preset disables it, saying so, where the button would move to the field.
    await type(byId("filter-max-dur-text"), "abc");
    item = await updateItem("Beach days");
    expect([item.disabled, item.title]).toEqual([true, "Correct the maximum duration first."]);
    await type(byId("filter-max-dur-text"), "");

    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["update preset-favorites"]);
    expect(presets.list[0]).toMatchObject({ name: "Favorites", filterState: { onlyNeverPlayed: true } });
  });

  it("Edit… opens Edit Preset on the preset, and Delete… asks first and deletes it until Apply", async () => {
    const { server, presets } = await mountPresets();
    await editPreset("Beach days");
    expect(byId<HTMLInputElement>("filter-preset-edit-name").value).toBe("Beach days");
    await press(buttonIn(topDialog(), "Cancel"));
    expect(appDialogs()).toEqual([]);

    await openPresetMenu("Beach days");
    await pickInMenu("Delete…");
    const confirm = topDialog();
    expect(document.getElementById(confirm.getAttribute("aria-labelledby")!)?.textContent).toBe('Delete preset "Beach days"?');
    await press(buttonIn(confirm, "Cancel"));
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);

    await openPresetMenu("Beach days");
    await pickInMenu("Delete…");
    await press(buttonIn(topDialog(), "Delete"));
    expect(presetRows()).toEqual(["Favorites"]);
    expect(applyShowsChanges()).toBe(true);
    expect(presets.summaries()).toEqual([]);
    await applyAndWait(server);
    expect(presets.summaries()).toEqual(["delete preset-beach"]);
  });

  it("a source's Only this source checks only it until Apply, shown while other enabled sources are checked, tinting the row", async () => {
    const { server } = await mountFilter();
    await openDialog();
    expect(menuLabels((await openSourceMenu(MOVIES))!)).toEqual(new Set(["Only this source", "Copy name", "Copy path"]));
    expect(sourceRow(MOVIES).classList.contains("is-menu-target")).toBe(true);
    await pickInMenu("Only this source");
    expect([box(MOVIES).checked, box(PHOTOS).checked]).toEqual([true, false]);

    // The only enabled source checked has only its copies, and an unchecked one still has Only this source.
    expect(menuLabels((await openSourceMenu(MOVIES))!)).toEqual(new Set(["Copy name", "Copy path"]));
    expect(await copiedBy("Copy name")).toEqual(["Movies"]);
    await openSourceMenu(MOVIES);
    expect(await copiedBy("Copy path")).toEqual(["C:\\media\\movies"]);
    expect(popupsShown()).toEqual(["Path copied. | Movies"]);
    expect(menuLabels((await openSourceMenu(PHOTOS))!)).toEqual(new Set(["Only this source", "Copy name", "Copy path"]));
    // A source turned off on the server keeps its check, which can't change.
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-1", "source-3"]);
  });

  it("Only this source leaves a source turned off on the server unchecked when it was", async () => {
    const enabledOnly = { id: "preset-enabled", kind: "filter" as const, name: "Enabled sources", filterState: { includedSourceIds: ["source-1", "source-2"] } };
    const { server } = await mountFilter([enabledOnly]);
    await pickPreset(enabledOnly.id);
    await openDialog();
    expect([box(MOVIES).checked, box(PHOTOS).checked, box(ARCHIVE).checked]).toEqual([true, true, false]);

    await openSourceMenu(PHOTOS);
    await pickInMenu("Only this source");
    expect([box(MOVIES).checked, box(PHOTOS).checked, box(ARCHIVE).checked]).toEqual([false, true, false]);
    expect((await applyAndWait(server)).includedSourceIds).toEqual(["source-2"]);
  });

  it("a source turned off on the server says so as its row's tooltip and as its disabled Only this source's", async () => {
    await mountFilter();
    await openDialog();
    expect(sourceRow(ARCHIVE).title).toBe(SOURCE_OFF);
    expect(sourceRow(MOVIES).title).toBe("");
    const item = menuItemIn((await openSourceMenu(ARCHIVE))!, "Only this source");
    expect([item.disabled, item.title]).toEqual([true, SOURCE_OFF]);
  });

  it("open at a long press on a preset row or a source, which it leaves unchecked, but not on a preset's drag handle", async () => {
    await mountPresets();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await fingerPress(presetRow("Favorites").querySelector(".preset-name")!, 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Apply", "Load into filter", "Update from filter", "Edit…", "Copy name", "Delete…"]));
    await fingerPress(presetHandle("Favorites"), 500);
    expect([contextMenuShown(), presetRows()]).toEqual([null, ["Favorites", "Beach days"]]);

    vi.useRealTimers();
    await showTab("General");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fingerPress(sourceRow(PHOTOS), 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Only this source", "Copy name", "Copy path"]));
    expect(box(PHOTOS).checked).toBe(true);
  });
});

describe("the profile's default filter", () => {
  it("is what Update on Default writes into, named Update Default, and Apply saves it into the active profile", async () => {
    const { server } = await mountFilter([FAVORITES_PRESET], (fake) =>
      fake.fallback((call) => (call.path === "/api/profiles/default/update" ? json({ ...MAIN_PROFILE, defaultFilter: call.body.defaultFilter }) : null))
    );
    await openDialog();
    await showTab("Presets");
    const update = () => within(dialog()).getByRole("button", { name: /^Update/, hidden: true }) as HTMLButtonElement;
    expect(update().getAttribute("aria-label")).toBe("Update Default");
    expect([update().disabled, update().title]).toEqual([true, "Default already has this filter."]);

    await showTab("General");
    await click(within(dialog()).getByLabelText("Only videos with known loudness"));
    await showTab("Presets");
    expect([update().disabled, update().title]).toEqual([false, "Update Default"]);
    await click(update());
    expect(popupsShown()).toEqual(["Updated Default locally — Apply to save."]);
    expect(update().disabled).toBe(true);
    expect(dialog().querySelector("#filter-dialog-heading")!.textContent).toBe("Preset: Default");

    await apply();
    await waitFor(() => expect(server.requests("POST", "/api/profiles/default/update")).toHaveLength(1));
    expect(server.requests("POST", "/api/profiles/default/update")[0]!.body.defaultFilter.onlyKnownLoudness).toBe(true);
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default"));

    // Choosing a preset names the button for it again.
    fireEvent.change(byId("filter-dialog-preset-select"), { target: { value: FAVORITES_PRESET.id } });
    await settle();
    expect(update().getAttribute("aria-label")).toBe("Update preset");
  });
});

describe("in a profile", () => {
  /** Kids, showing every source, those added later included, and hiding nothing until a test says. */
  const KIDS: Profile = { ...KIDS_PROFILE, followsAllSources: true, sourceIds: [] };

  /**
   * Mounts the page on `active`, the device's active profile, with `profiles` listed, the default profile first, and
   * waits until the page is on it.
   */
  async function mountInProfile(active: Profile, presetList: FakePresets["list"], profiles: Profile[] = [MAIN_PROFILE, active]): Promise<FilterPage> {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: active.id, name: active.name }));
    const mounted = await mountFilter(presetList, (server) => server.on("GET", "/api/profiles", () => json(profileList(profiles))));
    await waitFor(() => expect(byId("profile-btn")?.title).toBe(`Profile: ${active.name}`));
    return mounted;
  }

  it("shares the tag catalog's load under way as the tab opens in a profile hiding a category, asking once", async () => {
    const answers: Array<(response: Response) => void> = [];
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: KIDS.id, name: KIDS.name }));
    const { server } = await mountFilter([], (fake) => {
      fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...KIDS, hiddenCategoryIds: ["moods"] }])));
      fake.on("POST", "/api/tag-editor/model", () => new Promise<Response>((resolve) => answers.push(resolve)));
    });
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
    void openDialog();
    await settle();
    answers.forEach((answer) => answer(json(TAG_MODEL)));
    await settle();
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);
  });

  /** Edit Preset's Show in checkbox for a profile, or "Profiles added later", by its label, after the profile's circle. */
  function showInBox(edit: HTMLElement, label: string): HTMLInputElement {
    return within(edit).getByRole("checkbox", { name: new RegExp(`${label}$`) }) as HTMLInputElement;
  }

  /** What Edit Preset's Show in has checked: each profile by name, then "later" while profiles added later show it. */
  function showInChecked(edit: HTMLElement): string[] {
    return ["Kids", "Travel", "Profiles added later"].filter((label) => showInBox(edit, label).checked).map((label) => (label === "Profiles added later" ? "later" : label));
  }

  it("leaves out the tags, categories, and presets it hides, while the default profile shows everything", async () => {
    // Kids hides the tag Beach, the category People, which hides Alice and Bob, and the preset Recent.
    const kids = { ...KIDS, hiddenTagIds: ["t-beach"], hiddenCategoryIds: ["cat-people"], hiddenPresetIds: [RECENT_PRESET.id] };
    await mountInProfile(kids, [FAVORITES_PRESET, RICH_PRESET, RECENT_PRESET]);
    await pickPreset(RICH_PRESET.id);
    await openDialog();
    await showTab("Tags");
    expect(categoryTitles()).toEqual(["Places", "Mood"]);
    expect(chipNames("Places")).toEqual(["alps"]);
    await showTab("Presets");
    expect(presetRows()).toEqual(["Favorites", "Rich"]);
    expect([...presetSelectInDialog().options].map((option) => option.textContent)).toEqual(["Default", "Favorites", "Rich"]);
    expect(heading()).toBe("Preset: Rich");
    expect(applyShowsChanges()).toBe(false);

    await chooseProfile("Main");
    await waitFor(() => expect(byId("profile-btn").title).toBe("Profile: Main"));
    await showTab("Tags");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    await showTab("Presets");
    expect(presetRows()).toEqual(["Favorites", "Rich", "Recent"]);
  });

  it("says when every tag is hidden", async () => {
    await mountInProfile({ ...KIDS, hiddenCategoryIds: ["cat-places", "cat-people", "cat-mood"] }, []);
    await openDialog();
    await showTab("Tags");
    expect(within(byId("filter-panel-tags")).getByText("No tags yet. Add them in the Tags tab.")).toBeTruthy();
  });

  it("loads a preset without its conditions on hidden tags, naming it unmodified with its hidden sources too, and Apply applies it so", async () => {
    // Kids shows only Movies and hides Beach, so the preset's Photos and Beach don't count.
    const kids = { ...KIDS_PROFILE, sourceIds: ["source-1"], hiddenTagIds: ["t-beach"] };
    const sunny = { id: "preset-sunny", kind: "filter" as const, name: "Sunny", filterState: { includedTagIds: ["t-alps", "t-beach"], includedSourceIds: ["source-1", "source-2"] } };
    const { server } = await mountInProfile(kids, [FAVORITES_PRESET, sunny]);
    await openDialog();
    await showTab("Presets");
    await loadInDialog("Sunny");
    expect(heading()).toBe("Preset: Sunny");
    expect(loadButton().disabled).toBe(true);
    await showTab("Tags");
    expect(chipNames("Places")).toEqual(["alps"]);
    expect(chipState("alps")).toBe("include");

    const applied = await applyAndWait(server);
    expect(applied.includedTagIds).toEqual(["t-alps"]);
    expect(selectedPresetLabel()).toBe("Sunny");
    expect(heading()).toBe("Preset: Sunny");
    expect(applyShowsChanges()).toBe(false);
  });

  it("flags a new or edited preset's name a preset it hides has, saying so, apart from a name a shown one has", async () => {
    await mountInProfile({ ...KIDS, hiddenPresetIds: [RECENT_PRESET.id] }, [FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
    await openDialog();
    await click(box("Only videos with known duration"));
    await showTab("Presets");
    const name = byId<HTMLInputElement>("filter-new-preset-name");

    await addPreset("recent");
    expect(flagged(name)).toBe(true);
    expect(tooltipOf(name)?.textContent).toBe("Use a name no other preset has. A preset this profile hides has it.");
    expect(dialogButton("Add preset").disabled).toBe(true);
    await addPreset("favorites");
    expect(tooltipOf(name)?.textContent).toBe("Use a name no other preset has.");

    await editPreset("Beach days");
    const editName = byId<HTMLInputElement>("filter-preset-edit-name");
    fireEvent.input(editName, { target: { value: "Recent" } });
    await settle();
    expect(flagged(editName)).toBe(true);
    expect(tooltipOf(editName)?.textContent).toBe("Use a name no other preset has. A preset this profile hides has it.");
    expect(byId<HTMLButtonElement>("filter-preset-edit-save-btn").disabled).toBe(true);
    fireEvent.input(editName, { target: { value: "Favorites" } });
    await settle();
    expect(tooltipOf(editName)?.textContent).toBe("Use a name no other preset has.");
  });

  describe("a preset it hides holding the filter", () => {
    const HIDDEN_REASON = "A preset this profile hides already has this filter.";

    /** The button is disabled, with `reason` as its tooltip, or available, with `title` as its tooltip. */
    function expectState(button: HTMLButtonElement, disabled: boolean, title: string): void {
      expect([button.disabled, button.title], title).toEqual([disabled, title]);
    }

    it("disables Add Preset and Update, without naming it, while the filter is its, but not Update on Default, nor for a filter no preset has", async () => {
      await mountInProfile({ ...KIDS, hiddenPresetIds: [RECENT_PRESET.id] }, [FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
      await openDialog();
      await showTab("Presets");
      fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
      await chooseInDialog("Beach days");

      // Recent's filter.
      await click(box("Only never played"));
      expectState(dialogButton("Add preset"), true, HIDDEN_REASON);
      expectState(dialogButton("Update preset"), true, HIDDEN_REASON);
      // Update on Default writes the profile's default filter, which the server never compares with presets.
      await chooseInDialog("");
      expectState(dialogButton("Update Default"), false, "Update Default");

      await click(box("Only videos with known duration"));
      expectState(dialogButton("Add preset"), false, "Add preset");
      expectState(dialogButton("Update Default"), false, "Update Default");
      await chooseInDialog("Beach days");
      expectState(dialogButton("Update preset"), false, "Update preset");
    });

    it("leaves Update to the server's check when the chosen preset holds a condition on what the profile hides", async () => {
      // Kids hides Beach, so Beach days loads with no tag, and the server keeps its condition on Beach in an Update.
      await mountInProfile({ ...KIDS, hiddenTagIds: ["t-beach"], hiddenPresetIds: [RECENT_PRESET.id] }, [FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET]);
      await openDialog();
      await showTab("Presets");
      fireEvent.input(byId("filter-new-preset-name"), { target: { value: "Mine" } });
      await loadInDialog("Beach days");

      await click(box("Only never played"));
      expectState(dialogButton("Add preset"), true, HIDDEN_REASON);
      expectState(dialogButton("Update preset"), false, "Update preset");

      // A row's Update from filter goes by that row: Favorites holds no condition on what Kids hides, so it would store
      // Recent's filter, while Beach days holds one on Beach, which only the server merges.
      const favorites = menuItemIn(await openPresetMenu("Favorites"), "Update from filter");
      expect([favorites.disabled, favorites.title]).toEqual([true, HIDDEN_REASON]);
      fireEvent.pointerDown(byId("filter-new-preset-name"));
      await settle();
      expect(contextMenuShown()).toBeNull();
      expect(menuItemIn(await openPresetMenu("Beach days"), "Update from filter").disabled).toBe(false);
    });
  });

  it("Add Preset in another profile asks nothing, and Apply creates the preset for every profile", async () => {
    const { presets } = await mountInProfile(KIDS, []);
    await openDialog();
    await click(box("Only never played"));
    await showTab("Presets");
    await addPreset("Mine");
    expect(appDialogs()).toEqual([]);
    expect(presetRows()).toEqual(["Mine"]);
    expect(byId<HTMLInputElement>("filter-new-preset-name").value).toBe("");

    await apply();
    await waitFor(() => expect(presets.summaries()).toEqual(["add Mine"]));
  });

  it("Edit Preset's Show in alone is a change, which Apply saves and Discard changes drops, and a new preset's changed Show in is saved under the id the server gave it", async () => {
    const { page, presets } = await mountInProfile(MAIN_PROFILE, [FAVORITES_PRESET, BEACH_PRESET], [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await openDialog();
    await showTab("Presets");

    let edit = await editPreset("Beach days");
    expect(showInChecked(edit)).toEqual(["Kids", "Travel", "later"]);
    expect(within(edit).getByText("Main shows every preset.")).toBeTruthy();
    await click(showInBox(edit, "Kids"));
    await press(byId("filter-preset-edit-save-btn"));
    expect(appDialogs()).toEqual([]);
    expect(applyShowsChanges()).toBe(true);
    expect(presetRows()).toEqual(["Favorites", "Beach days"]);

    await click(discardButton());
    expect(applyShowsChanges()).toBe(false);
    edit = await editPreset("Beach days");
    expect(showInChecked(edit)).toEqual(["Kids", "Travel", "later"]);

    await click(showInBox(edit, "Kids"));
    await press(byId("filter-preset-edit-save-btn"));
    await apply();
    await waitFor(() => expect(presets.summaries()).toEqual(["visibility preset-beach travel later"]));
    expect(presets.writes[0]!.body).toEqual({ changes: [{ kind: "preset", id: BEACH_PRESET.id, showsInNewProfiles: true, profileIds: ["travel"] }], clientId: page.clientId() });
    expect(applyShowsChanges()).toBe(false);

    // A new preset's Show in starts at every profile.
    await showTab("General");
    await click(box("Only never played"));
    await showTab("Presets");
    await addPreset("Mine");
    edit = await editPreset("Mine");
    expect(showInChecked(edit)).toEqual(["Kids", "Travel", "later"]);
    await click(showInBox(edit, "Travel"));
    await press(byId("filter-preset-edit-save-btn"));
    await apply();
    await waitFor(() => expect(presets.summaries().slice(1)).toEqual(["add Mine", "visibility preset-3 kids later"]));
    expect(applyShowsChanges()).toBe(false);
  });

  it("a drag moves only the dragged preset, those it hides keeping their places, two drags in turn, and Apply sends every preset in the new order", async () => {
    // Kids hides Beach days, so it shows Favorites, Recent, and Rich.
    const { presets } = await mountInProfile({ ...KIDS, hiddenPresetIds: [BEACH_PRESET.id] }, [FAVORITES_PRESET, BEACH_PRESET, RECENT_PRESET, RICH_PRESET]);
    await openDialog();
    await showTab("Presets");
    expect(presetRows()).toEqual(["Favorites", "Recent", "Rich"]);

    // Rich goes right before Favorites, ahead of Beach days, then Recent right before Rich, so Beach days ends up last;
    // moving the shown presets among the places they held would leave it second.
    await dragPreset("Rich", -2);
    expect(presetRows()).toEqual(["Rich", "Favorites", "Recent"]);
    await dragPreset("Recent", -2);
    expect(presetRows()).toEqual(["Recent", "Rich", "Favorites"]);
    expect(applyShowsChanges()).toBe(true);

    await apply();
    await waitFor(() => expect(presets.summaries()).toEqual([`reorder ${[RECENT_PRESET, RICH_PRESET, FAVORITES_PRESET, BEACH_PRESET].map((preset) => preset.id).join(",")}`]));
  });
});

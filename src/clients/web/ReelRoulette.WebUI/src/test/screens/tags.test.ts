// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusLogLine } from "../../logging/relayLogLines";
import type { Profile } from "../../profiles/profileModel";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import { NOTHING_HIDDEN } from "../profileFixtures";
import { tagNameTakenMessage } from "../../tags/tagEditorModel";
import { TAG_GONE } from "../serverReasons";
import {
  backGesture,
  chooseProfile,
  click,
  closeNotices,
  contextMenuShown,
  copiedBy,
  currentStyle,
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
  profileList,
  randomAnswer,
  removeClipboard,
  resetPage,
  rightClick,
  selectedPresetLabel,
  settle,
  status,
  stubClipboard,
  stubExecCommand,
  stubRowLayout,
  stubScroller,
  tapPage,
  TRAVEL_PROFILE,
  unauthorizedLogLine,
  useStylesheet,
  VERSION_ANSWER
} from "./pageHarness";

/** The fake server's catalog and each item's tags, by id, which its tag model counts across the items a load names. */
interface TagModel {
  categories: Array<{ id: string; name: string; sortOrder: number }>;
  tags: Array<{ id: string; name: string; categoryId: string }>;
  items: Array<{ itemId: string; tagIds: string[] }>;
}

/** The tag model's answer for the items `ids` names: how many of them hold each tag, and how many there are. */
function countedModel(model: TagModel, ids: readonly string[]) {
  const named = model.items.filter((item) => ids.includes(item.itemId));
  const counts = new Map<string, number>();
  for (const item of named) {
    for (const tagId of item.tagIds) {
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    }
  }
  const tagCounts = [...counts].map(([tagId, itemCount]) => ({ tagId, itemCount }));
  return { categories: model.categories, tags: model.tags, tagCounts, itemCount: named.length };
}

/**
 * Categories in the server's order, with Uncategorized, which the server always lists, last, and tags whose ids differ
 * from their names. "Loose" has no category, so the editor and the Filter tab show it under Uncategorized.
 */
const TAG_MODEL: TagModel = {
  categories: [
    { id: "cat-places", name: "Places", sortOrder: 0 },
    { id: "cat-mood", name: "Mood", sortOrder: 1 },
    { id: "cat-people", name: "People", sortOrder: 2 },
    { id: "uncategorized", name: "Uncategorized", sortOrder: 2147483647 }
  ],
  tags: [
    { id: "t-beach", name: "Beach", categoryId: "cat-places" },
    { id: "t-alps", name: "alps", categoryId: "cat-places" },
    { id: "t-bob", name: "Bob", categoryId: "cat-people" },
    { id: "t-alice", name: "Alice", categoryId: "cat-people" },
    { id: "t-calm", name: "Calm", categoryId: "cat-mood" },
    { id: "t-loose", name: "Loose", categoryId: "" }
  ],
  items: [{ itemId: "item-video", tagIds: ["t-beach", "t-bob"] }]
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

/**
 * A scan by tag id, whose rows the tab names from the catalog. Loose's row has no files and is dropped; alps has
 * nothing to change and shows only with View all.
 */
const SCAN = {
  rows: [
    {
      tagId: "t-calm",
      totalMatchedCount: 2,
      wouldChangeCount: 1,
      files: [
        { itemId: "item-3", fullPath: "C:\\media\\calm 1.mp4", displayPath: "calm 1.mp4", needsChange: true },
        { itemId: "item-4", fullPath: "C:\\media\\calm 2.mp4", displayPath: "calm 2.mp4", needsChange: false }
      ]
    },
    {
      tagId: "t-beach",
      totalMatchedCount: 3,
      wouldChangeCount: 2,
      files: [
        { itemId: "item-1", fullPath: "C:\\media\\beach a.mp4", displayPath: "beach a.mp4", needsChange: true },
        { itemId: "item-2", fullPath: "C:\\media\\beach b.mp4", displayPath: "beach b.mp4", needsChange: true },
        { itemId: "item-5", fullPath: "C:\\media\\beach c.mp4", displayPath: "beach c.mp4", needsChange: false }
      ]
    },
    {
      tagId: "t-alps",
      totalMatchedCount: 1,
      wouldChangeCount: 0,
      files: [{ itemId: "item-6", fullPath: "C:\\media\\alps.mp4", displayPath: "alps.mp4", needsChange: false }]
    },
    { tagId: "t-loose", totalMatchedCount: 0, wouldChangeCount: 0, files: [] }
  ]
};

const BEACH_PRESET = {
  id: "preset-beach",
  kind: "filter" as const,
  name: "Beach days",
  filterState: { includedTagIds: ["t-beach"], excludedTagIds: [], includedSourceIds: [] }
};

/** The requests a tag editor save sends, in the order the editor sends them. */
const SAVE_PATHS = [
  "/api/tag-editor/upsert-category",
  "/api/tag-editor/delete-category",
  "/api/tag-editor/create-tag",
  "/api/tag-editor/update-tag",
  "/api/tag-editor/delete-tag",
  "/api/profiles/visibility",
  "/api/tag-editor/apply-item-tags",
  "/api/autotag/apply"
];

/** The fake server's tag catalog, scan, and save routes. Tests change them, fail them, and hold their replies. */
interface FakeTags {
  model: TagModel;
  modelStatus: number;
  scan: unknown;
  scanStatus: number;
  /** Save paths that answer with a status, or throw as an unreachable server does when the status is 0. */
  failures: Map<string, number>;
  /** The reason a save path in `failures` gives, or null for none. */
  failureReason: string | null;
  /** While set, scan and save replies wait until `release`. */
  holding: boolean;
  release(): Promise<void>;
  modelRequests(): any[];
  scans(): any[];
  /** The save requests the page sent, oldest first. */
  saves(): Array<{ path: string; body: any }>;
}

function serveTags(server: FakeServer): FakeTags {
  const held: Array<() => void> = [];
  const tags: FakeTags = {
    model: structuredClone(TAG_MODEL),
    modelStatus: 200,
    scan: SCAN,
    scanStatus: 200,
    failures: new Map(),
    failureReason: null,
    holding: false,
    async release() {
      tags.holding = false;
      for (const resolve of held.splice(0)) {
        resolve();
      }
      await settle();
    },
    modelRequests: () => server.requests("POST", "/api/tag-editor/model").map((call) => call.body),
    scans: () => server.requests("POST", "/api/autotag/scan").map((call) => call.body),
    saves: () =>
      server.calls.filter((call) => call.method === "POST" && SAVE_PATHS.includes(call.path)).map((call) => ({ path: call.path, body: call.body }))
  };
  const hold = async () => {
    if (tags.holding) {
      await new Promise<void>((resolve) => held.push(resolve));
    }
  };
  server.on("POST", "/api/tag-editor/model", (call) => {
    if (tags.modelStatus !== 200) {
      return status(tags.modelStatus);
    }
    const ids: string[] = call.body?.itemIds ?? [];
    return json(countedModel(tags.model, ids));
  });
  server.on("POST", "/api/autotag/scan", async () => {
    await hold();
    return tags.scanStatus === 200 ? json(tags.scan) : status(tags.scanStatus);
  });
  for (const path of SAVE_PATHS) {
    server.on("POST", path, async (call) => {
      await hold();
      const failure = tags.failures.get(path);
      if (failure === 0) {
        throw new TypeError("Failed to fetch");
      }
      if (failure) {
        return tags.failureReason ? json({ error: tags.failureReason }, failure) : status(failure);
      }
      // The catalog takes item tag changes, so the tags the tab loads again once a save lands show them, and Tag apply
      // answers how many of the named items the catalog holds.
      if (path === "/api/tag-editor/apply-item-tags") {
        const ids: string[] = call.body?.itemIds ?? [];
        const named = tags.model.items.filter((candidate) => ids.includes(candidate.itemId));
        for (const item of named) {
          const removed = new Set<string>(call.body?.removeTagIds ?? []);
          item.tagIds = item.tagIds.filter((tagId) => !removed.has(tagId));
          for (const tagId of call.body?.addTagIds ?? []) {
            if (!item.tagIds.includes(tagId)) {
              item.tagIds.push(tagId);
            }
          }
        }
        return json({ count: named.length });
      }
      if (path === "/api/autotag/apply") {
        const assignments: Array<{ tagId: string; itemIds: string[] }> = call.body?.assignments ?? [];
        return json({ applied: assignments.map((assignment) => ({ tagId: assignment.tagId, changedItemIds: [] })) });
      }
      // The catalog's routes answer with no body.
      return new Response(null, { status: 200 });
    });
  }
  return tags;
}

/** Another device's catalog change, as the server sends it: the catalog it keeps now, and the tags a rename merged into others. */
function catalogEvent(tags: FakeTags, merges: Array<{ fromId: string; intoId: string }> = []) {
  return { reason: "updateTag", categories: tags.model.categories, tags: tags.model.tags, merges };
}

interface TagPage {
  page: MountedPage;
  server: FakeServer;
  tags: FakeTags;
}

/** The server the page `mountTags` mounted last talks to. */
let mountedServer: FakeServer | null = null;

/** Mounts the page against the tag catalog above and, unless `play` is false, plays the video it tags. */
async function mountTags(
  options: { play?: boolean; setup?: (server: FakeServer, tags: FakeTags) => void } = {}
): Promise<TagPage> {
  const server = new FakeServer();
  const tags = serveTags(server);
  server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
  server.on("GET", "/api/sources", () => json([]));
  options.setup?.(server, tags);
  mountedServer = server;
  const page = mountPage({ server });
  await pageReady(server);
  await settle();
  if (options.play !== false) {
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain("/api/media/item-video"));
  }
  return { page, server, tags };
}


/** Presses a button the way a browser does: it takes focus, then it is clicked. */
async function press(button: HTMLElement): Promise<void> {
  button.focus();
  fireEvent.click(button);
  await settle();
}

async function typeInto(element: Element, text: string): Promise<void> {
  fireEvent.input(element, { target: { value: text } });
  await settle();
}

async function choose(select: Element, value: string): Promise<void> {
  fireEvent.change(select, { target: { value } });
  await settle();
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function editor(): HTMLElement {
  return byId("tag-editor");
}

function panel(): HTMLElement {
  return panelElement();
}

/** Whether the panel is open on the Tags tab. */
function isOpen(): boolean {
  return !panel().hidden && !byId("panel-page-tags").hidden;
}

/** A tab of the panel's own tab row. */
function panelTab(name: "Library" | "Filter" | "Tags"): HTMLButtonElement {
  // A tab's name says so while it holds unsaved changes.
  return within(panel().querySelector(".panel-tablist") as HTMLElement).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true }) as HTMLButtonElement;
}

/** Opens the panel with the panel button, unless it is open, and chooses the Tags tab. */
async function openEditor(): Promise<void> {
  if (panel().hidden) {
    await click(byId("right-panel-btn"));
  }
  await click(panelTab("Tags"));
  expect(isOpen()).toBe(true);
}

/** The panel's Close, which leaves the Tags tab as the tag editor's Close closed the editor. */
function closeButton(): HTMLButtonElement {
  return panelCloseButton();
}

function headerButton(name: "Auto Tag"): HTMLButtonElement {
  return within(editor().querySelector(".tag-editor-header") as HTMLElement).getByRole("button", { name }) as HTMLButtonElement;
}

function discardButton(): HTMLButtonElement {
  return byId<HTMLButtonElement>("tag-editor-discard-btn");
}

/** Waits long enough for a load that a server event asked for to have gone, had it gone. */
async function waitForEventLoad(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS + 50));
  await settle();
}

function saveButton(): HTMLButtonElement {
  return byId<HTMLButtonElement>("tag-editor-apply-btn");
}

/** Save is enabled, orange, and shows its unsaved-changes dot while there is something to save. */
function savePending(): boolean {
  const pending = saveButton().classList.contains("has-pending");
  if (pending === saveButton().disabled) {
    throw new Error("Save is marked pending but disabled, or the reverse.");
  }
  if (pending === saveButton().querySelector<HTMLElement>(".unsaved-dot")!.hidden) {
    throw new Error("Save is marked pending without its dot, or the reverse.");
  }
  return pending;
}

async function save(): Promise<void> {
  await click(saveButton());
}

function body(): HTMLElement {
  return byId("tag-editor-body");
}

function category(title: string): HTMLElement {
  const found = Array.from(body().querySelectorAll<HTMLElement>(".tag-category")).find(
    (candidate) => candidate.querySelector(".tag-category-name")?.textContent === title
  );
  if (!found) {
    throw new Error(`No tag category named ${title}.`);
  }
  return found;
}

function categoryTitles(): string[] {
  return Array.from(body().querySelectorAll(".tag-category-name")).map((node) => node.textContent ?? "");
}

function chipNames(title: string): string[] {
  return Array.from(category(title).querySelectorAll(".tag-chip-label")).map((node) => node.textContent ?? "");
}

function categoryButton(title: string, label: string): HTMLButtonElement {
  return within(category(title)).getAllByTitle(label)[0] as HTMLButtonElement;
}

/** The button in a category's header that expands and collapses it. */
function categoryToggle(title: string): HTMLButtonElement {
  return category(title).querySelector(".tag-category-toggle") as HTMLButtonElement;
}

/** The category's drag handle, which is Uncategorized's dimmed one for Uncategorized. */
function handle(title: string): HTMLButtonElement {
  return category(title).querySelector(".drag-handle") as HTMLButtonElement;
}

/**
 * Drags a category by its handle `places` categories down, or up when negative, with the categories laid out 40 px
 * tall, as collapsed ones are, 12 px apart: pressed at its middle, moved past the start distance, and dropped just past
 * the middle of the category it lands on.
 */
async function dragCategory(title: string, places: number): Promise<void> {
  stubRowLayout("#tag-editor-body .tag-category", () => 40, 12);
  const from = categoryTitles().indexOf(title);
  const start = from * 52 + 20;
  const past = Math.sign(places) * 10;
  pointerDown(handle(title), start);
  await pointerMove(start + past);
  await pointerMove((from + places) * 52 + 20 + past);
  await pointerUp();
}

function categoryGrid(title: string): HTMLElement {
  return category(title).querySelector(".tag-grid") as HTMLElement;
}

function chip(name: string): HTMLElement {
  const found = Array.from(body().querySelectorAll<HTMLElement>(".tag-chip")).find(
    (candidate) => candidate.querySelector(".tag-chip-label")?.textContent === name
  );
  if (!found) {
    throw new Error(`No tag chip named ${name}.`);
  }
  return found;
}

/** A chip's Add or Remove, named "Add to item {tag}" or "Remove from item {tag}", or "items", or null while it doesn't show. */
function findChipButton(name: string, action: "Add" | "Remove"): HTMLButtonElement | null {
  const label = new RegExp(`^${action === "Add" ? "Add to" : "Remove from"} items? ${name}$`);
  return Array.from(chip(name).querySelectorAll("button")).find((candidate) => label.test(candidate.getAttribute("aria-label") ?? "")) ?? null;
}

function chipButton(name: string, action: "Add" | "Remove"): HTMLButtonElement {
  const button = findChipButton(name, action);
  if (!button) {
    throw new Error(`Tag chip ${name} shows no ${action} button.`);
  }
  return button;
}

/** The tooltips of the buttons a chip shows, in order. */
function chipButtons(name: string): string[] {
  return Array.from(chip(name).querySelectorAll("button")).map((button) => button.title);
}

/** Whether the playing item has the tag, and the change the editor holds for it. */
function chipState(name: string): { has: "all" | "some" | "none"; pending: "add" | "remove" | null } {
  const element = chip(name);
  const has = element.classList.contains("state-all") ? "all" : element.classList.contains("state-some") ? "some" : "none";
  const add = findChipButton(name, "Add")?.classList.contains("is-selected") ?? false;
  const remove = findChipButton(name, "Remove")?.classList.contains("is-selected") ?? false;
  if (add && remove) {
    throw new Error(`Tag chip ${name} holds both changes.`);
  }
  return { has, pending: add ? "add" : remove ? "remove" : null };
}

/** A category's header, the surface of its menu. */
function header(title: string): HTMLElement {
  return category(title).querySelector(".tag-category-header") as HTMLElement;
}

/** Opens a tag's menu with a right-click on its name, and answers it. */
async function openTagMenu(name: string): Promise<HTMLElement> {
  rightClick(chip(name).querySelector(".tag-chip-label")!);
  await settle();
  return shownMenu();
}

/** Opens a category's menu with a right-click on its header's padding, and answers it. */
async function openCategoryMenu(title: string): Promise<HTMLElement> {
  rightClick(header(title));
  await settle();
  return shownMenu();
}

function shownMenu(): HTMLElement {
  const menu = contextMenuShown();
  if (!menu) {
    throw new Error("No context menu shows.");
  }
  return menu;
}

/** Picks `label` in the context menu showing. */
async function pick(label: string): Promise<void> {
  await click(menuItemIn(shownMenu(), label));
}

/** Opens Edit Tag on a tag from its menu's Edit…. */
async function editTag(name: string): Promise<void> {
  await openTagMenu(name);
  await pick("Edit…");
}

function footerCategory(): HTMLSelectElement {
  return byId<HTMLSelectElement>("tag-editor-category-select");
}

function optionLabels(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((option) => option.textContent ?? "");
}

function newTagField(): HTMLInputElement {
  return within(editor()).getByPlaceholderText("New tag name") as HTMLInputElement;
}

async function addTag(name: string, categoryId?: string): Promise<void> {
  if (categoryId) {
    await choose(footerCategory(), categoryId);
  }
  await typeInto(newTagField(), name);
  await click(within(editor()).getByRole("button", { name: "Add tag" }));
}

function addTagButton(): HTMLButtonElement {
  return byId<HTMLButtonElement>("tag-editor-add-tag-btn");
}

/** The in-app dialogs open. The tag editor's render before the confirmations, so the last one is on top. */
function appDialogs(): HTMLDialogElement[] {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog"));
}

/** Clicks a tag's name, with the keys held. */
async function clickTag(name: string, keys: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}): Promise<void> {
  fireEvent.click(chip(name).querySelector(".tag-chip-label")!, keys);
  await settle();
}

/** Selects the tags with a Ctrl+click on each. */
async function selectTags(...names: string[]): Promise<void> {
  for (const name of names) {
    await clickTag(name, { ctrlKey: true });
  }
}

/** Whether a tag shows its check. */
function showsCheck(name: string): boolean {
  return chip(name).querySelector(".tag-chip-check") !== null;
}

/** The tags selected. Every tag shows its check while any is, and otherwise only a tag with no buttons does. */
function selectedTags(): string[] {
  const chips = Array.from(body().querySelectorAll<HTMLElement>(".tag-chip"));
  const selected = chips.filter((element) => element.classList.contains("is-selected"));
  for (const element of chips) {
    const checked = element.querySelector(".tag-chip-check") !== null;
    if (checked === (element.querySelector("button") !== null) || (selected.length > 0 && !checked)) {
      throw new Error(`${element.textContent} shows the wrong controls.`);
    }
  }
  return selected.map((element) => element.querySelector(".tag-chip-label")!.textContent!);
}

type NameDialogTitle = "Edit Tag" | "Edit Category" | "New Category";

function findNameDialog(title: NameDialogTitle): HTMLDialogElement | null {
  return appDialogs().find((dialog) => dialog.querySelector("h3")?.textContent === title) ?? null;
}

function nameDialog(title: NameDialogTitle): HTMLDialogElement {
  const found = findNameDialog(title);
  if (!found) {
    throw new Error(`The ${title} dialog is not open.`);
  }
  return found;
}

function nameField(title: NameDialogTitle): HTMLInputElement {
  return within(nameDialog(title)).getByLabelText(title === "Edit Tag" ? "Tag Name" : "Category Name") as HTMLInputElement;
}

function dialogButton(dialog: HTMLElement, label: string): HTMLButtonElement {
  return within(dialog).getByRole("button", { name: label }) as HTMLButtonElement;
}

/** What the field's tooltip says while it shows its red icon, or null while it shows none, as while it fades out. */
function fieldProblem(field: HTMLInputElement): string | null {
  const wrapper = field.closest(".vfield")!;
  return wrapper.querySelector(".vfield-icon:not(.is-fading-out)") ? (wrapper.querySelector(".vfield-tip")?.textContent ?? "") : null;
}

/** Disabled without the icon a held action shows. */
function disabledWithoutIcon(button: HTMLButtonElement): boolean {
  return (
    button.disabled &&
    !button.classList.contains("shows-problem") &&
    button.querySelector(".btn-problem") === null
  );
}

async function pressEnter(field: HTMLInputElement): Promise<void> {
  fireEvent.keyDown(field, { key: "Enter" });
  await settle();
}

function modal(): HTMLDialogElement {
  return nameDialog("Edit Tag");
}

function modalOpen(): boolean {
  return findNameDialog("Edit Tag") !== null;
}

function modalName(): HTMLInputElement {
  return nameField("Edit Tag");
}

function modalCategory(): HTMLSelectElement {
  return within(modal()).getByLabelText("Category") as HTMLSelectElement;
}

function modalButton(name: "Cancel" | "Save" | "Delete"): HTMLButtonElement {
  return dialogButton(modal(), name);
}

/** Edit {n} Tags, or null while it is closed. */
function findTagsDialog(): HTMLDialogElement | null {
  return appDialogs().find((dialog) => /^Edit \d+ Tags$/.test(dialog.querySelector("h3")?.textContent ?? "")) ?? null;
}

/** Edit {n} Tags, opened from the selected tag's Edit…. */
async function editSelected(name: string): Promise<HTMLDialogElement> {
  await editTag(name);
  return findTagsDialog()!;
}

/** The confirmation on top, which asks before an action. */
function confirmation(): HTMLDialogElement {
  const top = appDialogs().at(-1);
  if (!top || top.getAttribute("role") !== "alertdialog") {
    throw new Error("No confirmation is open.");
  }
  return top;
}

function confirmMessage(): string {
  const dialog = confirmation();
  return document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent ?? "";
}

async function answer(label: "Cancel" | "Delete"): Promise<void> {
  await press(dialogButton(confirmation(), label));
}

/** Opens Edit Tag on a tag, deletes it, and confirms. */
async function deleteTag(name: string): Promise<void> {
  await editTag(name);
  await press(modalButton("Delete"));
  await answer("Delete");
}

/** Opens Edit Category on a category from its menu's Edit…. */
async function editCategory(title: string): Promise<void> {
  await openCategoryMenu(title);
  await pick("Edit…");
}

async function newCategory(): Promise<void> {
  await press(within(editor()).getByRole("button", { name: "Add category" }));
}

/** The lines the mounted page relayed starting with `text`, a message or a state with no message, whatever was playing. */
function relayedLines(text: string): string[] {
  return mountedServer!.logLines().filter((line) => line.startsWith(`status=${text}`));
}

/**
 * Waits until a save that landed has said so, which pops up and relays its text. The relay holds back a repeat within
 * a second, so a second save soon after relays nothing more.
 */
async function expectSaved(): Promise<void> {
  await waitFor(() => expect(relayedLines("Tag editor changes applied hasCurrent=")).not.toEqual([]));
}

/**
 * Expects the in-app notice to show `message`, alone, with the `last.log` line a message gets while the video
 * `mountTags` plays is current, then closes it.
 */
async function expectNotice(server: FakeServer, message: string, logText = message): Promise<void> {
  await waitFor(() => expect(openNotices()).toEqual([message]));
  await waitFor(() => expect(server.logLines()).toContain(statusLogLine(logText, { id: VIDEO_ITEM.id }, 1)));
  await closeNotices();
  expect(openNotices()).toEqual([]);
}

/** The header's pairing prompt, found while it is hidden too. */
function pairingPrompt(): HTMLElement {
  return screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
}

/** A success whose body is a proxy's page in place of JSON. */
function htmlPage(): Response {
  return new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } });
}

/** Auto Tag, over the whole page, or null while it is closed. */
function findAutoTag(): HTMLDialogElement | null {
  return document.getElementById("autotag") as HTMLDialogElement | null;
}

function autoTag(): HTMLDialogElement {
  const found = findAutoTag();
  if (!found) {
    throw new Error("Auto Tag is not open.");
  }
  return found;
}

/** Opens Auto Tag with the Tags tab's Auto Tag button. */
async function openAutoTag(): Promise<void> {
  await press(headerButton("Auto Tag"));
  autoTag();
}

function autoTagButton(name: "Close" | "Cancel" | "Apply" | "Select all" | "Deselect all" | "Scan Files"): HTMLButtonElement {
  return within(autoTag()).getByRole("button", { name }) as HTMLButtonElement;
}

function autoTagStatus(): string {
  return byId("autotag-status").textContent ?? "";
}

function results(): HTMLElement {
  return byId("autotag-results");
}

function progressShown(): boolean {
  return !byId("autotag-progress").hidden;
}

function scanButton(): HTMLButtonElement {
  return autoTagButton("Scan Files");
}

async function scan(): Promise<void> {
  await click(scanButton());
}

function autoTagBox(label: "Scan full library" | "View all matches"): HTMLInputElement {
  return within(autoTag()).getByLabelText(label) as HTMLInputElement;
}

function row(tagName: string): HTMLElement {
  const found = Array.from(results().querySelectorAll<HTMLElement>(".autotag-result")).find(
    (candidate) => rowCells(candidate)[0] === tagName
  );
  if (!found) {
    throw new Error(`No Auto Tag row for ${tagName}.`);
  }
  return found;
}

/** The tag name, total matched, and to-be-changed count a row shows. */
function rowCells(element: HTMLElement): string[] {
  return Array.from(element.querySelectorAll(".autotag-row-main > span")).map((node) => node.textContent ?? "");
}

function rowNames(): string[] {
  return Array.from(results().querySelectorAll<HTMLElement>(".autotag-result")).map((element) => rowCells(element)[0]!);
}

function rowCheck(tagName: string): HTMLInputElement {
  return row(tagName).querySelector(".autotag-row-main input[type=checkbox]") as HTMLInputElement;
}

/** A row's files, or null while it is collapsed. */
function rowFiles(tagName: string): HTMLElement | null {
  return row(tagName).querySelector(".autotag-files");
}

function fileNames(tagName: string): string[] {
  return Array.from(rowFiles(tagName)?.querySelectorAll(".autotag-file span") ?? []).map((node) => node.textContent ?? "");
}

function fileCheck(tagName: string, displayPath: string): HTMLInputElement {
  const found = Array.from(rowFiles(tagName)?.querySelectorAll<HTMLElement>(".autotag-file") ?? []).find(
    (candidate) => candidate.querySelector("span")?.textContent === displayPath
  );
  if (!found) {
    throw new Error(`No file ${displayPath} under ${tagName}.`);
  }
  return found.querySelector("input") as HTMLInputElement;
}

async function expand(tagName: string): Promise<void> {
  await click(within(row(tagName)).getByRole("button", { name: "Expand" }));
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

/** A library of the playing item and one more, so tag saves have loaded tiles. */
function serveLibrary(server: FakeServer): void {
  const tile = (id: string, tagIds: string[]) => ({
    id,
    sourceId: "source-1",
    fileName: `${id}.mp4`,
    fullPath: `C:\\media\\${id}.mp4`,
    relativePath: `${id}.mp4`,
    mediaType: 0,
    durationSeconds: 60,
    playCount: 0,
    isFavorite: false,
    isBlacklisted: false,
    tagIds,
    hasThumbnail: false,
    thumbnailWidth: 1920,
    thumbnailHeight: 1080
  });
  server.on("POST", "/api/library/query", () =>
    json({ items: [tile("item-video", ["t-beach", "t-bob"]), tile("item-2", ["t-beach"])], totalCount: 2, searchBaselineCount: 2 })
  );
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
  it("opens after loading the tags of the playing item, or of no item when nothing plays", async () => {
    const { tags } = await mountTags({ play: false });
    expect(isOpen()).toBe(false);

    await openEditor();
    expect(tags.modelRequests()).toEqual([{ itemIds: [] }]);
    expect(within(editor()).queryAllByRole("tab")).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(savePending()).toBe(false);

    await click(closeButton());
    expect(isOpen()).toBe(false);
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await openEditor();
    expect(tags.modelRequests()[1]).toEqual({ itemIds: ["item-video"] });
    expect(chipState("Beach").has).toBe("all");
  });

  it("keeps its changes without asking when the panel closes or another tab shows, until Discard changes drops them at once", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await click(chipButton("Calm", "Add"));
    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Scenery");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    await click(closeButton());
    expect(appDialogs()).toEqual([]);
    expect(isOpen()).toBe(false);

    await openEditor();
    expect(chipState("Calm").pending).toBe("add");
    expect(categoryTitles()).toContain("Scenery");
    expect(savePending()).toBe(true);
    await click(panelTab("Library"));
    expect(appDialogs()).toEqual([]);
    await click(panelTab("Tags"));
    expect(chipState("Calm").pending).toBe("add");

    await press(discardButton());
    expect(appDialogs()).toEqual([]);
    expect(isOpen()).toBe(true);
    expect(tags.saves()).toEqual([]);
    expect(chipState("Calm").pending).toBe(null);
    expect(categoryTitles()).toContain("Places");
    expect(savePending()).toBe(false);
    expect(tags.modelRequests()).toHaveLength(4);
  });

  it("has Discard changes, with its tooltip and no dot", async () => {
    await mountTags();
    await openEditor();
    const discard = discardButton();
    expect([discard.title, discard.getAttribute("aria-label")]).toEqual(["Discard changes", "Discard changes"]);
    expect(discard.querySelector(".unsaved-dot")).toBeNull();
  });

  it("Save shows the unsaved-changes dot, as the panel's tabs do, only while there are changes", async () => {
    await mountTags();
    await openEditor();
    const saveDot = () => saveButton().querySelector<HTMLElement>(".unsaved-dot")!;
    expect(saveButton().getAttribute("aria-label")).toBe("Save");
    expect(saveDot().hidden).toBe(true);

    await click(chipButton("Calm", "Add"));
    expect(saveDot().hidden).toBe(false);
    await click(chipButton("Calm", "Add"));
    expect(chipState("Calm").pending).toBe(null);
    expect(saveDot().hidden).toBe(true);

    await click(chipButton("Calm", "Add"));
    await save();
    await expectSaved();
    expect(saveDot().hidden).toBe(true);
  });

  it("stays open and says why when the tags cannot load", async () => {
    const { server, tags } = await mountTags({ setup: (_server, fake) => (fake.modelStatus = 500) });
    await openEditor();
    await expectNotice(server, "Tag editor unavailable.", "Tag editor unavailable (HTTP 500).");
    expect(body().textContent).toBe("");

    tags.modelStatus = 200;
    await click(panelTab("Library"));
    await click(panelTab("Tags"));
    await waitFor(() => expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]));
    await click(chipButton("Calm", "Add"));
    tags.modelStatus = 503;
    await press(discardButton());
    await expectNotice(server, "Tag load failed.", "Tag load failed (HTTP 503).");
    expect(isOpen()).toBe(true);
  });

  it("says tags that aren't JSON, such as a proxy's page, are an unexpected response, naming the content type only in the log", async () => {
    const { server } = await mountTags({ setup: (fake) => fake.on("POST", "/api/tag-editor/model", () => htmlPage()) });
    await openEditor();
    await expectNotice(
      server,
      "Tag editor unavailable: The server sent an unexpected response.",
      "Tag editor unavailable: The server sent an unexpected response (text/html)."
    );
    expect(body().textContent).toBe("");
  });

  it("shows only the pairing prompt when the tags answer 401, and logs it", async () => {
    const { server, tags } = await mountTags({ setup: (_server, fake) => (fake.modelStatus = 401) });
    expect(pairingPrompt().style.display).toBe("none");
    await openEditor();
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    await click(panelTab("Library"));
    await click(panelTab("Tags"));
    expect(tags.modelRequests()).toHaveLength(2);
    expect(openNotices()).toEqual([]);
    expect([...relayedLines("Tag editor unavailable"), ...relayedLines("Tag load failed")]).toEqual([]);
    expect(body().textContent).toBe("");
    await waitFor(() =>
      expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/tag-editor/model", { id: VIDEO_ITEM.id }, 1))
    );
  });

  it("shows category, tag, and file names as text", async () => {
    await mountTags({
      setup: (_server, tags) => {
        tags.model = {
          categories: [{ id: "cat-x", name: "<em>Places</em>", sortOrder: 0 }],
          tags: [{ id: "t-x", name: "<i>Beach</i>", categoryId: "cat-x" }],
          items: []
        };
        tags.scan = {
          rows: [
            {
              tagId: "t-x",
              totalMatchedCount: 1,
              wouldChangeCount: 1,
              files: [{ itemId: "item-1", fullPath: "C:\\<s>sun</s>.mp4", displayPath: "<b>sun</b>.mp4", needsChange: true }]
            }
          ]
        };
      }
    });
    await openEditor();
    expect(within(body()).getByText("<em>Places</em>")).toBeTruthy();
    expect(within(body()).getByText("<i>Beach</i>")).toBeTruthy();
    expect(optionLabels(footerCategory())).toContain("<em>Places</em>");
    await openAutoTag();
    await scan();
    await expand("<i>Beach</i>");
    expect(fileNames("<i>Beach</i>")).toEqual(["<b>sun</b>.mp4"]);
    expect((rowFiles("<i>Beach</i>")!.querySelector(".autotag-file span") as HTMLElement).title).toBe("C:\\<s>sun</s>.mp4");
    expect(editor().querySelector("b, em, i, u, s")).toBeNull();
    expect(autoTag().querySelector("b, em, i, u, s")).toBeNull();
  });
});

describe("following the playing item", () => {
  const OTHER_ITEM = {
    ...VIDEO_ITEM,
    id: "C:\\media\\other clip.mp4",
    itemId: "item-other",
    fileName: "other clip.mp4",
    mediaUrl: "/api/media/item-other?token=t"
  };

  /** Plays `item` as the next random pick, with Next beside the open panel. */
  async function playNext(server: FakeServer, item: typeof VIDEO_ITEM): Promise<void> {
    server.on("POST", "/api/random", () => randomAnswer(item));
    await click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain(item.mediaUrl.split("?")[0]));
    await settle();
  }

  function targetLine(): HTMLElement {
    return byId("tag-editor-target");
  }

  function withOtherItem(_server: FakeServer, tags: FakeTags): void {
    tags.model.items.push({ itemId: "item-other", tagIds: ["t-calm"] });
  }

  it("shows the new item's tags when the playing item changes", async () => {
    const { server, tags } = await mountTags({ setup: withOtherItem });
    await openEditor();
    expect(chipState("Beach").has).toBe("all");
    expect(targetLine().hidden).toBe(true);

    await playNext(server, OTHER_ITEM);
    expect(tags.modelRequests().at(-1)).toEqual({ itemIds: ["item-other"] });
    expect(chipState("Beach").has).toBe("none");
    expect(chipState("Calm").has).toBe("all");
    expect(targetLine().hidden).toBe(true);
    expect(targetLine().textContent).toBe("");
  });

  it("follows the playing item while the panel is closed, and shows its tags when the tab shows again", async () => {
    const { server, tags } = await mountTags({ setup: withOtherItem });
    await openEditor();
    await click(closeButton());
    await playNext(server, OTHER_ITEM);
    expect(tags.modelRequests()).toHaveLength(1);
    await openEditor();
    expect(tags.modelRequests().at(-1)).toEqual({ itemIds: ["item-other"] });
    expect(chipState("Calm").has).toBe("all");
  });

  it("stays on its item with an Editing tags for line while it has adds or removes, and follows once they are saved", async () => {
    const { server, tags } = await mountTags({ setup: withOtherItem });
    await openEditor();
    await click(chipButton("Calm", "Add"));

    await playNext(server, OTHER_ITEM);
    expect(tags.modelRequests()).toHaveLength(1);
    expect(targetLine().hidden).toBe(false);
    expect(targetLine().textContent).toBe("Editing tags for holiday clip");
    expect(targetLine().querySelector("b")?.textContent).toBe("holiday clip");
    expect(targetLine().title).toBe("holiday clip");
    expect(chipState("Beach").has).toBe("all");
    expect(chipState("Calm").pending).toBe("add");

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: ["t-calm"], removeTagIds: [] } }
    ]);
    await waitFor(() => expect(targetLine().hidden).toBe(true));
    expect(tags.modelRequests().at(-1)).toEqual({ itemIds: ["item-other"] });
    expect(chipState("Beach").has).toBe("none");
    expect(chipState("Calm")).toEqual({ has: "all", pending: null });
  });

  it("follows the playing item once Discard changes drops its adds or removes", async () => {
    const { server, tags } = await mountTags({ setup: withOtherItem });
    await openEditor();
    await click(chipButton("Bob", "Remove"));
    await playNext(server, OTHER_ITEM);
    expect(targetLine().hidden).toBe(false);

    await press(discardButton());
    expect(appDialogs()).toEqual([]);
    expect(targetLine().hidden).toBe(true);
    expect(tags.modelRequests().at(-1)).toEqual({ itemIds: ["item-other"] });
    expect(chipState("Bob")).toEqual({ has: "none", pending: null });
    expect(tags.saves()).toEqual([]);
  });

  it("isn't held by a category rename or reorder, which it keeps", async () => {
    const { server, tags } = await mountTags({ setup: withOtherItem });
    await openEditor();
    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Scenery");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    await dragCategory("People", -1);

    await playNext(server, OTHER_ITEM);
    expect(targetLine().hidden).toBe(true);
    expect(tags.modelRequests().at(-1)).toEqual({ itemIds: ["item-other"] });
    expect(categoryTitles()).toEqual(["Scenery", "People", "Mood", "Uncategorized"]);
    expect(chipState("Calm").has).toBe("all");
    expect(savePending()).toBe(true);
  });
});

describe("Edit Tags", () => {
  it("lists categories by sort order and name with Uncategorized last, and each category's tags by name", async () => {
    await mountTags({
      setup: (_server, tags) => {
        tags.model = {
          categories: [
            { id: "cat-z", name: "Zoo", sortOrder: 1 },
            { id: "cat-a", name: "Animals", sortOrder: 1 },
            { id: "cat-first", name: "First", sortOrder: 0 }
          ],
          tags: [
            { id: "t-lion", name: "lion", categoryId: "cat-a" },
            { id: "t-bear", name: "Bear", categoryId: "cat-a" },
            { id: "t-cub", name: "_Cub", categoryId: "cat-a" },
            { id: "t-stray", name: "Stray", categoryId: "cat-gone" }
          ],
          items: []
        };
      }
    });
    await openEditor();

    expect(categoryTitles()).toEqual(["First", "Animals", "Zoo", "Uncategorized"]);
    expect(chipNames("Animals")).toEqual(["_Cub", "Bear", "lion"]);
    expect(chipNames("Uncategorized")).toEqual(["Stray"]);
    expect(optionLabels(footerCategory())).toEqual(["First", "Animals", "Zoo", "Uncategorized"]);
  });

  it("leaves out Uncategorized while no tag is uncategorized, but still offers it for new tags", async () => {
    await mountTags({
      setup: (_server, tags) => {
        tags.model = { ...tags.model, tags: tags.model.tags.filter((tag) => tag.categoryId) };
      }
    });
    await openEditor();
    expect(categoryTitles()).toEqual(["Places", "Mood", "People"]);
    expect(optionLabels(footerCategory())).toEqual(["Places", "Mood", "People", "Uncategorized"]);
  });

  it("shows which tags the playing item has, and when nothing plays a check in place of Add and Remove, where a plain click starts a selection", async () => {
    await mountTags({ play: false });
    await openEditor();
    expect(chipState("Beach")).toEqual({ has: "none", pending: null });
    expect([chipButtons("Beach"), chipButtons("Alice")]).toEqual([[], []]);
    expect([selectedTags(), showsCheck("Beach"), showsCheck("Alice")]).toEqual([[], true, true]);
    await clickTag("Beach");
    expect(selectedTags()).toEqual(["Beach"]);
    await clickTag("Beach");
    expect(selectedTags()).toEqual([]);
    await click(closeButton());

    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await openEditor();
    expect(chipState("Beach").has).toBe("all");
    expect(chipState("Bob").has).toBe("all");
    expect(chipState("Alice").has).toBe("none");
    expect(chipButtons("Beach")).toEqual(["Remove from item"]);
    expect(chipButtons("Alice")).toEqual(["Add to item"]);
    await clickTag("Beach");
    expect([selectedTags(), showsCheck("Beach"), showsCheck("Alice")]).toEqual([[], false, false]);
  });

  it("shows only the button that would change something, Add to item on a tag the item lacks and Remove from item on one it has", async () => {
    await mountTags();
    await openEditor();
    const remove = chipButton("Beach", "Remove");
    expect([chipButtons("Beach"), remove.disabled, remove.getAttribute("aria-label")]).toEqual([["Remove from item"], false, "Remove from item Beach"]);
    const add = chipButton("Alice", "Add");
    expect([chipButtons("Alice"), add.disabled, add.getAttribute("aria-label")]).toEqual([["Add to item"], false, "Add to item Alice"]);
  });

  it("keeps a held change's button, which a press undoes, and shows only it", async () => {
    await mountTags();
    await openEditor();
    await click(chipButton("Alice", "Add"));
    expect([chipButtons("Alice"), chipState("Alice").pending]).toEqual([["Add to item"], "add"]);
    await click(chipButton("Beach", "Remove"));
    expect([chipButtons("Beach"), chipState("Beach").pending]).toEqual([["Remove from item"], "remove"]);
    await click(chipButton("Beach", "Remove"));
    expect([chipButtons("Beach"), chipState("Beach").pending, savePending()]).toEqual([["Remove from item"], null, true]);
  });

  it("add and remove toggle, and Save applies them to the playing item", async () => {
    const { tags } = await mountTags();
    await openEditor();

    await click(chipButton("Calm", "Add"));
    expect(chipState("Calm")).toEqual({ has: "none", pending: "add" });
    expect(savePending()).toBe(true);
    await click(chipButton("Calm", "Add"));
    expect(chipState("Calm").pending).toBe(null);
    await click(chipButton("Bob", "Remove"));
    expect(chipState("Bob").pending).toBe("remove");
    await click(chipButton("Bob", "Remove"));
    expect(chipState("Bob").pending).toBe(null);
    expect(savePending()).toBe(false);

    await click(chipButton("Calm", "Add"));
    await click(chipButton("Bob", "Remove"));
    await save();
    // It stays open, showing the changes as saved.
    expect(isOpen()).toBe(true);
    expect(chipState("Calm")).toEqual({ has: "all", pending: null });
    expect(chipState("Bob")).toEqual({ has: "none", pending: null });
    expect(savePending()).toBe(false);
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: ["t-calm"], removeTagIds: ["t-bob"] } }
    ]);
    await expectSaved();
  });

  it("start collapsed, and the header's name or padding expands and collapses one, while its drag handle and Edit keep their own actions", async () => {
    await mountTags();
    await openEditor();
    for (const title of categoryTitles()) {
      expect(categoryGrid(title).hidden, title).toBe(true);
      expect(categoryToggle(title).title, title).toBe("Expand category");
    }

    await click(categoryToggle("Places"));
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryToggle("Places").title).toBe("Collapse category");
    expect(savePending()).toBe(false);
    await click(category("Places").querySelector(".tag-category-header")!);
    expect(categoryGrid("Places").hidden).toBe(true);

    await click(handle("Mood"));
    await click(handle("Mood").querySelector(".material-symbol-icon")!);
    await click(handle("Uncategorized"));
    expect(categoryGrid("Mood").hidden).toBe(true);
    expect(categoryGrid("Uncategorized").hidden).toBe(true);
    await editCategory("Mood");
    expect(findNameDialog("Edit Category")).not.toBeNull();
    await click(dialogButton(nameDialog("Edit Category"), "Cancel"));
    expect(categoryGrid("Mood").hidden).toBe(true);
  });

  it("remember on this device which are expanded, apart from the Filter tab's, after a page refresh too", async () => {
    const { page } = await mountTags();
    await openEditor();
    await click(categoryToggle("Places"));
    await click(categoryToggle("Uncategorized"));
    expect(JSON.parse(localStorage.getItem("rr_device.tags.expandedCategories") ?? "")).toEqual(["cat-places", "uncategorized"]);
    expect(localStorage.getItem("rr_device.filter.expandedTagCategories")).toBeNull();

    await click(closeButton());
    await openEditor();
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryGrid("Mood").hidden).toBe(true);

    page.unmount();
    await mountTags();
    await openEditor();
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryGrid("Uncategorized").hidden).toBe(false);
    expect(categoryGrid("People").hidden).toBe(true);
    // A new category starts collapsed too.
    await newCategory();
    await typeInto(nameField("New Category"), "Food");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    expect(categoryGrid("Food").hidden).toBe(true);
  });

  it("expand when a tag is added to one or moved into one, and Uncategorized when a deleted category's tags move into it", async () => {
    await mountTags();
    await openEditor();
    await addTag("Sunset", "cat-mood");
    expect(categoryGrid("Mood").hidden).toBe(false);

    await editTag("Bob");
    await choose(modalCategory(), "cat-places");
    await click(modalButton("Save"));
    expect(categoryGrid("Places").hidden).toBe(false);
    expect(categoryGrid("People").hidden).toBe(true);

    // A rename that keeps the tag where it is expands nothing.
    await editTag("Alice");
    await typeInto(modalName(), "Alicia");
    await click(modalButton("Save"));
    expect(categoryGrid("People").hidden).toBe(true);

    await editCategory("People");
    await press(dialogButton(nameDialog("Edit Category"), "Delete"));
    await answer("Delete");
    expect(chipNames("Uncategorized")).toEqual(["Alicia", "Loose"]);
    expect(categoryGrid("Uncategorized").hidden).toBe(false);
  });

  it("show, expanded and collapsed, how many of their tags the item has, and the dot while they hold unsaved changes", async () => {
    await mountTags();
    await openEditor();
    const count = (title: string) => category(title).querySelector<HTMLElement>(".category-count")!;
    const dot = (title: string) => category(title).querySelector<HTMLElement>(".category-dot")!;
    // The playing item has Beach and Bob.
    expect([count("Places").hidden, count("Places").textContent, count("Places").title]).toEqual([false, "1", "1 tag on this item"]);
    expect([count("People").hidden, count("People").textContent]).toEqual([false, "1"]);
    expect(count("Mood").hidden).toBe(true);
    expect(dot("Mood").hidden).toBe(true);
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 1 tag on this item");
    await click(categoryToggle("Places"));
    expect(categoryGrid("Places").hidden).toBe(false);
    expect([count("Places").hidden, count("Places").textContent]).toEqual([false, "1"]);
    expect(categoryToggle("Places").getAttribute("aria-label")).toBe("Places, 1 tag on this item");
    await click(categoryToggle("Places"));

    // A held add marks its category with the dot, which shows expanded and collapsed, and a count of 0 stays hidden.
    await click(chipButton("Calm", "Add"));
    expect(dot("Mood").hidden).toBe(false);
    expect(dot("Mood").title).toBe("Unsaved changes");
    expect(count("Mood").hidden).toBe(true);
    expect(categoryToggle("Mood").getAttribute("aria-label")).toBe("Mood, unsaved changes");
    await click(categoryToggle("Mood"));
    expect(categoryGrid("Mood").hidden).toBe(false);
    expect(dot("Mood").hidden).toBe(false);
    expect(count("Mood").hidden).toBe(true);
    expect(categoryToggle("Mood").getAttribute("aria-label")).toBe("Mood, unsaved changes");
    await click(categoryToggle("Mood"));

    // A renamed category, and the categories a tag moves between, hold unsaved changes too; a new order alone doesn't.
    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Scenery");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    expect(dot("Scenery").hidden).toBe(false);
    await dragCategory("People", -1);
    expect(categoryTitles()).toEqual(["Scenery", "People", "Mood", "Uncategorized"]);
    expect(dot("People").hidden).toBe(true);
    expect(savePending()).toBe(true);

    await save();
    await expectSaved();
    for (const title of categoryTitles()) {
      expect(dot(title).hidden, title).toBe(true);
    }
    expect(count("Mood").textContent).toBe("1");
  });

  it("each chip has only Add to item, and a category's header its drag handle and expander, Uncategorized's dimmed", async () => {
    await mountTags();
    await openEditor();
    const titles = (element: HTMLElement) => Array.from(element.querySelectorAll("button")).map((button) => button.title);
    expect(titles(chip("Alice"))).toEqual(["Add to item"]);
    expect(titles(header("Places"))).toEqual(["Drag to reorder", "Expand category"]);
    const places = handle("Places");
    expect(places.getAttribute("aria-label")).toBe("Reorder Places");
    expect(places.disabled).toBe(false);
    expect(titles(header("Uncategorized"))).toEqual(["Uncategorized stays last", "Expand category"]);
    expect(handle("Uncategorized").disabled).toBe(true);
    expect(handle("Uncategorized").getAttribute("aria-label")).toBe("Uncategorized stays last");
  });

  it("says there is nothing to save when categories moved back, and stays open", async () => {
    const { server, tags } = await mountTags();
    await openEditor();
    await dragCategory("Mood", 1);
    await dragCategory("Mood", -1);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(savePending()).toBe(true);

    await save();
    await expectNotice(server, "No tag changes to save.");
    expect(isOpen()).toBe(true);
    expect(tags.saves()).toEqual([]);
  });

  describe("dragging a category", () => {
    async function mountLaidOut(): Promise<TagPage> {
      // Every category expanded, so their tags show until one is dragged.
      localStorage.setItem("rr_device.tags.expandedCategories", JSON.stringify(["cat-places", "cat-mood", "cat-people", "uncategorized"]));
      const page = await mountTags();
      await openEditor();
      useStylesheet();
      // Categories 100 px tall, or 40 px while one is dragged and hides its tags, 12 px apart.
      stubRowLayout("#tag-editor-body .tag-category", (row) => (row.classList.contains("is-dragging") ? 40 : 100), 12);
      return page;
    }

    const transforms = () => Array.from(body().querySelectorAll<HTMLElement>(".tag-category")).map((section) => section.style.transform);

    it("hides its tags, follows the pointer past each category its middle crosses, and saves the new order", async () => {
      const { tags } = await mountLaidOut();

      pointerDown(handle("Places"), 20);
      await pointerMove(30);
      expect(category("Places").classList.contains("is-dragging")).toBe(true);
      expect(getComputedStyle(categoryGrid("Places")).display).toBe("none");
      expect(getComputedStyle(categoryGrid("Mood")).display).not.toBe("none");
      // Its middle, at 100, is short of Mood's, at 102: it follows the pointer and nothing makes way.
      await pointerMove(100);
      expect(transforms()).toEqual(["translateY(80px)", "", "", ""]);
      // Past Mood's middle, Mood slides up into its place, by its 40 px and the 12 px gap.
      await pointerMove(110);
      expect(transforms()).toEqual(["translateY(90px)", "translateY(-52px)", "", ""]);
      expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
      expect(savePending()).toBe(false);

      await pointerUp();
      expect(categoryTitles()).toEqual(["Mood", "Places", "People", "Uncategorized"]);
      expect(transforms()).toEqual(["", "", "", ""]);
      expect(category("Places").classList.contains("is-dragging")).toBe(false);
      expect(getComputedStyle(categoryGrid("Places")).display).not.toBe("none");
      expect(optionLabels(footerCategory())).toEqual(["Mood", "Places", "People", "Uncategorized"]);
      expect(savePending()).toBe(true);

      await save();
      expect(tags.saves()).toEqual([
        { path: "/api/tag-editor/upsert-category", body: { id: "cat-mood", name: "Mood", sortOrder: 0 } },
        { path: "/api/tag-editor/upsert-category", body: { id: "cat-places", name: "Places", sortOrder: 1 } }
      ]);
    });

    it("leaves the order as it was for a cancelled pointer, as a system gesture cancels one", async () => {
      await mountLaidOut();
      pointerDown(handle("Places"), 20);
      await pointerMove(30);
      await pointerMove(110);
      fireEvent.pointerCancel(document, { pointerId: 1 });
      await settle();
      expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
      expect([transforms(), savePending()]).toEqual([["", "", "", ""], false]);
    });

    it("stays above Uncategorized, and inside the list, however far down it is dragged", async () => {
      await mountLaidOut();
      pointerDown(handle("Places"), 20);
      await pointerMove(30);
      await pointerMove(2000);
      // It stops with its bottom at People's, at 264, so the list grows no longer under it.
      expect(transforms()).toEqual(["translateY(224px)", "translateY(-52px)", "translateY(-52px)", ""]);
      await pointerUp();
      expect(categoryTitles()).toEqual(["Mood", "People", "Places", "Uncategorized"]);
    });

    it("keeps the list where it was scrolled after a drop", async () => {
      await mountLaidOut();
      // A list reaching well past the categories, so the pointer stays away from its edges and it scrolls only when told to.
      stubScroller(body(), -200, 600, 1200);
      body().scrollTop = 30;

      pointerDown(handle("Places"), 20);
      await pointerMove(30);
      // Its middle, at 160 in the list, is past Mood's at 132.
      await pointerMove(130);
      expect(transforms()).toEqual(["translateY(110px)", "translateY(-52px)", "", ""]);
      // As the transforms go, the tags show again, and the categories move, the browser may scroll the list, before the
      // page renders.
      await pointerUp(() => {
        body().scrollTop = 0;
      });
      expect(categoryTitles()).toEqual(["Mood", "Places", "People", "Uncategorized"]);
      expect(body().scrollTop).toBe(30);
    });

    it("leaves the order for a tap on a handle, and for a drop where it started", async () => {
      await mountLaidOut();
      pointerDown(handle("Mood"), 130);
      await pointerMove(134);
      expect(category("Mood").classList.contains("is-dragging")).toBe(false);
      await pointerUp();

      pointerDown(handle("Mood"), 130);
      await pointerMove(160);
      expect(category("Mood").classList.contains("is-dragging")).toBe(true);
      await pointerMove(131);
      await pointerUp();
      expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
      expect(transforms()).toEqual(["", "", "", ""]);
      expect(savePending()).toBe(false);
    });

    it("leaves a category expanded after a drop, or a press on its drag handle, let go elsewhere on its header, which the browser then clicks", async () => {
      await mountLaidOut();

      // The pointer drifted onto the name as it dragged, so the browser clicks the header, which holds both.
      pointerDown(handle("Places"), 20);
      await pointerMove(30);
      await pointerMove(110);
      await pointerUp();
      await click(header("Places"));
      expect(categoryTitles()).toEqual(["Mood", "Places", "People", "Uncategorized"]);
      expect(categoryGrid("Places").hidden).toBe(false);

      fireEvent.pointerDown(handle("Mood"));
      await click(header("Mood"));
      expect(categoryGrid("Mood").hidden).toBe(false);

      // A press on the header's own padding still toggles it.
      fireEvent.pointerDown(header("Mood"));
      await click(header("Mood"));
      expect(categoryGrid("Mood").hidden).toBe(true);
    });

    it("starts only on the handle, so a drag anywhere else on a category scrolls", async () => {
      await mountLaidOut();
      expect(getComputedStyle(handle("Places")).touchAction).toBe("none");
      for (const part of [category("Places"), category("Places").querySelector(".tag-category-header")!, chip("Beach")]) {
        expect(getComputedStyle(part).touchAction).not.toBe("none");
      }

      for (const start of [category("Places").querySelector(".tag-category-name")!, chip("Beach")]) {
        pointerDown(start, 20);
        await pointerMove(200);
        expect(category("Places").classList.contains("is-dragging")).toBe(false);
        await pointerUp();
      }
      expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
      expect(transforms()).toEqual(["", "", "", ""]);
      expect(savePending()).toBe(false);
    });
  });

  it("Edit Category opens on the name, flags a name another category has, and renames", async () => {
    const { tags } = await mountTags();
    await openEditor();
    // The page's first tap starts the gain stage, which relays a line of its own.
    await tapPage();
    const logsBefore = mountedServer!.logLines().length;

    await editCategory("Places");
    const field = nameField("Edit Category");
    const dialogSave = dialogButton(nameDialog("Edit Category"), "Save");
    expect(field.value).toBe("Places");
    expect(document.activeElement).toBe(field);
    expect(dialogSave.disabled).toBe(false);

    await typeInto(field, " MOOD ");
    expect(fieldProblem(field)).toBe("Use a name no other category has.");
    expect(disabledWithoutIcon(dialogSave)).toBe(true);
    await pressEnter(field);
    expect(appDialogs()).toEqual([nameDialog("Edit Category")]);
    // A field problem shows in its field, and isn't relayed.
    expect(mountedServer!.logLines().slice(logsBefore)).toEqual([]);

    await typeInto(field, "  ");
    expect(fieldProblem(field)).toBeNull();
    expect(disabledWithoutIcon(dialogSave)).toBe(true);

    await typeInto(field, "  Scenery ");
    expect(fieldProblem(field)).toBeNull();
    expect(dialogSave.disabled).toBe(false);
    await pressEnter(field);
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Scenery", "Mood", "People", "Uncategorized"]);
    expect(optionLabels(footerCategory())[0]).toBe("Scenery");

    await editCategory("Mood");
    await typeInto(nameField("Edit Category"), "Feelings");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Scenery", "Feelings", "People", "Uncategorized"]);
    expect(mountedServer!.logLines().slice(logsBefore)).toEqual([]);

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-places", name: "Scenery", sortOrder: 0 } },
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-mood", name: "Feelings", sortOrder: 1 } }
    ]);
  });

  it("Edit Category's Cancel, or Save with the name unchanged, changes nothing", async () => {
    await mountTags();
    await openEditor();
    await editCategory("People");
    await typeInto(nameField("Edit Category"), "Folks");
    await press(dialogButton(nameDialog("Edit Category"), "Cancel"));
    expect(appDialogs()).toEqual([]);

    await editCategory("People");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(savePending()).toBe(false);
  });

  it("Delete in Edit Category asks first, and its tags become Uncategorized", async () => {
    const { tags } = await mountTags();
    await openEditor();

    await editCategory("People");
    const remove = dialogButton(nameDialog("Edit Category"), "Delete");
    await press(remove);
    expect(confirmMessage()).toBe('Delete category "People"? Tags will become Uncategorized.');
    expect(appDialogs()).toEqual([nameDialog("Edit Category"), confirmation()]);
    await answer("Cancel");
    expect(appDialogs()).toEqual([nameDialog("Edit Category")]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);

    await press(remove);
    await answer("Delete");
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "Uncategorized"]);
    expect(chipNames("Uncategorized")).toEqual(["Alice", "Bob", "Loose"]);
    expect(optionLabels(footerCategory())).toEqual(["Places", "Mood", "Uncategorized"]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/delete-category", body: { categoryId: "cat-people", newCategoryId: null } }
    ]);
  });

  it("Delete in Edit Category names a tag that will merge into Uncategorized's of its name, a new one included, whose held add follows it, and Save sends them in the order made", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await addTag("loose", "cat-people");
    expect(chipNames("People")).toEqual(["Alice", "Bob", "loose"]);
    await click(chipButton("loose", "Add"));

    await editCategory("People");
    await press(dialogButton(nameDialog("Edit Category"), "Delete"));
    expect(confirmMessage()).toContain('"loose"');
    expect(confirmMessage()).not.toContain('"Bob"');
    await answer("Delete");
    expect(chipNames("Uncategorized")).toEqual(["Alice", "Bob", "Loose"]);
    expect(chipState("Loose").pending).toBe("add");

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "loose", categoryId: "cat-people" } },
      { path: "/api/tag-editor/delete-category", body: { categoryId: "cat-people", newCategoryId: null } },
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: ["t-loose"], removeTagIds: [] } }
    ]);
  });

  it("deleting a new category that holds a new tag moves the tag to Uncategorized, merging it there, and Save creates the category to delete it", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await newCategory();
    await typeInto(nameField("New Category"), "Snacks");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    const snacks = Array.from(footerCategory().options).find((option) => option.textContent === "Snacks")!.value;
    await addTag("LOOSE", snacks);

    await openCategoryMenu("Snacks");
    await pick("Delete…");
    expect(confirmMessage()).toContain('"LOOSE"');
    await answer("Delete");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(chipNames("Uncategorized")).toEqual(["Loose"]);

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: snacks, name: "Snacks", sortOrder: 3 } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "LOOSE", categoryId: snacks } },
      { path: "/api/tag-editor/delete-category", body: { categoryId: snacks, newCategoryId: null } }
    ]);
  });

  it("deleting a new category a held change still names keeps it for Save, which creates it and then deletes it, though its tag moved out", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await newCategory();
    await typeInto(nameField("New Category"), "Snacks");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    const snacks = Array.from(footerCategory().options).find((option) => option.textContent === "Snacks")!.value;
    await addTag("loose", snacks);
    await editTag("loose");
    await choose(modalCategory(), "uncategorized");
    await click(modalButton("Save"));
    // Moved into Uncategorized, the new tag merges into Loose there.
    expect(chipNames("Uncategorized")).toEqual(["Loose"]);

    await openCategoryMenu("Snacks");
    await pick("Delete…");
    await answer("Delete");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: snacks, name: "Snacks", sortOrder: 3 } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "loose", categoryId: snacks } },
      { path: "/api/tag-editor/update-tag", body: { id: expect.any(String), name: null, categoryId: "uncategorized" } },
      { path: "/api/tag-editor/delete-category", body: { categoryId: snacks, newCategoryId: null } }
    ]);
  });

  it("deleting the new tag that kept a deleted new category held drops the category too, leaving nothing to save", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await newCategory();
    await typeInto(nameField("New Category"), "Snacks");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    const snacks = Array.from(footerCategory().options).find((option) => option.textContent === "Snacks")!.value;
    await addTag("Chips", snacks);
    await openCategoryMenu("Snacks");
    await pick("Delete…");
    await answer("Delete");
    expect(chipNames("Uncategorized")).toEqual(["Chips", "Loose"]);
    expect(savePending()).toBe(true);

    await openTagMenu("Chips");
    await pick("Delete…");
    await answer("Delete");
    expect(savePending()).toBe(false);
    expect(tags.saves()).toEqual([]);
  });

  it("New Category disables Save while the name is empty or another category's, and adds before Uncategorized", async () => {
    const { tags } = await mountTags();
    await openEditor();

    await newCategory();
    const field = nameField("New Category");
    const dialogSave = dialogButton(nameDialog("New Category"), "Save");
    expect(within(nameDialog("New Category")).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
    expect(fieldProblem(field)).toBeNull();
    expect(disabledWithoutIcon(dialogSave)).toBe(true);

    await typeInto(field, "people");
    expect(fieldProblem(field)).toBe("Use a name no other category has.");
    expect(disabledWithoutIcon(dialogSave)).toBe(true);
    await pressEnter(field);
    expect(findNameDialog("New Category")).not.toBeNull();

    await press(dialogButton(nameDialog("New Category"), "Cancel"));
    expect(appDialogs()).toEqual([]);
    expect(savePending()).toBe(false);

    await newCategory();
    expect(nameField("New Category").value).toBe("");
    await typeInto(nameField("New Category"), " Food ");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Food", "Uncategorized"]);
    expect(chipNames("Food")).toEqual([]);
    expect(optionLabels(footerCategory())).toEqual(["Places", "Mood", "People", "Food", "Uncategorized"]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: expect.any(String), name: "Food", sortOrder: 3 } }
    ]);
    expect(tags.saves()[0]!.body.id).not.toBe("");
  });

  it("Enter in New tag name adds the tag while Add tag is enabled, and does nothing while the name is empty or another tag's in the category", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await choose(footerCategory(), "cat-people");

    await pressEnter(newTagField());
    await typeInto(newTagField(), "bob");
    expect(addTagButton().disabled).toBe(true);
    await pressEnter(newTagField());
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    expect(newTagField().value).toBe("bob");
    expect(savePending()).toBe(false);

    await typeInto(newTagField(), "Sunset");
    newTagField().focus();
    await pressEnter(newTagField());
    expect(chipNames("People")).toEqual(["Alice", "Bob", "Sunset"]);
    expect(newTagField().value).toBe("");
    expect(chipState("Sunset")).toEqual({ has: "none", pending: null });
    expect(tags.saves()).toEqual([]);
  });

  it("adds a tag to the chosen category, not to the playing item, and clears the name", async () => {
    const { tags } = await mountTags();
    await openEditor();
    expect(footerCategory().value).toBe("cat-places");
    expect(disabledWithoutIcon(addTagButton())).toBe(true);

    await addTag("  Sunset ", "cat-mood");
    expect(chipNames("Mood")).toEqual(["Calm", "Sunset"]);
    expect(chipState("Sunset")).toEqual({ has: "none", pending: null });
    expect(newTagField().value).toBe("");
    expect(footerCategory().value).toBe("cat-mood");

    await save();
    expect(tags.saves()).toEqual([{ path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Sunset", categoryId: "cat-mood" } }]);
  });

  it("Add tag opens the new chip's category, and a press on the chip's add puts it on the item", async () => {
    await mountTags();
    await openEditor();
    expect(categoryGrid("Mood").hidden).toBe(true);
    await choose(footerCategory(), "cat-mood");
    await typeInto(newTagField(), "Sunset");
    await press(addTagButton());
    expect(categoryGrid("Mood").hidden).toBe(false);

    await press(chipButton("Sunset", "Add"));
    expect(chipState("Sunset")).toEqual({ has: "none", pending: "add" });
  });

  it("adds a tag only to the catalog when nothing plays", async () => {
    const { tags } = await mountTags({ play: false });
    await openEditor();
    await addTag("Sunset", "uncategorized");
    expect(chipNames("Uncategorized")).toEqual(["Loose", "Sunset"]);
    expect(chipState("Sunset").pending).toBe(null);

    await save();
    expect(tags.saves()).toEqual([{ path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Sunset", categoryId: "uncategorized" } }]);
  });

  it("keeps a typed tag name and the chosen category when it closes and opens again", async () => {
    await mountTags();
    await openEditor();
    await choose(footerCategory(), "cat-people");
    await typeInto(newTagField(), "Sun");
    await click(closeButton());
    expect(appDialogs()).toEqual([]);

    await openEditor();
    expect(newTagField().value).toBe("Sun");
    expect(footerCategory().value).toBe("cat-people");
  });

  it("the new tag name flags the name of another tag in the category chosen, and Add tag is disabled while the name is empty or taken", async () => {
    await mountTags();
    await openEditor();
    await choose(footerCategory(), "cat-mood");
    const field = newTagField();
    expect(fieldProblem(field)).toBeNull();
    expect(disabledWithoutIcon(addTagButton())).toBe(true);
    expect(addTagButton().title).toBe("Add tag");
    expect(addTagButton().getAttribute("aria-label")).toBe("Add tag");

    await typeInto(field, "  ");
    expect(fieldProblem(field)).toBeNull();
    expect(disabledWithoutIcon(addTagButton())).toBe(true);

    await typeInto(field, " CALM ");
    expect(fieldProblem(field)).toBe(tagNameTakenMessage("Mood", false));
    expect(disabledWithoutIcon(addTagButton())).toBe(true);
    await click(addTagButton());
    expect(field.value).toBe(" CALM ");
    expect(savePending()).toBe(false);

    await typeInto(field, "Sunset");
    expect(fieldProblem(field)).toBeNull();
    expect(addTagButton().disabled).toBe(false);
  });

  it("the new tag name takes a name only another category has, checking it again when the category changes", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await choose(footerCategory(), "cat-mood");
    await typeInto(newTagField(), "bob");
    expect(fieldProblem(newTagField())).toBeNull();

    await choose(footerCategory(), "cat-people");
    expect(fieldProblem(newTagField())).toBe(tagNameTakenMessage("People", false));
    expect(addTagButton().disabled).toBe(true);

    await choose(footerCategory(), "cat-mood");
    expect(fieldProblem(newTagField())).toBeNull();
    await click(addTagButton());
    expect(chipNames("Mood")).toEqual(["bob", "Calm"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    await save();
    expect(tags.saves()).toEqual([{ path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "bob", categoryId: "cat-mood" } }]);
  });

  it("the new tag name's red icon fades out once the name is free, rendered until it has faded", async () => {
    await mountTags();
    await openEditor();
    const field = newTagField();
    const icon = () => field.closest(".vfield")!.querySelector(".vfield-icon");
    await typeInto(field, "Alps");
    expect(icon()?.classList.contains("is-fading-out")).toBe(false);

    await typeInto(field, "Sunset");
    expect(fieldProblem(field)).toBeNull();
    expect(icon()?.classList.contains("is-fading-out")).toBe(true);
    await waitFor(() => expect(icon()).toBeNull());
  });

  it("the Edit Tag dialog opens on the tag's name and category, and Cancel or a click outside closes it", async () => {
    await mountTags();
    await openEditor();
    expect(modalOpen()).toBe(false);

    await editTag("Beach");
    expect(modalOpen()).toBe(true);
    expect(editor().contains(modal())).toBe(false);
    expect(modalName().value).toBe("Beach");
    expect(document.activeElement).toBe(modalName());
    expect(modalCategory().value).toBe("cat-places");
    expect(optionLabels(modalCategory())).toEqual(["Places", "Mood", "People", "Uncategorized"]);

    await typeInto(modalName(), "Shore");
    await press(modalButton("Cancel"));
    expect(modalOpen()).toBe(false);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);

    await editTag("Loose");
    expect(modalCategory().value).toBe("uncategorized");
    await click(modal().querySelector(".dialog-body") as HTMLElement);
    expect(modalOpen()).toBe(true);
    await click(modal());
    expect(modalOpen()).toBe(false);
    expect(savePending()).toBe(false);
  });

  it("the Edit Tag dialog renames a tag and moves it to another category", async () => {
    const { tags } = await mountTags();
    await openEditor();

    await editTag("Beach");
    await click(modalButton("Save"));
    expect(modalOpen()).toBe(false);
    expect(savePending()).toBe(false);

    await editTag("Beach");
    // The page's first tap starts the gain stage, which relays a line of its own.
    await tapPage();
    const logsBefore = mountedServer!.logLines().length;
    await typeInto(modalName(), "   ");
    expect(fieldProblem(modalName())).toBeNull();
    expect(disabledWithoutIcon(modalButton("Save"))).toBe(true);
    await pressEnter(modalName());
    expect(mountedServer!.logLines().slice(logsBefore)).toEqual([]);
    expect(modalOpen()).toBe(true);

    await typeInto(modalName(), " Shore ");
    await click(modalButton("Save"));
    expect(modalOpen()).toBe(false);
    expect(chipNames("Places")).toEqual(["alps", "Shore"]);
    expect(chipState("Shore").has).toBe("all");

    await editTag("Calm");
    await choose(modalCategory(), "cat-people");
    await click(modalButton("Save"));
    expect(chipNames("Mood")).toEqual([]);
    expect(chipNames("People")).toEqual(["Alice", "Bob", "Calm"]);

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Shore", categoryId: null } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-calm", name: null, categoryId: "cat-people" } }
    ]);
  });

  it("the Edit Tag dialog takes another tag's name without flagging it, and Save sends the rename", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await editTag("Alice");
    await typeInto(modalName(), "BOB");
    expect(fieldProblem(modalName())).toBeNull();
    expect(modalButton("Save").disabled).toBe(false);
    await pressEnter(modalName());
    expect(modalOpen()).toBe(false);

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-alice", name: "BOB", categoryId: null } }
    ]);
  });

  it("the Edit Tag dialog holds a rename that only changes capitals, and Save sends it", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await editTag("Beach");
    await typeInto(modalName(), "BEACH");
    await click(modalButton("Save"));
    expect(modalOpen()).toBe(false);
    expect(savePending()).toBe(true);
    expect(chipNames("Places")).toEqual(["alps", "BEACH"]);

    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "BEACH", categoryId: null } }
    ]);
  });

  it("the new tag name and Edit Tag take a name a held rename or delete freed, and Save sends the changes in the order they were made", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await editTag("Bob");
    await typeInto(modalName(), "Robert");
    await click(modalButton("Save"));
    await choose(footerCategory(), "cat-people");
    await typeInto(newTagField(), "bob");
    expect([fieldProblem(newTagField()), addTagButton().disabled]).toEqual([null, false]);
    await click(addTagButton());
    expect(chipNames("People")).toEqual(["Alice", "bob", "Robert"]);

    await deleteTag("Calm");
    await editTag("Alice");
    await typeInto(modalName(), "calm");
    expect([fieldProblem(modalName()), modalButton("Save").disabled]).toEqual([null, false]);
    await click(modalButton("Save"));
    expect(chipNames("People")).toEqual(["bob", "calm", "Robert"]);

    await save();
    const created = tags.saves()[1]!.body.id;
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "Robert", categoryId: null } },
      { path: "/api/tag-editor/create-tag", body: { id: created, name: "bob", categoryId: "cat-people" } },
      { path: "/api/tag-editor/delete-tag", body: { id: "t-calm" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-alice", name: "calm", categoryId: null } }
    ]);
    expect(created).toEqual(expect.any(String));
  });

  it("the delete confirmation names a tag's category only while another category has a tag of its name", async () => {
    await mountTags({ setup: (_, tags) => tags.model.tags.push({ id: "t-calm-people", name: "calm", categoryId: "cat-people" }) });
    await openEditor();
    await openTagMenu("Calm");
    await pick("Delete…");
    expect(confirmMessage()).toContain("Mood");
    await answer("Cancel");
    await openTagMenu("calm");
    await pick("Delete…");
    expect(confirmMessage()).toContain("People");
    await answer("Cancel");
    await openTagMenu("Beach");
    await pick("Delete…");
    expect(confirmMessage()).not.toContain("Places");
    await answer("Cancel");

    // A held rename that ends the sharing ends the category's mention.
    await editTag("calm");
    await typeInto(modalName(), "Serene");
    await press(modalButton("Save"));
    await openTagMenu("Calm");
    await pick("Delete…");
    expect(confirmMessage()).not.toContain("Mood");
  });

  it("Delete in Edit Tag asks above it, Cancel goes back to it, and confirming deletes the tag with any change held for it", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await click(chipButton("Bob", "Remove"));

    await editTag("Bob");
    await typeInto(modalName(), "Robert");
    const remove = modalButton("Delete");
    await press(remove);
    expect(appDialogs()).toEqual([modal(), confirmation()]);
    expect(confirmMessage()).toBe('Delete tag "Bob"?');
    expect(document.activeElement).toBe(dialogButton(confirmation(), "Cancel"));

    await answer("Cancel");
    expect(appDialogs()).toEqual([modal()]);
    expect(modalName().value).toBe("Robert");
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);

    await press(remove);
    await answer("Delete");
    expect(appDialogs()).toEqual([]);
    expect(chipNames("People")).toEqual(["Alice"]);
    await save();
    expect(tags.saves()).toEqual([{ path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } }]);
  });

  it("Discard changes is disabled without changes, and puts back the changes at once, with no dialog, loading the tags again", async () => {
    const { tags } = await mountTags();
    await openEditor();
    expect(discardButton().disabled).toBe(true);
    expect(tags.modelRequests()).toHaveLength(1);

    await click(chipButton("Calm", "Add"));
    await click(chipButton("Bob", "Remove"));
    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Scenery");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    expect(discardButton().disabled).toBe(false);
    expect(savePending()).toBe(true);

    tags.model.tags.push({ id: "t-snow", name: "Snow", categoryId: "cat-places" });
    await press(discardButton());
    expect(appDialogs()).toEqual([]);
    expect(tags.modelRequests()).toHaveLength(2);
    expect(categoryTitles()).toContain("Places");
    expect(chipNames("Places")).toEqual(["alps", "Beach", "Snow"]);
    expect(chipState("Calm").pending).toBe(null);
    expect(chipState("Bob").pending).toBe(null);
    expect(savePending()).toBe(false);
    expect(discardButton().disabled).toBe(true);
    expect(tags.saves()).toEqual([]);
  });
});

describe("selecting tags", () => {
  it("starts with Select or a Ctrl, Cmd, or Shift+click, then any click on a tag changes it, and deselecting the last one ends it", async () => {
    await mountTags();
    await openEditor();
    await clickTag("Beach");
    expect(selectedTags()).toEqual([]);
    for (const keys of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      await clickTag("Beach", keys);
      expect(selectedTags()).toEqual(["Beach"]);
      await clickTag("Beach");
      expect(selectedTags()).toEqual([]);
    }

    await openTagMenu("Beach");
    await pick("Select");
    await openTagMenu("Calm");
    await pick("Select");
    await click(chip("Bob").querySelector(".tag-chip-check")!);
    expect(selectedTags()).toEqual(["Beach", "Calm", "Bob"]);
  });

  it("shows checks in place of Add and Remove, keeping what is held for Save, and a press on a button only presses it", async () => {
    await mountTags();
    await openEditor();
    fireEvent.click(chipButton("Alice", "Add"), { ctrlKey: true });
    await settle();
    expect([selectedTags(), chipState("Alice").pending]).toEqual([[], "add"]);

    await selectTags("Beach", "Alice");
    expect(selectedTags()).toEqual(["Beach", "Alice"]);
    await openTagMenu("Alice");
    await pick("Clear selection");
    expect([selectedTags(), chipState("Alice").pending, savePending()]).toEqual([[], "add", true]);
  });

  it("by touch, a tap on a tag's check changes it, and a long press there opens its menu", async () => {
    await mountTags();
    await openEditor();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fingerPress(chip("Beach").querySelector(".tag-chip-label")!, 500);
    fireEvent.click(menuItemIn(shownMenu(), "Select"));
    await vi.advanceTimersByTimeAsync(0);
    await fingerPress(chip("Bob").querySelector(".tag-chip-check")!, 50);
    expect(selectedTags()).toEqual(["Beach", "Bob"]);

    await fingerPress(chip("Bob").querySelector(".tag-chip-check")!, 500);
    expect(menuLabels(shownMenu())).toContain("Clear selection");
    expect(selectedTags()).toEqual(["Beach", "Bob"]);
  });

  it("Shift+click selects from the last tag chosen, leaving out collapsed categories, or one tag when the last one doesn't show", async () => {
    await mountTags();
    await openEditor();
    await click(categoryToggle("Places"));
    await click(categoryToggle("People"));
    await selectTags("Beach");
    await clickTag("Bob", { shiftKey: true });
    // Mood, between them, is collapsed.
    expect(selectedTags()).toEqual(["Beach", "Alice", "Bob"]);

    await openTagMenu("Bob");
    await pick("Clear selection");
    await selectTags("Bob");
    await click(categoryToggle("People"));
    await clickTag("alps", { shiftKey: true });
    expect(selectedTags()).toEqual(["alps", "Bob"]);
  });

  it("Select all tags selects a category's tags and expands it, until all are selected", async () => {
    await mountTags();
    await openEditor();
    await openCategoryMenu("People");
    await pick("Select all tags");
    expect([selectedTags(), categoryGrid("People").hidden]).toEqual([["Alice", "Bob"], false]);
    expect(menuLabels(await openCategoryMenu("People")).has("Select all tags")).toBe(false);

    await clickTag("Alice");
    await openCategoryMenu("People");
    await pick("Select all tags");
    expect([selectedTags(), categoryGrid("People").hidden]).toEqual([["Alice", "Bob"], false]);
    await openCategoryMenu("Uncategorized");
    await pick("Select all tags");
    expect(selectedTags()).toEqual(["Alice", "Bob", "Loose"]);
  });

  it("stays through another tab, the panel closing, and Save", async () => {
    await mountTags();
    await openEditor();
    await click(chipButton("Alice", "Add"));
    await selectTags("Beach", "Bob");
    await click(panelTab("Filter"));
    await click(byId("right-panel-btn"));
    expect(panel().hidden).toBe(true);
    await openEditor();
    await save();
    await expectSaved();
    expect(selectedTags()).toEqual(["Beach", "Bob"]);
  });

  it("another device's merge moves the selection and a held add to the tag merged into, a rename keeps a tag selected, and a delete drops it", async () => {
    const { page, tags } = await mountTags();
    await openEditor();
    await click(chipButton("Calm", "Add"));
    await selectTags("Beach", "Calm", "Bob");

    // Another device renames Beach to Shore, renames Calm to Alice, which merges Calm into Alice, and deletes Bob.
    tags.model.tags = tags.model.tags
      .filter((tag) => tag.id !== "t-calm" && tag.id !== "t-bob")
      .map((tag) => (tag.id === "t-beach" ? { ...tag, name: "Shore" } : tag));
    tags.model.items = [{ itemId: "item-video", tagIds: ["t-beach"] }];
    page.stream().emit("tagCatalogChanged", 2, catalogEvent(tags, [{ fromId: "t-calm", intoId: "t-alice" }]));
    await waitForEventLoad();
    expect([chipNames("Places"), chipNames("Mood"), chipNames("People")]).toEqual([["alps", "Shore"], [], ["Alice"]]);
    expect(selectedTags()).toEqual(["Shore", "Alice"]);

    await openTagMenu("Shore");
    await pick("Clear selection");
    expect(chipState("Alice")).toEqual({ has: "none", pending: "add" });
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: ["t-alice"], removeTagIds: [] } }
    ]);
  });

  it("one selected tag's menu is its usual one with Clear selection, and only its own filter, Edit…'s Save, or confirmed Delete… ends selection", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await selectTags("Beach");
    expect(menuLabels(await openTagMenu("Beach"))).toEqual(new Set(["Clear selection", "Filter by this tag", "Edit…", "Copy name", "Delete…"]));

    // Another tag's edit and delete leave the selection.
    await editTag("Bob");
    await click(modalButton("Save"));
    await deleteTag("Loose");
    expect(selectedTags()).toEqual(["Beach"]);

    await editTag("Beach");
    expect(modalName().value).toBe("Beach");
    await click(modalButton("Cancel"));
    expect(selectedTags()).toEqual(["Beach"]);
    await editTag("Beach");
    await click(modalButton("Save"));
    expect(selectedTags()).toEqual([]);

    await selectTags("Beach");
    await openTagMenu("Beach");
    await pick("Filter by this tag");
    await waitFor(() => expect(isOpen()).toBe(false));
    await openEditor();
    expect(selectedTags()).toEqual([]);

    await selectTags("Calm");
    await openTagMenu("Calm");
    await pick("Delete…");
    expect(confirmMessage()).toBe('Delete tag "Calm"?');
    await answer("Cancel");
    expect(selectedTags()).toEqual(["Calm"]);
    await openTagMenu("Calm");
    await pick("Delete…");
    await answer("Delete");
    expect(selectedTags()).toEqual([]);
    await save();
    expect(tags.saves().map((call) => call.body.id)).toEqual(["t-loose", "t-calm"]);
  });

  it("several selected tags' menu deletes them, asking once, until Save, and Discard changes brings them back", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await selectTags("Beach", "Bob");
    expect(menuLabels(await openTagMenu("Bob"))).toEqual(new Set(["Clear selection", "Filter by these tags", "Edit…", "Delete…"]));
    expect(menuLabels(await openTagMenu("Alice"))).toEqual(new Set(["Select", "Filter by this tag", "Edit…", "Copy name", "Delete…"]));

    const deleteBoth = async () => {
      await openTagMenu("Bob");
      await pick("Delete…");
      expect([confirmMessage(), dialogButton(confirmation(), "Delete").classList.contains("btn-danger")]).toEqual(["Delete 2 tags?", true]);
    };
    await deleteBoth();
    await answer("Cancel");
    expect(selectedTags()).toEqual(["Beach", "Bob"]);
    await deleteBoth();
    await answer("Delete");
    expect([appDialogs(), selectedTags(), chipNames("Places"), chipNames("People"), tags.saves()]).toEqual([[], [], ["alps"], ["Alice"], []]);
    await click(discardButton());
    expect([chipNames("Places"), chipNames("People")]).toEqual([["alps", "Beach"], ["Alice", "Bob"]]);

    // Delete in the dialog asks the same, above it.
    await selectTags("Beach", "Bob");
    const dialog = await editSelected("Beach");
    await press(dialogButton(dialog, "Delete"));
    expect(confirmMessage()).toBe("Delete 2 tags?");
    await answer("Cancel");
    expect(findTagsDialog()).toBe(dialog);
    await press(dialogButton(dialog, "Delete"));
    await answer("Delete");
    expect([appDialogs(), selectedTags()]).toEqual([[], []]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/delete-tag", body: { id: "t-beach" } },
      { path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } }
    ]);
  });

  it("Edit {n} Tags starts on the tags' shared category, and Cancel keeps the selection and changes nothing", async () => {
    await mountTags();
    await openEditor();
    await selectTags("Alice", "Bob");
    const dialog = await editSelected("Bob");
    expect(dialog.querySelector("h3")?.textContent).toBe("Edit 2 Tags");
    expect([within(dialog).queryByRole("textbox"), within(dialog).queryByText("Show in")]).toEqual([null, null]);
    const select = within(dialog).getByLabelText("Category") as HTMLSelectElement;
    expect([select.value, optionLabels(select)]).toEqual(["cat-people", ["Places", "Mood", "People", "Uncategorized"]]);
    await choose(select, "cat-mood");
    await press(dialogButton(dialog, "Cancel"));
    expect([findTagsDialog(), selectedTags(), savePending(), chipNames("People")]).toEqual([null, ["Alice", "Bob"], false, ["Alice", "Bob"]]);
  });

  it("Edit {n} Tags keeps each tag's own category until one is chosen, then moves every tag there, and a later rename keeps its move", async () => {
    const { tags } = await mountTags();
    await openEditor();
    const open = async () => {
      await selectTags("alps", "Beach", "Alice");
      const dialog = await editSelected("Alice");
      return { dialog, select: within(dialog).getByLabelText("Category") as HTMLSelectElement };
    };
    let { dialog, select } = await open();
    expect([select.value, new Set(optionLabels(select))]).toEqual(["", new Set(["Keep current", "Places", "Mood", "People", "Uncategorized"])]);
    await choose(select, "cat-mood");
    await choose(select, "");
    await press(dialogButton(dialog, "Save"));
    expect([findTagsDialog(), selectedTags(), savePending()]).toEqual([null, [], false]);

    ({ dialog, select } = await open());
    await choose(select, "cat-people");
    await press(dialogButton(dialog, "Save"));
    expect([selectedTags(), chipNames("People"), categoryGrid("People").hidden, savePending()]).toEqual([[], ["Alice", "alps", "Beach", "Bob"], false, true]);

    await editTag("Beach");
    await typeInto(modalName(), "Shore");
    await click(modalButton("Save"));
    expect(chipNames("People")).toEqual(["Alice", "alps", "Bob", "Shore"]);
    await save();
    // Alice is in People already.
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-alps", name: null, categoryId: "cat-people" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: null, categoryId: "cat-people" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Shore", categoryId: null } }
    ]);
  });

  it("Edit Tag merges a rename only into the tag of its new name in the tag's category, and not into another category's", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await editTag("Calm");
    await typeInto(modalName(), "bob");
    await click(modalButton("Save"));
    expect(chipNames("Mood")).toEqual(["bob"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);

    await editTag("alps");
    await typeInto(modalName(), "BEACH");
    await click(modalButton("Save"));
    expect(chipNames("Places")).toEqual(["BEACH"]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-calm", name: "bob", categoryId: null } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-alps", name: "BEACH", categoryId: null } }
    ]);
  });

  it("Edit {n} Tags merges a tag it moves into the tag of its name in the category chosen, which keeps its own name, and moves the others", async () => {
    const { tags } = await mountTags({ setup: (_, fake) => fake.model.tags.push({ id: "t-bob-places", name: "BOB", categoryId: "cat-places" }) });
    await openEditor();
    expect(chipNames("Places")).toEqual(["alps", "Beach", "BOB"]);
    await selectTags("BOB", "Calm");
    const dialog = await editSelected("Calm");
    await choose(within(dialog).getByLabelText("Category") as HTMLSelectElement, "cat-people");
    await press(dialogButton(dialog, "Save"));
    expect(chipNames("People")).toEqual(["Alice", "Bob", "Calm"]);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob-places", name: null, categoryId: "cat-people" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-calm", name: null, categoryId: "cat-people" } }
    ]);
  });
});

describe("menus", () => {
  /** The tags the Filter tab's filter includes, in order. */
  function filterIncluded(): string[] {
    return Array.from(byId("filter-dialog").querySelectorAll(".tag-chip"))
      .filter((element) => element.querySelector("[title='Include']")?.classList.contains("is-selected"))
      .map((element) => element.querySelector(".tag-chip-label")?.textContent ?? "");
  }

  /** The tags the Filter tab's filter excludes, in order. */
  function filterExcluded(): string[] {
    return Array.from(byId("filter-dialog").querySelectorAll(".tag-chip"))
      .filter((element) => element.querySelector("[title='Exclude']")?.classList.contains("is-selected"))
      .map((element) => element.querySelector(".tag-chip-label")?.textContent ?? "");
  }

  /** A tag's Include or Exclude in the Filter tab's Tags section, collapsed or not, or null while it doesn't show. */
  function filterTag(name: string, action: "Include" | "Exclude"): HTMLButtonElement | null {
    return byId("filter-dialog").querySelector<HTMLButtonElement>(`button[aria-label="${action} ${name}"]`);
  }

  /** The panel shows the Filter tab, on the section it says. */
  function filterTabOn(): string | null {
    if (panel().hidden || byId("panel-page-filter").hidden) {
      return null;
    }
    return byId("filter-dialog").querySelector("[data-tab][aria-selected='true']")?.getAttribute("data-tab") ?? null;
  }

  /** The Filter tab's categories that show their tags. */
  function filterExpanded(): string[] {
    return Array.from(byId("filter-dialog").querySelectorAll<HTMLElement>(".tag-category"))
      .filter((element) => !element.querySelector<HTMLElement>(".tag-grid")!.hidden)
      .map((element) => element.querySelector(".tag-category-name")?.textContent ?? "");
  }

  it("a tag's menu filters by it, edits it, or deletes it, on the tag tinted while it is open", async () => {
    await mountTags();
    await openEditor();
    expect(menuLabels(await openTagMenu("Beach"))).toEqual(new Set(["Select", "Filter by this tag", "Edit…", "Copy name", "Delete…"]));
    expect(menuItemIn(shownMenu(), "Filter by this tag").disabled).toBe(false);
    expect(chip("Beach").classList.contains("is-menu-target")).toBe(true);

    await pick("Edit…");
    expect(contextMenuShown()).toBeNull();
    expect(chip("Beach").classList.contains("is-menu-target")).toBe(false);
    expect([modalOpen(), modalName().value, modalCategory().value]).toEqual([true, "Beach", "cat-places"]);
    await press(modalButton("Cancel"));

    // A right-click on a tag's button opens the tag's menu, and presses nothing.
    rightClick(chipButton("Alice", "Add"));
    await settle();
    expect(menuLabels(shownMenu())).toEqual(new Set(["Select", "Filter by this tag", "Edit…", "Copy name", "Delete…"]));
    expect(chipState("Alice").pending).toBeNull();
    expect(await copiedBy("Copy name")).toEqual(["Alice"]);
    expect(popupsShown()).toEqual(["Name copied. | Alice"]);
  });

  it("Delete… in a tag's menu asks first, then deletes it with any change held for it, until Save", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await click(chipButton("Bob", "Remove"));

    await openTagMenu("Bob");
    await pick("Delete…");
    expect(confirmMessage()).toBe('Delete tag "Bob"?');
    await answer("Cancel");
    expect([chipNames("People"), chipState("Bob").pending]).toEqual([["Alice", "Bob"], "remove"]);

    await openTagMenu("Bob");
    await pick("Delete…");
    await answer("Delete");
    expect(chipNames("People")).toEqual(["Alice"]);
    expect([savePending(), tags.saves()]).toEqual([true, []]);
    await save();
    expect(tags.saves()).toEqual([{ path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } }]);
  });

  it("Filter by this tag includes the tag in the Filter tab's filter, until Apply, on that tab's Tags section with the tag's category expanded", async () => {
    const { server } = await mountTags();
    await openEditor();
    await openTagMenu("Calm");
    await pick("Filter by this tag");
    // The Filter tab never opened before, so it loads first.
    await waitFor(() => expect(filterIncluded()).toEqual(["Calm"]));
    expect([filterTabOn(), filterExpanded()]).toEqual(["tags", ["Mood"]]);
    expect(byId("filter-apply-btn").classList.contains("has-pending")).toBe(true);
    // It isn't the applied filter until Apply.
    expect((await nextPick(server)).filterState.includedTagIds).toEqual([]);
    await click(byId("filter-apply-btn"));
    expect((await nextPick(server)).filterState.includedTagIds).toEqual(["t-calm"]);

    // A tag the filter includes has no Filter by this tag.
    await openEditor();
    expect(menuLabels(await openTagMenu("Calm"))).toEqual(new Set(["Select", "Edit…", "Copy name", "Delete…"]));
  });

  it("Filter by this tag keeps the Filter tab's changes, taking the tag out of the excluded tags, and goes by them", async () => {
    await mountTags();
    await openEditor();
    await click(panelTab("Filter"));
    await waitFor(() => expect(within(byId("filter-dialog")).getByRole("tab", { name: /^Tags/ })).toBeTruthy());
    await click(within(byId("filter-dialog")).getByRole("tab", { name: /^Tags/ }));
    await click(filterTag("Bob", "Exclude")!);
    await click(filterTag("Alice", "Exclude")!);
    await click(filterTag("Beach", "Include")!);
    // Leaving the tab on General shows Filter by this tag moves it to the Tags section.
    await click(within(byId("filter-dialog")).getByRole("tab", { name: /^General/ }));

    await click(panelTab("Tags"));
    // The tab's unsaved filter includes Beach already.
    expect(menuLabels(await openTagMenu("Beach"))).toEqual(new Set(["Select", "Edit…", "Copy name", "Delete…"]));
    await openTagMenu("Bob");
    await pick("Filter by this tag");
    await waitFor(() => expect(filterTabOn()).toBe("tags"));
    expect([filterIncluded(), filterExcluded()]).toEqual([["Beach", "Bob"], ["Alice"]]);
    expect(filterExpanded()).toContain("People");
  });

  it("Filter by this tag expands the category of a tag saved since the Filter tab last showed, which it loads first", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await click(panelTab("Filter"));
    await waitFor(() => expect(byId("filter-dialog").querySelector(".tag-category")).not.toBeNull());

    await click(panelTab("Tags"));
    await addTag("Sunset", "cat-places");
    tags.holding = true;
    await save();
    // The fake server keeps the catalog it is given, so it takes the new tag, by the id the tab gave it, as a save does.
    tags.model.tags.push({ id: tags.saves()[0]!.body.id, name: "Sunset", categoryId: "cat-places" });
    await tags.release();
    await expectSaved();
    expect(menuItemIn(await openTagMenu("Sunset"), "Filter by this tag").disabled).toBe(false);

    await pick("Filter by this tag");
    await waitFor(() => expect(filterIncluded()).toEqual(["Sunset"]));
    expect(filterExpanded()).toEqual(["Places"]);
  });

  it("Filter by this tag waits for Save on a tag Save hasn't created yet, saying so, and not on a renamed one", async () => {
    await mountTags();
    await openEditor();
    await addTag("Sunset", "cat-places");
    await editTag("Calm");
    await typeInto(modalName(), "Quiet");
    await press(modalButton("Save"));

    const created = menuItemIn(await openTagMenu("Sunset"), "Filter by this tag");
    expect([created.disabled, created.title]).toEqual([true, "Save this tag first"]);
    expect(menuItemIn(await openTagMenu("Quiet"), "Filter by this tag").disabled).toBe(false);
    expect(menuItemIn(await openTagMenu("Beach"), "Filter by this tag").disabled).toBe(false);
  });

  it("Filter by these tags includes every selected tag, taking them out of the excluded tags, keeps the match modes, and ends selection", async () => {
    const filterState = {
      includedTagIds: ["t-beach"],
      excludedTagIds: ["t-bob", "t-loose"],
      includedSourceIds: [],
      globalMatchMode: false,
      categoryLocalMatchModes: { "cat-people": 1 }
    };
    const { server } = await mountTags({ setup: (fake) => fake.on("GET", "/api/presets", () => json([{ ...BEACH_PRESET, filterState }])) });
    await pickPreset("preset-beach");
    await openEditor();
    await selectTags("Beach", "Bob", "Calm");
    // Another tag's filter leaves the selection.
    await openTagMenu("Alice");
    await pick("Filter by this tag");
    await waitFor(() => expect(filterIncluded()).toEqual(["Beach", "Alice"]));
    await click(panelTab("Tags"));
    expect(selectedTags()).toEqual(["Beach", "Calm", "Bob"]);

    await openTagMenu("Beach");
    await pick("Filter by these tags");
    await waitFor(() => expect(filterIncluded()).toEqual(["Beach", "Calm", "Alice", "Bob"]));
    expect([filterTabOn(), filterExcluded(), filterExpanded()]).toEqual(["tags", ["Loose"], ["Places", "Mood", "People"]]);
    await click(byId("filter-apply-btn"));
    const applied = (await nextPick(server)).filterState;
    expect([applied.excludedTagIds, applied.globalMatchMode, applied.categoryLocalMatchModes]).toEqual([["t-loose"], false, { "cat-people": 1 }]);

    // It shows while the filter leaves out one of the selected tags.
    await openEditor();
    expect(selectedTags()).toEqual([]);
    await selectTags("Beach", "Bob");
    expect(menuLabels(await openTagMenu("Bob"))).toEqual(new Set(["Clear selection", "Edit…", "Delete…"]));
    await selectTags("alps");
    expect(menuLabels(await openTagMenu("Bob"))).toContain("Filter by these tags");
  });

  it("Filter by these tags waits for Save while one of them isn't saved, saying so", async () => {
    await mountTags();
    await openEditor();
    await addTag("Sunset", "cat-places");
    await selectTags("Beach", "Sunset");
    const item = menuItemIn(await openTagMenu("Beach"), "Filter by these tags");
    expect([item.disabled, item.title]).toEqual([true, "Save these tags first"]);
  });

  it("a category's menu adds a new tag to it, edits it, copies its name, or deletes it, and Uncategorized's adds a new tag or copies its name", async () => {
    await mountTags();
    await openEditor();
    expect(menuLabels(await openCategoryMenu("Mood"))).toEqual(new Set(["Select all tags", "New tag in this category", "Edit…", "Copy name", "Delete…"]));
    expect(header("Mood").classList.contains("is-menu-target")).toBe(true);
    expect(await copiedBy("Copy name")).toEqual(["Mood"]);
    await openCategoryMenu("Mood");

    await pick("New tag in this category");
    expect(footerCategory().value).toBe("cat-mood");
    expect(document.activeElement).toBe(newTagField());
    await typeInto(newTagField(), "Sleepy");
    await click(addTagButton());
    expect(chipNames("Mood")).toEqual(["Calm", "Sleepy"]);

    await openCategoryMenu("Mood");
    await pick("Edit…");
    expect(nameField("Edit Category").value).toBe("Mood");
    await press(dialogButton(nameDialog("Edit Category"), "Cancel"));

    expect(menuLabels(await openCategoryMenu("Uncategorized"))).toEqual(new Set(["Select all tags", "New tag in this category", "Copy name"]));
    expect(await copiedBy("Copy name")).toEqual(["Uncategorized"]);
    await openCategoryMenu("Uncategorized");
    await pick("New tag in this category");
    expect([footerCategory().value, document.activeElement]).toEqual(["uncategorized", newTagField()]);
  });

  it("Delete… in a category's menu asks first, then deletes it until Save, its tags becoming Uncategorized", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openCategoryMenu("Mood");
    await pick("Delete…");
    expect(confirmMessage()).toBe('Delete category "Mood"? Tags will become Uncategorized.');
    await answer("Cancel");
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);

    await openCategoryMenu("Mood");
    await pick("Delete…");
    await answer("Delete");
    expect(categoryTitles()).toEqual(["Places", "People", "Uncategorized"]);
    expect(chipNames("Uncategorized")).toContain("Calm");
    expect([savePending(), tags.saves()]).toEqual([true, []]);
  });

  it("open at a long press on a tag or a category's header, its name included, but not on a tag's buttons or a drag handle", async () => {
    await mountTags();
    await openEditor();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await fingerPress(chip("Beach").querySelector(".tag-chip-label")!, 500);
    expect(menuLabels(shownMenu())).toEqual(new Set(["Select", "Filter by this tag", "Edit…", "Copy name", "Delete…"]));

    // The click a long press on the category's name or its header's padding ends with doesn't expand it.
    for (const target of [category("Mood").querySelector(".tag-category-name")!, header("Mood")]) {
      await fingerPress(target, 500);
      expect(menuLabels(shownMenu())).toEqual(new Set(["Select all tags", "New tag in this category", "Edit…", "Copy name", "Delete…"]));
      expect(categoryGrid("Mood").hidden).toBe(true);
    }

    // A press on a tag's button or a drag handle is its own: the button presses, and no menu opens.
    await fingerPress(chipButton("Alice", "Add"), 500);
    expect([contextMenuShown(), chipState("Alice").pending]).toEqual([null, "add"]);
    await fingerPress(handle("Mood"), 500);
    expect(contextMenuShown()).toBeNull();
  });

  it("tint a green or orange tag while its menu is open", async () => {
    useStylesheet();
    await mountTags();
    await openEditor();
    const green = currentStyle(chip("Beach")).boxShadow;
    await openTagMenu("Beach");
    expect(currentStyle(chip("Beach")).boxShadow).not.toBe(green);

    // A tag only some of the selected items have is orange.
    const orange = document.createElement("div");
    orange.className = "tag-chip state-some";
    document.body.append(orange);
    const untinted = currentStyle(orange).boxShadow;
    orange.classList.add("is-menu-target");
    expect(currentStyle(orange).boxShadow).not.toBe(untinted);
  });
});

describe("saving", () => {
  it("sends each kind of change in order, staying open and showing them as saved before the server answers", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Scenery");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    await editCategory("Mood");
    await press(dialogButton(nameDialog("Edit Category"), "Delete"));
    await answer("Delete");
    await addTag("Sunset", "cat-people");
    await click(chipButton("Sunset", "Add"));
    await editTag("Beach");
    await typeInto(modalName(), "Shore");
    await click(modalButton("Save"));
    await deleteTag("Bob");
    await click(chipButton("Alice", "Add"));

    tags.holding = true;
    await save();
    expect(isOpen()).toBe(true);
    expect(relayedLines("Tag editor changes applied")).toEqual([]);
    expect(categoryTitles()).toEqual(["Scenery", "People", "Uncategorized"]);
    expect(chipNames("People")).toEqual(["Alice", "Sunset"]);
    expect(chipState("Shore").has).toBe("all");
    expect(chipState("Sunset").has).toBe("all");
    expect(savePending()).toBe(false);
    expect(tags.modelRequests()).toHaveLength(1);
    await tags.release();
    await expectSaved();

    const sunset = tags.saves().find((call) => call.path === "/api/tag-editor/create-tag")!.body.id;
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-places", name: "Scenery", sortOrder: 0 } },
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-people", name: "People", sortOrder: 1 } },
      { path: "/api/tag-editor/delete-category", body: { categoryId: "cat-mood", newCategoryId: null } },
      { path: "/api/tag-editor/create-tag", body: { id: sunset, name: "Sunset", categoryId: "cat-people" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Shore", categoryId: null } },
      { path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } },
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: [sunset, "t-alice"], removeTagIds: [] } }
    ]);
    expect(sunset).toEqual(expect.any(String));
    expect(sunset).not.toBe("");
  });

  it("stops at a step the server refuses, says which, and loads the tags again", async () => {
    const { server, tags } = await mountTags({ setup: (_server, fake) => fake.failures.set("/api/tag-editor/update-tag", 500) });
    await openEditor();
    await editTag("Beach");
    await typeInto(modalName(), "Shore");
    await click(modalButton("Save"));
    await deleteTag("Calm");
    await click(chipButton("Alice", "Add"));

    await save();
    await expectNotice(server, "Tag rename failed.", "Tag rename failed (HTTP 500).");
    expect(isOpen()).toBe(true);
    expect(tags.saves().map((call) => call.path)).toEqual(["/api/tag-editor/update-tag"]);
    // The tags load again, so the tab shows the server's tags in place of the changes it showed as saved.
    expect(tags.modelRequests()).toHaveLength(2);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    expect(chipState("Alice").has).toBe("none");
  });

  it("a failed save shows its own failure, whether the server couldn't be reached or refused it, with its reason when it gives one", async () => {
    const { server, tags } = await mountTags({ setup: (_server, fake) => fake.failures.set("/api/tag-editor/delete-tag", 0) });
    const deleteAndSave = async (name: string) => {
      await openEditor();
      await deleteTag(name);
      await save();
      await settle();
    };

    await deleteAndSave("Bob");
    await expectNotice(server, "Tag delete failed: Couldn't reach the server.");
    tags.failures.set("/api/tag-editor/delete-tag", 500);
    await deleteAndSave("Bob");
    await expectNotice(server, "Tag delete failed.", "Tag delete failed (HTTP 500).");
    tags.failures.set("/api/tag-editor/delete-tag", 409);
    tags.failureReason = TAG_GONE;
    await deleteAndSave("Bob");
    await expectNotice(server, `Tag delete failed: ${TAG_GONE}`, "Tag delete failed (HTTP 409).");
    tags.failures.set("/api/tag-editor/delete-tag", 0);
    await deleteAndSave("Alice");
    await expectNotice(server, "Tag delete failed: Couldn't reach the server.");
  });

  it("a tag apply that can't reach the server says so", async () => {
    const { server } = await mountTags({ setup: (_server, fake) => fake.failures.set("/api/tag-editor/apply-item-tags", 0) });
    await openEditor();
    await click(chipButton("Alice", "Add"));
    await save();
    await expectNotice(server, "Tag apply failed: Couldn't reach the server.");
    expect(chipState("Alice").has).toBe("none");
  });

  it("a tag save the server answers with 401 shows only the pairing prompt, puts the tags back, and logs it", async () => {
    const { server } = await mountTags({ setup: (_server, fake) => fake.failures.set("/api/tag-editor/apply-item-tags", 401) });
    await openEditor();
    expect(pairingPrompt().style.display).toBe("none");
    await click(chipButton("Alice", "Add"));
    await save();
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    await settle();
    expect(openNotices()).toEqual([]);
    expect(chipState("Alice").has).toBe("none");
    await waitFor(() =>
      expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/tag-editor/apply-item-tags", { id: VIDEO_ITEM.id }, 1))
    );
  });

  it("an Auto Tag Apply the server answers with 401 shows only the pairing prompt, puts its rows back, and logs it", async () => {
    const { server } = await mountTags({ setup: (_server, fake) => fake.failures.set("/api/autotag/apply", 401) });
    await openEditor();
    await openAutoTag();
    await scan();
    await click(autoTagButton("Select all"));
    const selected = autoTagStatus();
    expect(pairingPrompt().style.display).toBe("none");

    await click(autoTagButton("Apply"));
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    await settle();
    expect(openNotices()).toEqual([]);
    expect(autoTagStatus()).toBe(selected);
    expect(autoTagButton("Apply").disabled).toBe(false);
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/autotag/apply", { id: VIDEO_ITEM.id }, 1)));
  });

  it("reloads the library once under a tag filter, and not for its own event", async () => {
    const { page, server } = await mountTags({
      setup: (fake) => {
        serveLibrary(fake);
        fake.on("GET", "/api/presets", () => json([BEACH_PRESET]));
      }
    });
    const queriesWithoutFilter = libraryQueries(server).length;
    await openEditor();
    await click(chipButton("Calm", "Add"));
    await save();
    await expectSaved();
    const echo = { resolvedItemIds: ["item-video"], addedTagIds: ["t-calm"], removedTagIds: [] };
    page.stream().emit("itemTagsChanged", 2, echo);
    await settle();
    expect(libraryQueries(server)).toHaveLength(queriesWithoutFilter);

    await pickPreset("preset-beach");
    const before = libraryQueries(server).length;
    await openEditor();
    await click(chipButton("Alice", "Add"));
    await save();
    await expectSaved();
    expect(libraryQueries(server)).toHaveLength(before + 1);
    expect(libraryQueries(server)[before]).toMatchObject({ filterState: { includedTagIds: ["t-beach"] }, offset: 0 });
    page.stream().emit("itemTagsChanged", 3, { ...echo, addedTagIds: ["t-alice"] });
    await settle();
    expect(libraryQueries(server)).toHaveLength(before + 1);
  });

  it("a renamed tag stays in the applied filter, its preset, and random picks, by its id", async () => {
    const { server } = await mountTags({
      setup: (fake) => {
        serveLibrary(fake);
        fake.on("GET", "/api/presets", () => json([BEACH_PRESET]));
      }
    });
    await pickPreset("preset-beach");
    await openEditor();
    await editTag("Beach");
    await typeInto(modalName(), "Shore");
    await click(modalButton("Save"));

    await save();
    await expectSaved();
    expect(selectedPresetLabel()).toBe("Beach days");
    expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-beach"]);
    expect(server.calls.filter((call) => call.method === "POST" && call.path.startsWith("/api/presets"))).toEqual([]);
    const pick = await nextPick(server);
    expect(pick.filterState.includedTagIds).toEqual(["t-beach"]);
  });

  it("a deleted tag leaves the applied filter, its preset, and the Filters line once the server's catalog change comes, saving no filter, since the server takes it out of what the profile keeps", async () => {
    const { page, server, tags } = await mountTags({
      setup: (fake) => {
        serveLibrary(fake);
        fake.on("GET", "/api/presets", () => json([BEACH_PRESET]));
      }
    });
    await pickPreset("preset-beach");
    expect(document.querySelector("#library-filter-summary .library-line-text")!.textContent).toBe("Filters: 1 tag");
    await openEditor();
    await deleteTag("Beach");

    await save();
    await expectSaved();
    const before = libraryQueries(server).length;
    tags.model.tags = tags.model.tags.filter((tag) => tag.id !== "t-beach");
    page.stream().emit("tagCatalogChanged", 2, catalogEvent(tags));
    await waitFor(() => expect(libraryQueries(server)).toHaveLength(before + 1));
    expect(libraryQueries(server)[before].filterState.includedTagIds).toEqual([]);
    // The preset is left with the default filter, which is Default.
    expect(selectedPresetLabel()).toBe("Default");
    expect((document.getElementById("library-filter-summary") as HTMLElement).hidden).toBe(true);
    // Only the pick of the preset was saved.
    expect(server.requests("POST", "/api/profiles/default/filter")).toHaveLength(1);
    const pick = await nextPick(server);
    expect(pick.filterState.includedTagIds).toEqual([]);
  });

  it("another device's merge moves the applied filter, its preset, the library, and random picks to the tag merged into", async () => {
    const { page, server, tags } = await mountTags({
      setup: (fake) => {
        serveLibrary(fake);
        fake.on("GET", "/api/presets", () => json([BEACH_PRESET]));
      }
    });
    await pickPreset("preset-beach");
    const before = libraryQueries(server).length;

    // Another device renames Beach to alps, which merges Beach into alps.
    tags.model.tags = tags.model.tags.filter((tag) => tag.id !== "t-beach");
    page.stream().emit("tagCatalogChanged", 2, catalogEvent(tags, [{ fromId: "t-beach", intoId: "t-alps" }]));
    await settle();

    expect(libraryQueries(server)).toHaveLength(before + 1);
    expect(libraryQueries(server)[before].filterState.includedTagIds).toEqual(["t-alps"]);
    expect(selectedPresetLabel()).toBe("Beach days");
    expect(server.requests("POST", "/api/profiles/default/filter")).toHaveLength(1);
    const pick = await nextPick(server);
    expect(pick.filterState.includedTagIds).toEqual(["t-alps"]);
  });
});

describe("a profile's own default filter", () => {
  /** Mounts the page on Kids, the device's active profile, showing every source, with `defaultFilter`. */
  async function mountKids(defaultFilter: Profile["defaultFilter"]): Promise<TagPage> {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: KIDS_PROFILE.id, name: KIDS_PROFILE.name }));
    const kids = { ...KIDS_PROFILE, followsAllSources: true, sourceIds: [], defaultFilter };
    const mounted = await mountTags({
      setup: (fake) => {
        serveLibrary(fake);
        fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, kids])));
      }
    });
    await waitFor(() => expect(libraryQueries(mounted.server).at(-1)?.profileId).toBe(KIDS_PROFILE.id));
    return mounted;
  }

  it("takes another device's merge, so the device stays on Default with the tag merged into left out", async () => {
    const { page, server, tags } = await mountKids({ excludedTagIds: ["t-beach"] });
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.excludedTagIds).toEqual(["t-beach"]));
    expect(selectedPresetLabel()).toBe("Default");

    tags.model.tags = tags.model.tags.filter((tag) => tag.id !== "t-beach");
    page.stream().emit("tagCatalogChanged", 2, catalogEvent(tags, [{ fromId: "t-beach", intoId: "t-alps" }]));
    await settle();
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.excludedTagIds).toEqual(["t-alps"]));
    expect(selectedPresetLabel()).toBe("Default");
    expect(server.requests("POST", "/api/profiles/kids/filter")).toEqual([]);
  });

  it("takes another device's delete, so a default filter that held only that tag no longer empties the library", async () => {
    const { page, server, tags } = await mountKids({ includedTagIds: ["t-beach"] });
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual(["t-beach"]));

    tags.model.tags = tags.model.tags.filter((tag) => tag.id !== "t-beach");
    page.stream().emit("tagCatalogChanged", 2, catalogEvent(tags));
    await settle();
    await waitFor(() => expect(libraryQueries(server).at(-1).filterState.includedTagIds).toEqual([]));
    expect(selectedPresetLabel()).toBe("Default");
  });
});

describe("profiles", () => {
  /** Kids, showing every source, hides Mood, and Bob and Loose by their own visibility. */
  const KIDS: Profile = {
    ...KIDS_PROFILE,
    followsAllSources: true,
    sourceIds: [],
    hiddenCategoryIds: ["cat-mood"],
    hiddenTagIds: ["t-bob", "t-loose"]
  };

  /** Mounts the page on `active`, the device's active profile, with `profiles` as the list, and opens the Tags tab. */
  async function mountIn(
    active: Profile,
    profiles: Profile[] = [MAIN_PROFILE, KIDS],
    setup?: (server: FakeServer, tags: FakeTags) => void
  ): Promise<TagPage> {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: active.id, name: active.name }));
    const mounted = await mountTags({
      setup: (server, tags) => {
        server.on("GET", "/api/profiles", () => json(profileList(profiles)));
        setup?.(server, tags);
      }
    });
    await openEditor();
    return mounted;
  }

  const count = (title: string) => category(title).querySelector<HTMLElement>(".category-count")!;
  const dot = (title: string) => category(title).querySelector<HTMLElement>(".category-dot")!;

  /** A Show in checkbox in the dialog: a profile's, by its name, or "Profiles added later". */
  function showIn(dialog: HTMLElement, name: string): HTMLInputElement {
    return within(dialog).getByRole("checkbox", { name: new RegExp(`${name}$`) }) as HTMLInputElement;
  }

  async function toggleShowIn(dialog: HTMLElement, name: string): Promise<void> {
    await click(showIn(dialog, name));
  }

  /** The Show in boxes checked in the dialog, by name. */
  function showInChecked(dialog: HTMLElement): Record<string, boolean> {
    return Object.fromEntries(["Kids", "Travel", "Profiles added later"].map((name) => [name, showIn(dialog, name).checked]));
  }

  it("say \"No tags yet.\" in a profile that hides every tag, over the categories it shows, and not while a tag shows", async () => {
    const hidesEvery = { ...KIDS, hiddenTagIds: ["t-beach", "t-alps", "t-bob", "t-alice", "t-loose"] };
    const { page } = await mountIn(hidesEvery, [MAIN_PROFILE, hidesEvery]);
    expect(within(editor()).getByText("No tags yet.")).toBeTruthy();
    expect(categoryTitles()).toEqual(["Places", "People"]);

    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, KIDS]), clientId: "another-client" });
    await waitFor(() => expect(within(editor()).queryByText("No tags yet.")).toBeNull());
  });

  it("say \"No tags yet.\" in an empty library, with no Uncategorized row", async () => {
    await mountIn(MAIN_PROFILE, [MAIN_PROFILE], (_server, fake) => {
      fake.model.tags = [];
      fake.model.categories = [];
    });
    expect(within(editor()).getByText("No tags yet.")).toBeTruthy();
    expect(categoryTitles()).toEqual([]);
  });

  it("leave out what the profile hides once the profile list comes, after the tags have shown", async () => {
    let answer: (response: Response) => void = () => {};
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: KIDS.id, name: KIDS.name }));
    await mountTags({
      play: false,
      setup: (server) => server.on("GET", "/api/profiles", () => new Promise<Response>((resolve) => (answer = resolve)))
    });
    await openEditor();
    expect(categoryTitles()).toContain("Mood");

    answer(json(profileList([MAIN_PROFILE, KIDS])));
    await waitFor(() => expect(categoryTitles()).toEqual(["Places", "People"]));
  });

  it("leave out the categories and tags the profile hides, an item's hidden tags included, and count only the shown ones", async () => {
    await mountIn(KIDS);
    expect(categoryTitles()).toEqual(["Places", "People"]);
    expect(chipNames("Places")).toEqual(["alps", "Beach"]);
    expect(chipNames("People")).toEqual(["Alice"]);
    // The playing item has Beach and Bob, which Kids hides.
    expect([count("Places").hidden, count("Places").textContent]).toEqual([false, "1"]);
    expect(count("People").hidden).toBe(true);
  });

  it("show every category and tag in the default profile, whatever another profile hides", async () => {
    await mountIn(MAIN_PROFILE);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    expect(chipNames("Uncategorized")).toEqual(["Loose"]);
    expect(optionLabels(footerCategory())).toEqual(["Places", "Mood", "People", "Uncategorized"]);
  });

  it("follow another device's change to what the profile hides, keeping the unsaved changes", async () => {
    const { page } = await mountIn(KIDS);
    await click(chipButton("Alice", "Add"));

    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, { ...KIDS, hiddenCategoryIds: [], hiddenTagIds: [] }]), clientId: "another-client" });
    await settle();
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
    expect(chipNames("People")).toEqual(["Alice", "Bob"]);
    expect(chipState("Alice").pending).toBe("add");
    expect(savePending()).toBe(true);
  });

  it("the new tag's and Edit Tag's category lists leave out the categories the profile hides", async () => {
    await mountIn(KIDS);
    expect(optionLabels(footerCategory())).toEqual(["Places", "People", "Uncategorized"]);
    await editTag("Beach");
    expect(optionLabels(modalCategory())).toEqual(["Places", "People", "Uncategorized"]);
  });

  it("a new name a hidden tag or category has is flagged, saying the profile hides it", async () => {
    await mountIn(KIDS);
    await choose(footerCategory(), "cat-people");
    await typeInto(newTagField(), "BOB");
    expect(fieldProblem(newTagField())).toBe(tagNameTakenMessage("People", true));
    expect(addTagButton().disabled).toBe(true);
    await typeInto(newTagField(), "alice");
    expect(fieldProblem(newTagField())).toBe(tagNameTakenMessage("People", false));
    // A tag in a hidden category has another category's name.
    await typeInto(newTagField(), "calm");
    expect(fieldProblem(newTagField())).toBeNull();

    await newCategory();
    await typeInto(nameField("New Category"), "mood");
    expect(fieldProblem(nameField("New Category"))).toBe("Use a name no other category has. A category this profile hides has it.");
    await typeInto(nameField("New Category"), "people");
    expect(fieldProblem(nameField("New Category"))).toBe("Use a name no other category has.");
    await press(dialogButton(nameDialog("New Category"), "Cancel"));

    await editCategory("Places");
    await typeInto(nameField("Edit Category"), "Mood");
    expect(fieldProblem(nameField("Edit Category"))).toBe("Use a name no other category has. A category this profile hides has it.");
  });

  it("a category's delete confirmation names a merging tag the profile shows, and not one it hides", async () => {
    const hidesLoose: Profile = { ...KIDS, hiddenCategoryIds: [], hiddenTagIds: ["t-loose-places"] };
    await mountIn(hidesLoose, [MAIN_PROFILE, hidesLoose], (_, tags) => {
      tags.model.tags.push({ id: "t-loose-places", name: "LOOSE", categoryId: "cat-places" }, { id: "t-calm-places", name: "CALM", categoryId: "cat-places" });
      tags.model.tags.find((tag) => tag.id === "t-calm")!.categoryId = "";
    });
    await editCategory("Places");
    await press(dialogButton(nameDialog("Edit Category"), "Delete"));
    expect(confirmMessage()).toContain('"CALM"');
    expect(confirmMessage()).not.toContain("LOOSE");
    await answer("Cancel");
  });

  it("Add tag, New tag in this category, and New Category ask nothing in another profile, and Save creates them for every profile", async () => {
    const { tags } = await mountIn(KIDS);
    await addTag("Sunset", "cat-people");
    expect(appDialogs()).toEqual([]);
    expect(chipNames("People")).toEqual(["Alice", "Sunset"]);
    expect(newTagField().value).toBe("");

    await openCategoryMenu("People");
    await pick("New tag in this category");
    await typeInto(newTagField(), "Dusk");
    await click(addTagButton());
    expect(appDialogs()).toEqual([]);
    expect(chipNames("People")).toEqual(["Alice", "Dusk", "Sunset"]);

    await newCategory();
    await typeInto(nameField("New Category"), "Food");
    await press(dialogButton(nameDialog("New Category"), "Save"));
    expect(appDialogs()).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "People", "Food"]);

    await save();
    // Its place counts Mood, which Kids hides.
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: expect.any(String), name: "Food", sortOrder: 3 } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Sunset", categoryId: "cat-people" } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Dusk", categoryId: "cat-people" } }
    ]);
  });

  it.each([
    ["the default profile", MAIN_PROFILE],
    ["another profile", KIDS]
  ])("saves a new category and two new tags in it in %s, deleting nothing for a category or tag deleted before Save", async (_where, active) => {
    const { tags } = await mountIn(active, [MAIN_PROFILE, KIDS]);
    const createCategory = async (name: string) => {
      await newCategory();
      await typeInto(nameField("New Category"), name);
      await press(dialogButton(nameDialog("New Category"), "Save"));
    };
    // A category made by mistake, deleted again before Save.
    await createCategory("Snacks");
    await openCategoryMenu("Snacks");
    await pick("Delete…");
    await answer("Delete");
    await createCategory("Food");
    const food = Array.from(footerCategory().options).find((option) => option.textContent === "Food")!.value;
    for (const name of ["Pizza", "Pasta", "Pastry"]) {
      await addTag(name, food);
    }
    // A tag made by mistake, deleted again before Save.
    await openTagMenu("Pastry");
    await pick("Delete…");
    await answer("Delete");
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: food, name: "Food", sortOrder: 3 } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Pizza", categoryId: food } },
      { path: "/api/tag-editor/create-tag", body: { id: expect.any(String), name: "Pasta", categoryId: food } }
    ]);
  });

  it("Edit Tag and Edit Category show Show in only once a second profile exists", async () => {
    await mountIn(MAIN_PROFILE, [MAIN_PROFILE]);
    await editTag("Beach");
    expect(within(modal()).queryByText("Show in")).toBeNull();
    expect(within(modal()).queryByLabelText("Profiles added later")).toBeNull();
    await click(modalButton("Cancel"));
    await editCategory("Places");
    expect(within(nameDialog("Edit Category")).queryByText("Show in")).toBeNull();
  });

  it("Edit Tag's Show in holds the tag's profiles, enabling Save alone, which sends them", async () => {
    const { page, tags } = await mountIn(MAIN_PROFILE, [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await editTag("Beach");
    expect(showInChecked(modal())).toEqual({ Kids: true, Travel: true, "Profiles added later": true });
    expect(within(modal()).getByText("Main shows every tag.")).toBeTruthy();
    await toggleShowIn(modal(), "Travel");
    await click(modalButton("Save"));
    expect(modalOpen()).toBe(false);
    expect(savePending()).toBe(true);
    expect(dot("Places").hidden).toBe(false);

    // It opens again on the choice it holds.
    await editTag("Beach");
    expect(showInChecked(modal())).toEqual({ Kids: true, Travel: false, "Profiles added later": true });
    await click(modalButton("Cancel"));

    await save();
    expect(tags.saves()).toEqual([
      {
        path: "/api/profiles/visibility",
        body: { changes: [{ kind: "tag", id: "t-beach", showsInNewProfiles: true, profileIds: [KIDS.id] }], clientId: page.clientId() }
      }
    ]);
  });

  it("a Show in put back as it was saved holds nothing, and Discard changes drops a held one", async () => {
    await mountIn(MAIN_PROFILE, [MAIN_PROFILE, { ...KIDS, hiddenTagIds: ["t-beach"] }, TRAVEL_PROFILE]);
    await editTag("Beach");
    expect(showInChecked(modal())).toEqual({ Kids: false, Travel: true, "Profiles added later": true });
    await toggleShowIn(modal(), "Kids");
    await click(modalButton("Save"));
    expect(savePending()).toBe(true);

    await editTag("Beach");
    await toggleShowIn(modal(), "Kids");
    await click(modalButton("Save"));
    expect(savePending()).toBe(false);

    await editTag("Beach");
    await toggleShowIn(modal(), "Profiles added later");
    await click(modalButton("Save"));
    expect(savePending()).toBe(true);
    await click(discardButton());
    expect(savePending()).toBe(false);
    await editTag("Beach");
    expect(showInChecked(modal())).toEqual({ Kids: false, Travel: true, "Profiles added later": true });
  });

  it("a tag whose held Show in leaves the active profile out stops showing until Discard changes", async () => {
    await mountIn(KIDS);
    await editTag("Alice");
    await toggleShowIn(modal(), "Kids");
    await click(modalButton("Save"));
    expect(chipNames("People")).toEqual([]);
    expect(savePending()).toBe(true);
    await click(discardButton());
    expect(chipNames("People")).toEqual(["Alice"]);
  });

  it("a renamed tag's Show in names it by its id, after the rename", async () => {
    const { page, tags } = await mountIn(MAIN_PROFILE);
    await editTag("Beach");
    await typeInto(modalName(), "Shore");
    await toggleShowIn(modal(), "Kids");
    await click(modalButton("Save"));
    await save();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Shore", categoryId: null } },
      { path: "/api/profiles/visibility", body: { changes: [{ kind: "tag", id: "t-beach", showsInNewProfiles: true, profileIds: [] }], clientId: page.clientId() } }
    ]);
  });

  it("a new tag starts Show in at every profile, and a changed one sends the create, then its Show in", async () => {
    const { page, tags } = await mountIn(MAIN_PROFILE, [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await addTag("Sunset", "cat-people");
    await addTag("Dusk", "cat-people");

    await editTag("Dusk");
    expect(showInChecked(modal())).toEqual({ Kids: true, Travel: true, "Profiles added later": true });
    await click(modalButton("Save"));
    await editTag("Sunset");
    expect(showInChecked(modal())).toEqual({ Kids: true, Travel: true, "Profiles added later": true });
    await toggleShowIn(modal(), "Travel");
    await click(modalButton("Save"));

    await save();
    const [sunset, dusk] = tags.saves().slice(0, 2).map((call) => call.body.id);
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/create-tag", body: { id: sunset, name: "Sunset", categoryId: "cat-people" } },
      { path: "/api/tag-editor/create-tag", body: { id: dusk, name: "Dusk", categoryId: "cat-people" } },
      {
        path: "/api/profiles/visibility",
        body: { changes: [{ kind: "tag", id: sunset, showsInNewProfiles: true, profileIds: [KIDS.id] }], clientId: page.clientId() }
      }
    ]);
    expect(sunset).not.toBe(dusk);
  });

  it("Edit {n} Tags shows a dash where the tags differ, changes only the boxes pressed, and Save sends one request, categories included", async () => {
    const { page, tags } = await mountIn(MAIN_PROFILE, [], (server) =>
      server.on("GET", "/api/profiles", () =>
        json(profileList([MAIN_PROFILE, { ...KIDS_PROFILE, hiddenTagIds: ["t-beach"] }, TRAVEL_PROFILE], { ...NOTHING_HIDDEN, hiddenTagIds: ["t-bob"] }))
      )
    );
    await selectTags("Beach", "Bob");
    let dialog = await editSelected("Bob");
    const boxes = () =>
      ["Kids", "Travel", "Profiles added later"].map((name) => (showIn(dialog, name).indeterminate ? "dash" : showIn(dialog, name).checked));
    expect(boxes()).toEqual(["dash", true, "dash"]);
    expect(within(dialog).getByText("Main shows every tag.")).toBeTruthy();

    // A press on a dash checks the box for every tag, and the next one unchecks it.
    await toggleShowIn(dialog, "Kids");
    expect(boxes()).toEqual([true, true, "dash"]);
    await toggleShowIn(dialog, "Kids");
    expect(boxes()).toEqual([false, true, "dash"]);
    await press(dialogButton(dialog, "Save"));
    expect([selectedTags(), savePending()]).toEqual([[], true]);
    await click(discardButton());
    expect(savePending()).toBe(false);

    await selectTags("Beach", "Bob");
    dialog = await editSelected("Bob");
    expect(boxes()).toEqual(["dash", true, "dash"]);
    await toggleShowIn(dialog, "Travel");
    expect(boxes()).toEqual(["dash", false, "dash"]);
    await press(dialogButton(dialog, "Save"));
    await editCategory("Mood");
    await toggleShowIn(nameDialog("Edit Category"), "Travel");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));

    await save();
    expect(tags.saves()).toEqual([
      {
        path: "/api/profiles/visibility",
        body: {
          changes: [
            { kind: "category", id: "cat-mood", showsInNewProfiles: true, profileIds: [KIDS_PROFILE.id] },
            { kind: "tag", id: "t-beach", showsInNewProfiles: true, profileIds: [] },
            { kind: "tag", id: "t-bob", showsInNewProfiles: false, profileIds: [KIDS_PROFILE.id] }
          ],
          clientId: page.clientId()
        }
      }
    ]);
  });

  it("a profile switch ends selection, and a tag hidden here or on another device leaves it", async () => {
    const { page } = await mountIn(KIDS, [MAIN_PROFILE, KIDS]);
    await selectTags("Beach", "alps", "Alice");
    await editCategory("People");
    await toggleShowIn(nameDialog("Edit Category"), "Kids");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    expect(selectedTags()).toEqual(["alps", "Beach"]);
    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, { ...KIDS, hiddenTagIds: ["t-beach"] }]), clientId: "another-client" });
    await settle();
    expect(selectedTags()).toEqual(["alps"]);

    await click(discardButton());
    await chooseProfile("Main");
    await waitFor(() => expect(chipNames("Mood")).toEqual(["Calm"]));
    expect(selectedTags()).toEqual([]);
  });

  it("Edit Category's Show in holds the category's profiles until Save, which sends them", async () => {
    const { page, tags } = await mountIn(MAIN_PROFILE, [MAIN_PROFILE, KIDS, TRAVEL_PROFILE]);
    await editCategory("Places");
    const dialog = nameDialog("Edit Category");
    expect(showInChecked(dialog)).toEqual({ Kids: true, Travel: true, "Profiles added later": true });
    expect(within(dialog).getByText("Main shows every category.")).toBeTruthy();
    await toggleShowIn(dialog, "Kids");
    await press(dialogButton(dialog, "Save"));
    expect(savePending()).toBe(true);

    await save();
    expect(tags.saves()).toEqual([
      {
        path: "/api/profiles/visibility",
        body: { changes: [{ kind: "category", id: "cat-places", showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] }], clientId: page.clientId() }
      }
    ]);
  });

  it("a Show in the server refuses says so, with its reason", async () => {
    const { server, tags } = await mountIn(MAIN_PROFILE, [MAIN_PROFILE, KIDS], (_server, fake) => {
      fake.failures.set("/api/profiles/visibility", 409);
      fake.failureReason = "No profile has that id.";
    });
    await editTag("Beach");
    await toggleShowIn(modal(), "Kids");
    await click(modalButton("Save"));
    await save();
    await expectNotice(server, "Visibility update failed: No profile has that id.", "Visibility update failed (HTTP 409).");

    await editCategory("Places");
    await toggleShowIn(nameDialog("Edit Category"), "Kids");
    await press(dialogButton(nameDialog("Edit Category"), "Save"));
    await save();
    await expectNotice(server, "Visibility update failed: No profile has that id.", "Visibility update failed (HTTP 409).");
    expect(tags.saves()).toHaveLength(2);
  });

  it("a drag moves only the dragged category, the hidden ones keeping their order, and two drags apply in turn", async () => {
    const { tags } = await mountIn(KIDS, [MAIN_PROFILE, KIDS], (_server, fake) => {
      fake.model.categories.push({ id: "cat-food", name: "Food", sortOrder: 3 });
    });
    expect(categoryTitles()).toEqual(["Places", "People", "Food"]);
    await dragCategory("Food", -2);
    expect(categoryTitles()).toEqual(["Food", "Places", "People"]);
    await dragCategory("People", -2);
    expect(categoryTitles()).toEqual(["People", "Food", "Places"]);

    await save();
    // In the full order Places, Mood, People, Food, where Kids hides Mood, Food goes right before Places, then People right
    // before Food, so Mood, which keeps its order among the rest, ends up last: People, Food, Places, Mood. Moving the
    // shown categories among the places they held would keep Mood second.
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-people", name: "People", sortOrder: 0 } },
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-food", name: "Food", sortOrder: 1 } },
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-places", name: "Places", sortOrder: 2 } },
      { path: "/api/tag-editor/upsert-category", body: { id: "cat-mood", name: "Mood", sortOrder: 3 } }
    ]);
  });

  it("saving the item's tags leaves the tags the profile hides on it", async () => {
    const { tags } = await mountIn(KIDS);
    await click(chipButton("Alice", "Add"));
    await click(chipButton("Beach", "Remove"));
    await save();
    await expectSaved();
    expect(tags.saves()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-video"], addTagIds: ["t-alice"], removeTagIds: ["t-beach"] } }
    ]);
    expect(tags.model.items[0]!.tagIds).toEqual(["t-bob", "t-alice"]);
  });
});

describe("Auto Tag", () => {
  it("opens over the whole page from the Tags tab, with focus on its X, which closes it", async () => {
    await mountTags();
    await openEditor();
    expect(findAutoTag()).toBeNull();
    await openAutoTag();
    expect(byId("fullscreen-stage").contains(autoTag())).toBe(true);
    expect(panel().contains(autoTag())).toBe(false);
    expect(autoTag().open).toBe(true);
    expect(autoTag().getAttribute("aria-labelledby")).toBe("autotag-title");
    expect(byId("autotag-title").textContent).toBe("Auto Tag");
    expect(document.activeElement).toBe(autoTagButton("Close"));
    // Its footer has Cancel, then Apply at its right.
    expect(Array.from(autoTag().querySelectorAll(".autotag-footer button")).map((button) => button.textContent)).toEqual(["Cancel", "Apply"]);
    expect(autoTagButton("Apply").disabled).toBe(true);

    await press(autoTagButton("Close"));
    expect(findAutoTag()).toBeNull();
    expect(isOpen()).toBe(true);

    // Android's back gesture closes Auto Tag, not the panel.
    await openAutoTag();
    await backGesture(autoTag());
    expect(findAutoTag()).toBeNull();
    expect(isOpen()).toBe(true);
  });

  it("shows a placeholder before any scan, and another when a scan finds nothing", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
    expect(autoTagStatus()).toBe("");

    tags.scan = { rows: [] };
    await scan();
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("No file names contain any tag's name.");
    expect(autoTagStatus()).toBe("Scan complete: no matching tags found.");
  });

  it("scans enabled sources, or the full library once that is checked, which it remembers", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    expect(autoTagBox("Scan full library").checked).toBe(false);

    await scan();
    // Within the device's active profile, the default one here.
    expect(tags.scans()).toEqual([{ scanFullLibrary: false, profileId: MAIN_PROFILE.id }]);
    await click(autoTagBox("Scan full library"));
    expect(localStorage.getItem("rr_device.tags.scanFullLibrary")).toBe("true");
    await scan();
    expect(tags.scans()[1]).toEqual({ scanFullLibrary: true, profileId: MAIN_PROFILE.id });
    await click(autoTagBox("Scan full library"));
    expect(localStorage.getItem("rr_device.tags.scanFullLibrary")).toBe("false");
  });

  it("shows progress and turns off Scan Files, Apply, the X, Cancel, and Android's back gesture while it scans", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    await click(rowCheck("Beach"));
    expect(autoTagButton("Apply").disabled).toBe(false);
    expect(progressShown()).toBe(false);

    tags.holding = true;
    await scan();
    expect(progressShown()).toBe(true);
    expect(autoTagStatus()).toBe("Scanning…");
    expect(scanButton().disabled).toBe(true);
    expect(autoTagButton("Apply").disabled).toBe(true);
    expect(autoTagButton("Close").disabled).toBe(true);
    expect(autoTagButton("Cancel").disabled).toBe(true);
    // The browser cancelling or closing it, as Android's back gesture does, waits too: a close opens it again.
    const cancel = new Event("cancel", { cancelable: true });
    autoTag().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    autoTag().close();
    await settle();
    expect(autoTag().open).toBe(true);

    await tags.release();
    expect(progressShown()).toBe(false);
    expect(scanButton().disabled).toBe(false);
    expect(autoTagButton("Close").disabled).toBe(false);
    expect(autoTagButton("Cancel").disabled).toBe(false);
    expect(tags.scans()).toHaveLength(2);
    // It covers the page, so a click on its own padding isn't a click outside it.
    await click(autoTag());
    expect(findAutoTag()).not.toBeNull();
  });

  it("lists the tags with files to change by name, each collapsed, with a summary", async () => {
    await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();

    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 0/3 selected changes.");
    expect(Array.from(results().querySelectorAll(".autotag-table-head span")).map((node) => node.textContent)).toEqual([
      "",
      "Apply",
      "Tag / File",
      "Total matched",
      "To be changed"
    ]);
    expect(rowNames()).toEqual(["Beach", "Calm"]);
    expect(rowCells(row("Beach"))).toEqual(["Beach", "3", "2"]);
    expect(rowFiles("Beach")).toBeNull();
    expect(rowCheck("Beach").checked).toBe(false);
    expect(rowCheck("Beach").getAttribute("aria-label")).toBe("Apply Beach");
    expect(autoTagButton("Apply").disabled).toBe(true);

    await expand("Beach");
    expect(within(row("Beach")).getByRole("button", { name: "Collapse" }).textContent).toBe("expand_more");
    expect(fileNames("Beach")).toEqual(["beach a.mp4", "beach b.mp4"]);
    expect((rowFiles("Beach")!.querySelector(".autotag-file span") as HTMLElement).title).toBe("C:\\media\\beach a.mp4");
    await click(within(row("Beach")).getByRole("button", { name: "Collapse" }));
    expect(rowFiles("Beach")).toBeNull();
    expect(within(row("Beach")).getByRole("button", { name: "Expand" }).textContent).toBe("chevron_right");
  });

  it("lines each count up under its header: the header and every row share one column template", async () => {
    useStylesheet();
    await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    const head = results().querySelector(".autotag-table-head") as HTMLElement;
    const columns = getComputedStyle(head).gridTemplateColumns;
    // Both counts, the last two columns, take a fixed length rather than their own content's.
    expect(columns).toMatch(/ [\d.]+(px|rem) [\d.]+(px|rem)$/);
    for (const name of rowNames()) {
      expect(getComputedStyle(row(name).querySelector(".autotag-row-main") as HTMLElement).gridTemplateColumns).toBe(columns);
    }
  });

  it("shows each row under its tag's category's heading, two tags of one name each under its own, in name order within it", async () => {
    await mountTags({
      setup: (_server, fake) => {
        fake.model.tags.push(
          { id: "t-comedy-places", name: "Comedy", categoryId: "cat-places" },
          { id: "t-comedy-mood", name: "Comedy", categoryId: "cat-mood" }
        );
        fake.scan = {
          rows: ["t-comedy-mood", "t-calm", "t-comedy-places", "t-beach", "t-loose"].map((tagId, index) => ({
            tagId,
            totalMatchedCount: 1,
            wouldChangeCount: 1,
            files: [{ itemId: `item-c${index}`, fullPath: `C:\\media\\clip ${index}.mp4`, displayPath: `clip ${index}.mp4`, needsChange: true }]
          }))
        };
      }
    });
    await openEditor();
    await openAutoTag();
    await scan();

    /** The block under a category's heading, found by its name. */
    const group = (name: string) => within(results()).getByRole("heading", { name }).parentElement!;
    const groupRowNames = (name: string) =>
      Array.from(group(name).querySelectorAll<HTMLElement>(".autotag-result")).map((element) => rowCells(element)[0]!);
    // The categories come in the Tags tab's order, with Uncategorized last.
    expect(within(results()).getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Places", "Mood", "Uncategorized"]);
    expect(groupRowNames("Places")).toEqual(["Beach", "Comedy"]);
    expect(groupRowNames("Mood")).toEqual(["Calm", "Comedy"]);
    expect(groupRowNames("Uncategorized")).toEqual(["Loose"]);
    expect(within(group("Places")).getByRole("checkbox", { name: "Apply Comedy" })).not.toBe(within(group("Mood")).getByRole("checkbox", { name: "Apply Comedy" }));
  });

  it("a row's box selects its files, and shows when only some are selected", async () => {
    await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    await expand("Beach");

    await click(rowCheck("Beach"));
    expect(fileCheck("Beach", "beach a.mp4").checked).toBe(true);
    expect(fileCheck("Beach", "beach b.mp4").checked).toBe(true);
    expect(rowCheck("Beach").checked).toBe(true);
    expect(rowCheck("Beach").indeterminate).toBe(false);
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 2/3 selected changes.");
    expect(autoTagButton("Apply").disabled).toBe(false);
    expect(savePending()).toBe(false);

    await click(fileCheck("Beach", "beach b.mp4"));
    expect(rowCheck("Beach").checked).toBe(false);
    expect(rowCheck("Beach").indeterminate).toBe(true);
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 1/3 selected changes.");

    await click(rowCheck("Beach"));
    expect(rowCheck("Beach").checked).toBe(true);
    expect(rowCheck("Beach").indeterminate).toBe(false);
    await click(rowCheck("Beach"));
    expect(fileCheck("Beach", "beach a.mp4").checked).toBe(false);
    expect(autoTagButton("Apply").disabled).toBe(true);
  });

  it("View all matches shows files that have the tag checked and disabled, which are never sent", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    await expand("Beach");
    await click(fileCheck("Beach", "beach a.mp4"));

    await click(autoTagBox("View all matches"));
    expect(rowNames()).toEqual(["alps", "Beach", "Calm"]);
    expect(fileNames("Beach")).toEqual(["beach a.mp4", "beach b.mp4", "beach c.mp4"]);
    const tagged = fileCheck("Beach", "beach c.mp4");
    expect(tagged.checked).toBe(true);
    expect(tagged.disabled).toBe(true);
    expect(tagged.title).toBe("Already has this tag");
    expect(fileCheck("Beach", "beach b.mp4").disabled).toBe(false);
    // Two of Beach's three files show checked: the one selected and the one that has the tag.
    expect(rowCheck("Beach").indeterminate).toBe(true);
    // alps has nothing to change: its file shows checked, and so does its box, which can't change anything.
    expect(rowCheck("alps").checked).toBe(true);
    expect(rowCheck("alps").disabled).toBe(true);
    await expand("alps");
    expect(fileCheck("alps", "alps.mp4")).toMatchObject({ checked: true, disabled: true });
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 1/3 selected changes.");

    await click(fileCheck("Beach", "beach b.mp4"));
    expect(rowCheck("Beach").checked).toBe(true);
    await click(autoTagBox("View all matches"));
    expect(rowNames()).toEqual(["Beach", "Calm"]);
    expect(fileNames("Beach")).toEqual(["beach a.mp4", "beach b.mp4"]);
    // alps showed no files without View all, so it collapsed.
    await click(autoTagBox("View all matches"));
    expect(rowFiles("alps")).toBeNull();
    expect(rowFiles("Beach")).not.toBeNull();

    await click(autoTagButton("Apply"));
    expect(tags.saves()).toEqual([
      {
        path: "/api/autotag/apply",
        body: { assignments: [{ tagId: "t-beach", itemIds: ["item-1", "item-2"] }] }
      }
    ]);
  });

  it("Select all checks every file without its tag, and Apply sends them, keeps Auto Tag open, and shows them as tagged", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();

    await click(autoTagButton("Select all"));
    expect(rowCheck("Beach").checked).toBe(true);
    expect(rowCheck("Calm").checked).toBe(true);
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 3/3 selected changes.");
    await click(autoTagButton("Deselect all"));
    expect(rowCheck("Beach").checked).toBe(false);
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 0/3 selected changes.");
    expect(autoTagButton("Apply").disabled).toBe(true);

    await click(autoTagButton("Select all"));
    tags.holding = true;
    await click(autoTagButton("Apply"));
    // Before the server answers, the files show as having their tag, and nothing is left to change.
    expect(findAutoTag()).not.toBeNull();
    expect(isOpen()).toBe(true);
    expect(results().querySelector(".filter-hint")?.textContent).toBe("No rows to show.");
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 0/0 selected changes.");
    expect(autoTagButton("Apply").disabled).toBe(true);
    await click(autoTagBox("View all matches"));
    await expand("Beach");
    expect(fileCheck("Beach", "beach a.mp4")).toMatchObject({ checked: true, disabled: true });
    expect(rowCells(row("Beach"))).toEqual(["Beach", "3", "0"]);
    await tags.release();
    await expectSaved();
    expect(tags.saves()).toEqual([
      {
        path: "/api/autotag/apply",
        body: {
          assignments: [
            { tagId: "t-calm", itemIds: ["item-3"] },
            { tagId: "t-beach", itemIds: ["item-1", "item-2"] }
          ]
        }
      }
    ]);
  });

  it("Cancel clears the scan and closes; the X closes and keeps it; the Tags tab's Discard changes and Save leave it", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    await click(rowCheck("Calm"));

    await press(autoTagButton("Close"));
    expect(findAutoTag()).toBeNull();
    await click(chipButton("Calm", "Add"));
    await press(discardButton());
    expect(appDialogs()).toEqual([]);
    expect(tags.modelRequests()).toHaveLength(2);
    await openAutoTag();
    expect(rowCheck("Calm").checked).toBe(true);
    expect(autoTagStatus()).toBe("Scan complete: 3 matching tags, 6 matches, 1/3 selected changes.");
    expect(savePending()).toBe(false);

    await press(autoTagButton("Cancel"));
    expect(findAutoTag()).toBeNull();
    expect(appDialogs()).toEqual([]);
    expect(tags.saves()).toEqual([]);
    await openAutoTag();
    expect(autoTagStatus()).toBe("");
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
  });

  it("shows no rows when every match already has its tag, with the scan's summary in place of Scanning…", async () => {
    await mountTags({ setup: (_server, tags) => (tags.scan = { rows: [SCAN.rows[2]] }) });
    await openEditor();
    await openAutoTag();
    await scan();
    expect(results().querySelector(".filter-hint")?.textContent).toBe("No rows to show.");
    expect(autoTagStatus()).toBe("Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.");
    expect(progressShown()).toBe(false);

    await click(autoTagBox("View all matches"));
    expect(rowNames()).toEqual(["alps"]);
    expect(autoTagStatus()).toBe("Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.");
  });

  it("a failed scan shows its failure beside Scan Files, relaying it to the log, with the results as before any scan, until the next scan", async () => {
    const { tags } = await mountTags();
    await openEditor();
    await openAutoTag();
    await scan();
    await click(rowCheck("Beach"));
    expect(autoTagButton("Apply").disabled).toBe(false);

    tags.scanStatus = 500;
    await scan();
    expect(autoTagStatus()).toBe("Scan failed.");
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
    expect(autoTagButton("Apply").disabled).toBe(true);
    expect(progressShown()).toBe(false);
    expect(scanButton().disabled).toBe(false);
    expect(openNotices()).toEqual([]);
    await waitFor(() => expect(relayedLines("Scan")).toEqual([statusLogLine("Scan failed (HTTP 500).", { id: VIDEO_ITEM.id }, 1)]));

    tags.scanStatus = 200;
    await scan();
    expect(autoTagStatus()).toMatch(/^Scan complete: 3 matching tags/);
    expect(rowNames().length).toBeGreaterThan(0);
  });

  it("a scan that can't reach the server says so, and Cancel clears it", async () => {
    await mountTags({ setup: (fake) => fake.on("POST", "/api/autotag/scan", () => Promise.reject(new TypeError("NetworkError when attempting to fetch resource."))) });
    await openEditor();
    await openAutoTag();
    await scan();
    expect(autoTagStatus()).toBe("Scan failed: Couldn't reach the server.");
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
    expect(openNotices()).toEqual([]);

    await press(autoTagButton("Cancel"));
    await openAutoTag();
    expect(autoTagStatus()).toBe("");
  });

  it("a scan answered with a page that isn't JSON is an unexpected response, naming its content type only in the log", async () => {
    await mountTags({ setup: (fake) => fake.on("POST", "/api/autotag/scan", () => htmlPage()) });
    await openEditor();
    await openAutoTag();
    await scan();
    expect(autoTagStatus()).toBe("Scan failed: The server sent an unexpected response.");
    await waitFor(() =>
      expect(relayedLines("Scan")).toEqual([
        statusLogLine("Scan failed: The server sent an unexpected response (text/html).", { id: VIDEO_ITEM.id }, 1)
      ])
    );
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
  });

  it("a scan answered 401 shows only the pairing prompt, nothing in place or as a message, and logs it", async () => {
    const { server } = await mountTags({ setup: (_server, tags) => (tags.scanStatus = 401) });
    await openEditor();
    await openAutoTag();
    await scan();
    await waitFor(() => expect(pairingPrompt().style.display).toBe("flex"));
    expect(autoTagStatus()).toBe("");
    expect(results().querySelector(".autotag-empty")?.textContent).toBe("Scan to find files whose names contain a tag's name.");
    expect(openNotices()).toEqual([]);
    expect(relayedLines("Scan")).toEqual([]);
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/autotag/scan", { id: VIDEO_ITEM.id }, 1)));
  });
});

describe("storage", () => {
  it("adds only its expanded categories and Scan full library to the device's memory", async () => {
    await mountTags();
    await openEditor();
    await click(categoryToggle("Mood"));
    await click(chipButton("Calm", "Add"));
    await openAutoTag();
    await click(autoTagBox("Scan full library"));
    await scan();
    await click(rowCheck("Beach"));
    await click(autoTagButton("Apply"));
    await click(autoTagButton("Close"));
    await save();
    await expectSaved();

    // The panel and the Library tab remember their state on this device, which their own tests cover.
    expect(storageKeys(localStorage).filter((key) => !key.startsWith("rr_device."))).toEqual(["rr_clientId"]);
    expect(storageKeys(localStorage)).toContain("rr_device.tags.expandedCategories");
    expect(storageKeys(localStorage)).toContain("rr_device.tags.scanFullLibrary");
    expect(storageKeys(sessionStorage)).toEqual(["rr_sessionId"]);
  });
});

describe("controls kept in place", () => {
  // Added after the editor moved to a component. `app.js` rebuilt the Edit Tags body and the Auto Tag results on
  // each change, which dropped focus from the control just used; keeping it is intended.
  it("keeps the clicked chip, category, and Auto Tag controls while the editor changes", async () => {
    await mountTags();
    await openEditor();

    const add = chipButton("Calm", "Add");
    add.focus();
    await click(add);
    expect(chipState("Calm").pending).toBe("add");
    expect(chipButton("Calm", "Add")).toBe(add);
    expect(document.activeElement).toBe(add);
    const toggle = categoryToggle("Places");
    toggle.focus();
    await click(toggle);
    expect(categoryButton("Places", "Collapse category")).toBe(toggle);
    expect(document.activeElement).toBe(toggle);

    await openAutoTag();
    await scan();
    const expandButton = within(row("Beach")).getByRole("button", { name: "Expand" });
    expandButton.focus();
    await click(expandButton);
    expect(within(row("Beach")).getByRole("button", { name: "Collapse" })).toBe(expandButton);
    expect(document.activeElement).toBe(expandButton);
    const box = rowCheck("Beach");
    box.focus();
    await click(box);
    expect(rowCheck("Beach")).toBe(box);
    expect(document.activeElement).toBe(box);
  });
});

describe("server events", () => {
  it("a tag catalog change loads the tags again while it shows, and while it has changes keeps them, so a renamed tag shows its new name", async () => {
    const { page, tags } = await mountTags();
    await openEditor();
    expect(tags.modelRequests()).toHaveLength(1);

    tags.model.tags.push({ id: "t-snow", name: "Snow", categoryId: "cat-places" });
    page.stream().emit("tagCatalogChanged", 40, catalogEvent(tags));
    await waitFor(() => expect(chipNames("Places")).toEqual(["alps", "Beach", "Snow"]));
    expect(tags.modelRequests()).toHaveLength(2);

    await click(chipButton("Calm", "Add"));
    await dragCategory("People", -2);
    // Another device renames Calm to Quiet.
    tags.model.tags = tags.model.tags.map((tag) => (tag.id === "t-calm" ? { ...tag, name: "Quiet" } : tag));
    page.stream().emit("tagCatalogChanged", 41, catalogEvent(tags));
    await waitFor(() => expect(chipNames("Mood")).toEqual(["Quiet"]));
    expect(tags.modelRequests()).toHaveLength(3);
    expect(chipState("Quiet").pending).toBe("add");
    expect(categoryTitles()).toEqual(["People", "Places", "Mood", "Uncategorized"]);
    expect(savePending()).toBe(true);
    expect(openNotices()).toEqual([]);
  });

  it("a resync loads the tags again once while it shows, and a hidden tab loads nothing until it shows again", async () => {
    const { page, server, tags } = await mountTags();
    // The tab's own loads, which name the playing item; the catalog after a resync loads alone, with none.
    const tabLoads = () => tags.modelRequests().filter((body) => body.itemIds.length > 0);
    await openEditor();
    tags.model.tags.push({ id: "t-snow", name: "Snow", categoryId: "cat-places" });
    // The presets the resync reloads answer after the tab's load has landed, as over a slower network.
    const releasePresets = server.hold("GET", "/api/presets");
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    await waitFor(() => expect(chipNames("Places")).toEqual(["alps", "Beach", "Snow"]));
    releasePresets();
    await waitForEventLoad();
    // The resync loads the tab once, and the catalog after it, which the tab's load gave, loads nothing more.
    expect(tabLoads()).toHaveLength(2);
    expect(tags.modelRequests()).toHaveLength(2);

    await click(panelTab("Library"));
    page.stream().emit("tagCatalogChanged", 41, catalogEvent(tags));
    page.stream().emit("resyncRequired", 42, { reason: "gap" });
    await waitForEventLoad();
    expect(tabLoads()).toHaveLength(2);
    await click(panelTab("Tags"));
    expect(tabLoads()).toHaveLength(3);
  });

  it("drops a held add for a tag another device deleted while events were missed, once a resync brings the catalog", async () => {
    const { page, tags } = await mountTags();
    await openEditor();
    await click(chipButton("Calm", "Add"));
    expect(savePending()).toBe(true);
    tags.model.tags = tags.model.tags.filter((tag) => tag.id !== "t-calm");
    page.stream().emit("resyncRequired", 40, { reason: "gap" });
    await waitFor(() => expect(chipNames("Mood")).toEqual([]));
    expect(savePending()).toBe(false);
  });

  it("a load for an event that fails keeps the tags shown, says nothing, and logs one line with only its status", async () => {
    const { page, server, tags } = await mountTags();
    await openEditor();
    tags.modelStatus = 503;
    page.stream().emit("tagCatalogChanged", 40, catalogEvent(tags));
    await waitFor(() => expect(server.logLines()).toContain("tags=event-load-failed status=503"));
    await settle();
    expect(server.logLines().filter((line) => line.includes("event-load-failed"))).toEqual(["tags=event-load-failed status=503"]);
    expect(openNotices()).toEqual([]);
    expect(relayedLines("Tag")).toEqual([]);
    expect(categoryTitles()).toEqual(["Places", "Mood", "People", "Uncategorized"]);
  });
});

describe("Auto Tag's file rows", () => {
  const SHOW_BEACH_A = "/api/show-in-file-manager/item-1";

  function fileRow(tagName: string, displayPath: string): HTMLElement {
    return fileCheck(tagName, displayPath).closest<HTMLElement>(".autotag-file")!;
  }

  /** Right-clicks a file row and answers the menu it opens. */
  async function openFileMenu(tagName: string, displayPath: string): Promise<HTMLElement> {
    expect(rightClick(fileRow(tagName, displayPath))).toBe(false);
    await settle();
    const menu = contextMenuShown();
    if (!menu) {
      throw new Error("No menu opened.");
    }
    return menu;
  }

  /** Opens Auto Tag after a scan with Beach's files listed, with or without the server offering Show in File Manager. */
  async function showBeachFiles(options: { fileManager: boolean }): Promise<FakeServer> {
    const { server } = await mountTags({
      setup(fake) {
        if (options.fileManager) {
          fake.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, capabilities: ["api.showInFileManager"] }));
        }
        fake.on("POST", SHOW_BEACH_A, () => status(204));
      }
    });
    await openEditor();
    await openAutoTag();
    await scan();
    await expand("Beach");
    return server;
  }

  it("have a menu inside Auto Tag whose Copy path copies the file's path and Show in File Manager opens it, each saying so over Auto Tag", async () => {
    const writeText = stubClipboard();
    const server = await showBeachFiles({ fileManager: true });
    expect(fileRow("Beach", "beach a.mp4").classList.contains("menu-surface")).toBe(true);

    const menu = await openFileMenu("Beach", "beach a.mp4");
    expect(autoTag().contains(menu)).toBe(true);
    expect(menuLabels(menu)).toEqual(new Set(["Copy path", "Show in File Manager"]));
    expect(fileRow("Beach", "beach a.mp4").classList.contains("is-menu-target")).toBe(true);

    fireEvent.click(menuItemIn(menu, "Copy path"));
    await settle();
    expect(writeText.mock.calls).toEqual([["C:\\media\\beach a.mp4"]]);
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]));
    expect(autoTag().contains(document.getElementById("toasts"))).toBe(true);

    fireEvent.click(menuItemIn(await openFileMenu("Beach", "beach a.mp4"), "Show in File Manager"));
    await waitFor(() => expect(popupsShown()).toEqual(["Opened in the file manager. | beach a.mp4"]));
    expect(server.requests("POST", SHOW_BEACH_A)).toHaveLength(1);
    expect(findAutoTag()).not.toBeNull();
  });

  it("leave out Show in File Manager while the server doesn't list it", async () => {
    await showBeachFiles({ fileManager: false });
    expect(menuLabels(await openFileMenu("Beach", "beach b.mp4"))).toEqual(new Set(["Copy path"]));
  });

  it("copy from a hidden field inside Auto Tag without the Clipboard API, since the page outside it takes no focus", async () => {
    removeClipboard();
    const execCopy = stubExecCommand(true);
    await showBeachFiles({ fileManager: false });

    fireEvent.click(menuItemIn(await openFileMenu("Beach", "beach a.mp4"), "Copy path"));
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]));
    expect(execCopy.fields).toEqual([{ value: "C:\\media\\beach a.mp4", selected: "C:\\media\\beach a.mp4", parentId: "autotag", focused: true }]);
  });

  it("open their menu on a long press, which leaves the file's box as it was", async () => {
    await showBeachFiles({ fileManager: false });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await fingerPress(fileRow("Beach", "beach a.mp4"), 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy path"]));
    expect(fileCheck("Beach", "beach a.mp4").checked).toBe(false);
  });

  it("let a popup the mouse rests on inside Auto Tag run its time again once Auto Tag closes", async () => {
    stubClipboard();
    await showBeachFiles({ fileManager: false });
    const copyPath = menuItemIn(await openFileMenu("Beach", "beach a.mp4"), "Copy path");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(copyPath);
    await vi.advanceTimersByTimeAsync(0);
    expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]);

    document.querySelector("#toasts .toast")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]);

    fireEvent.click(autoTagButton("Close"));
    await vi.advanceTimersByTimeAsync(0);
    expect(findAutoTag()).toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(popupsShown()).toEqual([]);
  });

  it("leave the popups inside Auto Tag only while it is open", async () => {
    stubClipboard();
    await showBeachFiles({ fileManager: false });
    fireEvent.click(menuItemIn(await openFileMenu("Beach", "beach a.mp4"), "Copy path"));
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]));

    await press(autoTagButton("Close"));
    expect(findAutoTag()).toBeNull();
    expect(popupsShown()).toEqual(["Path copied. | beach a.mp4"]);
    expect(document.getElementById("toasts")!.parentElement!.classList.contains("player-col")).toBe(true);
  });
});

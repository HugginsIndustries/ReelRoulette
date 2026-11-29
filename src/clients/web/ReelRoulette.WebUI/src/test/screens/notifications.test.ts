// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { render } from "preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POPUP_SETTINGS_KEY, SHOW_SECONDS_KEY, type NotifyRequest, type PopupSettings } from "../../notifications/notifications";
import { HIDE_CONTROLS_KEY } from "../../playback/playerControls";
import type { AppServices } from "../../state/appServices";
import { RECONNECTING_DETAIL } from "../../state/lastingStates";
import {
  click,
  FakeServer,
  IPHONE_USER_AGENT,
  buttonIn,
  contextMenuShown,
  currentStyle,
  dialogWith,
  fingerPress,
  json,
  menuItemIn,
  menuLabels,
  mountPage,
  pageReady,
  pressKey,
  randomAnswer,
  resetPage,
  rightClick,
  setViewport,
  stubClipboard,
  stubCoarsePointer,
  stubFullscreenApi,
  stubLayoutSize,
  stubSafeAreaInsets,
  useStylesheet,
  flush,
  mountWithServices
} from "./pageHarness";

const VIDEO_ITEM = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  displayName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

/** Keeps popup settings on this device, as the Settings tab does, before the page reads them. */
function keepSettings(settings: Partial<Omit<PopupSettings, "kinds">> & { kinds?: Partial<PopupSettings["kinds"]> }): void {
  localStorage.setItem(`rr_device.${POPUP_SETTINGS_KEY}`, JSON.stringify(settings));
}

function useFakeClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
}

async function wait(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}


async function notify(services: AppServices, request: NotifyRequest): Promise<void> {
  services.notifications.notify(request);
  await flush();
}

/** Takes the page away as a reload does, leaving this device's storage for the page that mounts next. */
function unmountPage(): void {
  for (const root of document.querySelectorAll<HTMLElement>("#app")) {
    render(null, root);
    root.remove();
  }
}

function stage(): HTMLElement {
  return document.getElementById("fullscreen-stage")!;
}

function playerColumn(): HTMLElement {
  return stage().querySelector<HTMLElement>("main.player-col")!;
}

function mediaArea(): HTMLElement {
  return document.getElementById("media-container")!;
}

function host(): HTMLElement {
  return document.getElementById("toasts")!;
}

/** The popups showing, oldest first, leaving out those fading as they close. */
function toasts(): HTMLElement[] {
  return [...host().querySelectorAll<HTMLElement>(".toast:not(.is-leaving)")];
}

function toastTexts(): string[] {
  return toasts().map((toast) => toast.querySelector(".toast-text > div")!.textContent ?? "");
}

function dismissButton(toast: HTMLElement): HTMLButtonElement {
  return within(toast).getByRole("button", { name: "Dismiss" }) as HTMLButtonElement;
}

function bell(): HTMLButtonElement {
  return document.getElementById("notify-btn") as HTMLButtonElement;
}

function badge(): HTMLElement {
  return bell().querySelector<HTMLElement>(".notify-badge")!;
}

function list(): HTMLElement {
  return document.getElementById("notify-list")!;
}

function listTitle(): HTMLElement {
  return list().querySelector("h2")!;
}

function listButton(name: "Clear" | "Close"): HTMLButtonElement {
  return within(list()).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
}

function part(name: "now" | "recent"): HTMLElement {
  return list().querySelector<HTMLElement>(`[data-part="${name}"]`)!;
}

interface Row {
  text: string;
  time: string;
  detail: string | null;
  classes: string[];
}

function rows(name: "now" | "recent"): Row[] {
  return [...part(name).querySelectorAll<HTMLElement>(".notify-entry")].map((row) => ({
    text: row.querySelector(".notify-text")!.textContent ?? "",
    time: row.querySelector(".notify-time")!.textContent ?? "",
    detail: row.querySelector(".notify-detail")?.textContent ?? null,
    // The classes that show a state, leaving out the row's own and the one every surface with a menu has.
    classes: [...row.classList].filter((name) => name !== "notify-entry" && name !== "menu-surface")
  }));
}

function emptyText(): HTMLElement {
  return list().querySelector<HTMLElement>(".notify-empty")!;
}

function pointer(type: "pointerenter" | "pointerleave" | "pointerdown", target: Element, init: PointerEventInit): void {
  target.dispatchEvent(new PointerEvent(type, { bubbles: type === "pointerdown", ...init }));
}

function windowPointer(type: "pointermove" | "pointerup" | "pointercancel", clientX: number): void {
  window.dispatchEvent(new PointerEvent(type, { pointerType: "touch", clientX }));
}

/** Whether a computed style makes a stacking context, which would keep the popups under the overlay panel. */
function stacks(style: CSSStyleDeclaration): boolean {
  const value = (name: string) => style.getPropertyValue(name).trim();
  return (
    !["", "auto"].includes(value("z-index")) ||
    !["", "none"].includes(value("contain")) ||
    !["", "normal"].includes(value("container-type")) ||
    !["", "none"].includes(value("container")) ||
    !["", "auto"].includes(value("isolation"))
  );
}

function orange(): string {
  return currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim();
}

beforeEach(() => {
  resetPage();
});


describe("the main page", () => {
  it("has no status line, and no diagnostics line, on a mobile browser too", async () => {
    resetPage(IPHONE_USER_AGENT);
    const server = new FakeServer();
    mountPage({ server });
    await pageReady(server);

    expect(document.getElementById("status")).toBeNull();
    expect(document.querySelector(".status, .status-bottom")).toBeNull();
    expect(document.getElementById("mobile-diagnostics")).toBeNull();
    expect(document.body.textContent).not.toContain("Diagnostics:");
  });
});

describe("popups", () => {
  it("show a card with the message, its second line, and Dismiss, which closes it, taking no focus", async () => {
    useFakeClock();
    useStylesheet();
    const services = await mountWithServices();
    const play = document.getElementById("play-btn")!;
    play.focus();

    await notify(services, { kind: "actions", text: "Added to favorites", detail: "holiday clip.mp4" });
    const [toast] = toasts();
    expect(toast).toBeDefined();
    expect(toast!.querySelector(".toast-text > div")!.textContent).toBe("Added to favorites");
    expect(toast!.querySelector(".toast-detail")!.textContent).toBe("holiday clip.mp4");
    expect(toast!.classList.contains("is-warning")).toBe(false);
    expect(document.activeElement).toBe(play);
    // Beside the player, which clips what it holds, in the player column.
    expect(host().parentElement).toBe(playerColumn());
    expect(mediaArea().parentElement).toBe(playerColumn());
    expect(currentStyle(host()).pointerEvents).toBe("none");
    expect(currentStyle(toast!).pointerEvents).toBe("auto");
    expect(currentStyle(toast!).touchAction).toBe("pan-y");

    // One with no second line has none.
    await notify(services, { kind: "connection", text: "Library browse failed: Couldn't reach the server. Showing the tiles already loaded." });
    const browse = toasts().at(-1)!;
    expect(browse.querySelector(".toast-detail")).toBeNull();
    expect(document.activeElement).toBe(play);

    fireEvent.click(dismissButton(toast!));
    await flush();
    expect(toast!.classList.contains("is-leaving")).toBe(true);
    expect(toastTexts()).toEqual(["Library browse failed: Couldn't reach the server. Showing the tiles already loaded."]);
    await wait(200);
    expect(toast!.isConnected).toBe(false);
  });

  it("show at most three, newest nearest the edge, and the cap closes the oldest that isn't a warning", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "refresh", text: "Library refresh failed", warning: true, key: "refresh" });
    for (const text of ["First", "Second", "Third"]) {
      await notify(services, { kind: "actions", text });
    }
    expect(toastTexts()).toEqual(["Library refresh failed", "Second", "Third"]);
    expect(toasts()[0]!.classList.contains("is-warning")).toBe(true);

    await notify(services, { kind: "refresh", text: "Second warning", warning: true, key: "w2" });
    await notify(services, { kind: "refresh", text: "Third warning", warning: true, key: "w3" });
    expect(toastTexts()).toEqual(["Library refresh failed", "Second warning", "Third warning"]);
    expect(badge().hidden).toBe(true);

    // While three warnings show, a new popup goes to the list only, and the bell counts it.
    await notify(services, { kind: "actions", text: "Added to favorites" });
    expect(toastTexts()).toEqual(["Library refresh failed", "Second warning", "Third warning"]);
    expect(services.notifications.entries.value[0]!.text).toBe("Added to favorites");
    expect(badge().hidden).toBe(false);
    expect(badge().textContent).toBe("1");
  });

  it("replace the one showing with the same key in its place, starting its time over", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "skips", text: "Skipped a missing file.", detail: "one.mp4", key: "skip" });
    await notify(services, { kind: "actions", text: "Filters applied." });
    const first = toasts()[0]!;
    await wait(4000);

    await notify(services, { kind: "skips", text: "Skipped a file this browser can't play.", detail: "two.mp4", key: "skip" });
    expect(toastTexts()).toEqual(["Skipped a file this browser can't play.", "Filters applied."]);
    expect(toasts()[0]).toBe(first);
    expect(first.querySelector(".toast-detail")!.textContent).toBe("two.mp4");

    await wait(4000);
    expect(toastTexts()).toEqual(["Skipped a file this browser can't play."]);
    await wait(1000);
    expect(toasts()).toEqual([]);
  });

  it("keep a warning until it is closed", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "refresh", text: "Library refresh failed", detail: "Source unavailable.", warning: true });
    await wait(10 * 60_000);
    expect(toastTexts()).toEqual(["Library refresh failed"]);

    fireEvent.click(dismissButton(toasts()[0]!));
    await wait(200);
    expect(host().childElementCount).toBe(0);
  });

  it("pause while a mouse or pen points at one, and not for a touch", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Paired." });
    const toast = toasts()[0]!;
    await wait(2000);

    pointer("pointerenter", toast, { pointerType: "mouse" });
    await wait(20_000);
    expect(toasts()).toEqual([toast]);
    pointer("pointerleave", toast, { pointerType: "mouse" });
    // The 3 seconds it had left when the mouse came.
    await wait(2900);
    expect(toasts()).toEqual([toast]);
    await wait(200);
    expect(toasts()).toEqual([]);

    await notify(services, { kind: "actions", text: "Paired with a pen." });
    const penned = toasts()[0]!;
    await wait(4500);
    pointer("pointerenter", penned, { pointerType: "pen" });
    await wait(10_000);
    expect(toasts()).toEqual([penned]);
    pointer("pointerleave", penned, { pointerType: "pen" });
    // A popup paused near its end keeps a little time, so it doesn't close the moment the pointer leaves.
    await wait(700);
    expect(toasts()).toEqual([penned]);
    await wait(200);
    expect(toasts()).toEqual([]);

    await notify(services, { kind: "actions", text: "Touched." });
    const touched = toasts()[0]!;
    pointer("pointerenter", touched, { pointerType: "touch" });
    await wait(5000);
    expect(toasts()).toEqual([]);
  });

  it("close on a swipe to either side past 64 px on a touch screen, and snap back on a shorter one", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    const toast = toasts()[0]!;

    pointer("pointerdown", toast, { pointerType: "touch", clientX: 100 });
    windowPointer("pointermove", 150);
    expect(toast.style.transform).toBe("translateX(50px)");
    windowPointer("pointerup", 150);
    await flush();
    expect(toasts()).toEqual([toast]);
    expect(toast.style.transform).toBe("");
    expect(toast.style.opacity).toBe("");

    // A mouse drag and a press on Dismiss don't swipe.
    pointer("pointerdown", toast, { pointerType: "mouse", clientX: 100 });
    windowPointer("pointermove", 300);
    windowPointer("pointerup", 300);
    pointer("pointerdown", dismissButton(toast), { pointerType: "touch", clientX: 100 });
    windowPointer("pointermove", 300);
    windowPointer("pointerup", 300);
    await flush();
    expect(toasts()).toEqual([toast]);
    expect(toast.style.transform).toBe("");

    pointer("pointerdown", toast, { pointerType: "touch", clientX: 300 });
    windowPointer("pointermove", 200);
    windowPointer("pointermove", 100);
    windowPointer("pointercancel", 100);
    await flush();
    expect(toasts()).toEqual([]);
    await flush();
    expect(toast.isConnected).toBe(false);
  });

  it("don't pop up while the list is open, where a popup showing with a new message's key closes and the list shows the message", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "refresh", text: "Library refresh failed", warning: true, key: "refresh" });
    await notify(services, { kind: "actions", text: "Filters applied." });

    await click(bell());
    await notify(services, { kind: "refresh", text: "Library refresh finished", detail: "Added 2", key: "refresh" });
    await notify(services, { kind: "devices", text: "Blacklisted on another device" });
    expect(toastTexts()).toEqual(["Filters applied."]);
    expect(rows("recent").slice(0, 2).map((row) => row.text)).toEqual(["Blacklisted on another device", "Library refresh finished"]);
    expect(badge().hidden).toBe(true);
  });
});

describe("popups' placement", () => {
  it("at the bottom, sit 12 px up, rising above the player's controls while those show, unless the overlay panel covers the player", async () => {
    useStylesheet();
    await mountWithServices();
    expect(host().dataset.pos).toBe("bottom-center");
    expect(mediaArea().classList.contains("controls-visible")).toBe(true);
    expect(currentStyle(host()).bottom).toBe("112px");

    mediaArea().classList.remove("controls-visible");
    expect(currentStyle(host()).bottom).toBe("12px");
    mediaArea().classList.add("controls-visible");

    setViewport({ width: 700, height: 800 });
    await flush();
    await click(document.getElementById("panel-btn")!);
    expect(stage().dataset.panelMode).toBe("overlay");
    expect(stage().classList.contains("covers-player")).toBe(true);
    expect(currentStyle(host()).bottom).toBe("12px");

    await click(document.getElementById("panel-close-btn")!);
    expect(stage().classList.contains("covers-player")).toBe(false);
    expect(currentStyle(host()).bottom).toBe("112px");
  });

  it("at the bottom on a phone on its side, rise above the controls clear of the home indicator, outside pseudo-fullscreen", async () => {
    resetPage(IPHONE_USER_AGENT);
    useStylesheet();
    stubFullscreenApi();
    stubSafeAreaInsets({ bottom: 21 });
    stubCoarsePointer();
    setViewport({ width: 844, height: 390 });
    await mountWithServices();
    expect(document.body.classList.contains("short-screen")).toBe(true);
    expect(currentStyle(host()).bottom).toBe("calc(112px + 21px)");

    await click(document.getElementById("fullscreen-btn")!);
    expect(stage().classList.contains("fullscreen-pseudo")).toBe(true);
    expect(currentStyle(host()).bottom).toBe("112px");
  });

  it("at the top, start 64 px down, below the indicator on a player narrower than 600 px", async () => {
    keepSettings({ position: "top-center" });
    useStylesheet();
    stubLayoutSize(800);
    await mountWithServices();
    expect(host().dataset.pos).toBe("top-center");
    expect(playerColumn().classList.contains("is-narrow")).toBe(false);
    expect(currentStyle(host()).top).toBe("64px");
    expect(currentStyle(host()).flexDirection).toBe("column-reverse");

    stubLayoutSize(599);
    setViewport({ width: 900, height: 768 });
    await flush();
    expect(playerColumn().classList.contains("is-narrow")).toBe(true);
    expect(currentStyle(host()).top).toBe("104px");
  });

  it("line up by the position's side, and the newest sits nearest its edge", async () => {
    const expected: Record<string, [string, string]> = {
      "bottom-center": ["center", "column"],
      "bottom-left": ["flex-start", "column"],
      "bottom-right": ["flex-end", "column"],
      "top-center": ["center", "column-reverse"],
      "top-left": ["flex-start", "column-reverse"],
      "top-right": ["flex-end", "column-reverse"]
    };
    for (const [position, [align, direction]] of Object.entries(expected)) {
      resetPage();
      keepSettings({ position: position as PopupSettings["position"] });
      useStylesheet();
      await mountWithServices();
      const style = currentStyle(host());
      expect([host().dataset.pos, style.alignItems, style.flexDirection]).toEqual([position, align, direction]);
    }
  });

  it("show over the overlay panel, with no stacking context between them, and the list sits inside the stage", async () => {
    useStylesheet();
    setViewport({ width: 700, height: 800 });
    await mountWithServices();
    await click(document.getElementById("panel-btn")!);

    const panelLayer = Number(currentStyle(document.getElementById("panel")!).zIndex);
    expect(panelLayer).toBe(1000);
    expect(Number(currentStyle(host()).zIndex)).toBe(1200);
    expect(Number(currentStyle(host()).zIndex)).toBeGreaterThan(panelLayer);
    expect(currentStyle(playerColumn()).position).toBe("relative");
    expect(currentStyle(playerColumn()).overflow).toBe("hidden");
    expect(stacks(currentStyle(playerColumn()))).toBe(false);
    expect(stacks(currentStyle(stage()))).toBe(false);

    expect(list().parentElement).toBe(stage());
    expect(list().tagName).toBe("SECTION");
    expect(currentStyle(list()).position).toBe("fixed");
    expect(currentStyle(list()).zIndex).toBe("1500");
  });

  it("take no motion under reduced motion", async () => {
    useStylesheet();
    await mountWithServices();
    const reduced = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .filter((rule): rule is CSSMediaRule => (rule as CSSMediaRule).media?.mediaText.includes("prefers-reduced-motion"))
      .flatMap((rule) => Array.from(rule.cssRules) as CSSStyleRule[]);
    const rule = reduced.find((candidate) => candidate.selectorText === ".toast, .toasts");
    expect([rule?.style.animation, rule?.style.transition]).toEqual(["none", "none"]);
  });
});

describe("the bell", () => {
  it("sits 12 px in from the player's left, with its name and a badge that counts what didn't pop up", async () => {
    keepSettings({ popups: false });
    useStylesheet();
    const services = await mountWithServices();

    expect(currentStyle(bell()).left).toBe("12px");
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
    expect(bell().title).toBe("Notifications");
    expect(bell().classList.contains("is-open")).toBe(false);
    expect(badge().hidden).toBe(true);

    await notify(services, { kind: "actions", text: "Paired." });
    expect(badge().hidden).toBe(false);
    expect(badge().textContent).toBe("1");
    // Over the bell's top right corner, its ring ending 2 px inside the bell's right edge, which Chrome on Android would
    // otherwise clip.
    const placed = currentStyle(badge());
    expect([placed.position, placed.top, placed.right]).toEqual(["absolute", "4px", "4px"]);
    expect(placed.boxShadow).toMatch(/^0 0 0 2px /);
    expect(bell().getAttribute("aria-label")).toBe("Notifications, 1 unread");
    expect(bell().title).toBe("Notifications, 1 unread");

    for (let i = 0; i < 9; i++) {
      services.notifications.notify({ kind: "actions", text: `Message ${i}` });
    }
    await flush();
    expect(badge().textContent).toBe("9+");
    expect(bell().getAttribute("aria-label")).toBe("Notifications, 10 unread");

    await click(bell());
    expect(badge().hidden).toBe(true);
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
  });

  it("toggles the list, orange while it is open, and starts no random pick with nothing playing", async () => {
    useStylesheet();
    const server = new FakeServer();
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    await mountWithServices(server);

    await click(bell());
    expect(list().hidden).toBe(false);
    expect(bell().classList.contains("is-open")).toBe(true);
    expect(currentStyle(bell()).color).toBe(orange());

    await click(bell());
    expect(list().hidden).toBe(true);
    expect(bell().classList.contains("is-open")).toBe(false);
    expect(currentStyle(bell()).color).not.toBe(orange());
    expect(server.requests("POST", "/api/random")).toEqual([]);
  });

  it("is orange while it has unread notifications, as while its list is open, and not otherwise", async () => {
    keepSettings({ popups: false });
    useStylesheet();
    const services = await mountWithServices();
    expect(currentStyle(bell()).color).not.toBe(orange());

    await notify(services, { kind: "actions", text: "Paired." });
    expect(bell().classList.contains("has-unread")).toBe(true);
    expect(currentStyle(bell()).color).toBe(orange());

    // Opening the list reads them, and it stays orange while the list is open.
    await click(bell());
    expect(badge().hidden).toBe(true);
    expect(bell().classList.contains("has-unread")).toBe(false);
    expect(currentStyle(bell()).color).toBe(orange());

    await click(bell());
    expect(currentStyle(bell()).color).not.toBe(orange());
  });

  it("keeps the player's controls shown while the list is open, with Hide player controls on On click/tap", async () => {
    // On click/tap, so a click on the player hides them.
    localStorage.setItem(`rr_device.${HIDE_CONTROLS_KEY}`, JSON.stringify("click"));
    const server = new FakeServer();
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    const services = await mountWithServices(server);
    await click(document.getElementById("empty-state")!);
    await waitFor(() => expect(services.store.current.value).not.toBeNull());

    await click(mediaArea());
    expect(mediaArea().classList.contains("controls-visible")).toBe(false);
    services.notifications.openList();
    await flush();
    expect(mediaArea().classList.contains("controls-visible")).toBe(true);
    services.notifications.closeList();
    await flush();
    expect(mediaArea().classList.contains("controls-visible")).toBe(false);
  });
});

describe("the list", () => {
  it("shows each active lasting state under Now with its full text and second line", async () => {
    const services = await mountWithServices();
    const { store } = services;
    await click(bell());
    expect(part("now").hidden).toBe(true);
    expect(part("recent").querySelector(".notify-group-title")!.hasAttribute("hidden")).toBe(true);
    expect(emptyText().hidden).toBe(false);
    expect(emptyText().textContent).toBe("No notifications yet.");

    store.reconnecting.value = true;
    store.compatibilityBlocked.value = true;
    store.compatibilityMessage.value = "Server API 3 is newer than this page supports (API 2).";
    store.libraryState.value = "missing";
    store.libraryMessage.value = "The library file is missing.";
    store.settingsMessage.value = "The server couldn't read core-settings.json.";
    store.refreshProgress.value = { stage: "Scanning durations", percent: 42, line: "17 of 40 videos" };
    await flush();

    expect(part("now").hidden).toBe(false);
    expect(emptyText().hidden).toBe(true);
    expect(rows("now")).toEqual([
      { text: "Reconnecting…", time: "", detail: RECONNECTING_DETAIL, classes: [] },
      { text: "Server not compatible", time: "", detail: "Server API 3 is newer than this page supports (API 2).", classes: ["is-warning"] },
      { text: "Running without a library", time: "", detail: "The library file is missing.", classes: ["is-warning"] },
      { text: "Running with default settings", time: "", detail: "The server couldn't read core-settings.json.", classes: ["is-warning"] },
      { text: "Library refresh: Scanning durations (42%)", time: "", detail: "17 of 40 videos", classes: [] }
    ]);

    store.reconnecting.value = false;
    store.compatibilityBlocked.value = false;
    store.libraryState.value = "ready";
    store.settingsMessage.value = null;
    store.refreshProgress.value = null;
    await flush();
    expect(part("now").hidden).toBe(true);
    expect(emptyText().hidden).toBe(false);
  });

  it("lists the update notice under Now, before Server not compatible, and only its row's tap reloads the page", async () => {
    const reloadPage = vi.fn<() => void>();
    const { store } = await mountWithServices(new FakeServer(), { reloadPage });
    store.differentBuild.value = true;
    store.compatibilityBlocked.value = true;
    store.compatibilityMessage.value = "Server API 3 is newer than this page supports (API 2).";
    await click(bell());
    expect(rows("now")).toEqual([
      { text: "ReelRoulette updated · Tap to reload", time: "", detail: "The server has a newer version. Reloading the page loads it.", classes: ["is-action"] },
      { text: "Server not compatible", time: "", detail: "Server API 3 is newer than this page supports (API 2).", classes: ["is-warning"] }
    ]);

    await click(within(part("now")).getByText("Server not compatible"));
    expect(reloadPage).not.toHaveBeenCalled();
    await click(within(part("now")).getByText("ReelRoulette updated · Tap to reload"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("asks Discard changes? before the update notice's row reloads the page while the Filter tab holds unsaved changes", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = new FakeServer();
    server.on("GET", "/api/sources", () => json([]));
    server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await click(screen.getByRole("button", { name: "Open panel" }));
    await click(screen.getByRole("tab", { name: "Filter" }));
    await click(screen.getByLabelText("Only never played"));
    store.differentBuild.value = true;
    await click(bell());
    const notice = () => within(part("now")).getByText("ReelRoulette updated · Tap to reload");

    await click(notice());
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect([reloadPage.mock.calls.length, (screen.getByLabelText("Only never played") as HTMLInputElement).checked]).toEqual([0, true]);
    await click(notice());
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("shows Recent newest first with today's times as HH:MM in 24-hour time, and marks what didn't pop up", async () => {
    useFakeClock();
    vi.setSystemTime(new Date(2026, 9, 13, 14, 5, 0));
    keepSettings({ kinds: { devices: false } });
    const services = await mountWithServices();
    await notify(services, { kind: "devices", text: "Blacklisted on another device", detail: "holiday clip.mp4" });
    await wait(3 * 60_000 + 7_000);
    await notify(services, { kind: "actions", text: "Filters applied." });
    expect(badge().textContent).toBe("1");

    await click(bell());
    expect(part("recent").querySelector(".notify-group-title")!.hasAttribute("hidden")).toBe(false);
    expect(rows("recent")).toEqual([
      { text: "Filters applied.", time: "14:08", detail: null, classes: [] },
      { text: "Blacklisted on another device", time: "14:05", detail: "holiday clip.mp4", classes: ["is-unread"] }
    ]);
    expect(emptyText().hidden).toBe(true);

    // Once seen, it is no longer marked.
    await click(bell());
    await click(bell());
    expect(rows("recent").map((row) => row.classes)).toEqual([[], []]);
  });

  it("dates a message from another day as MM-DD HH:MM, from the list's next render after midnight", async () => {
    useFakeClock();
    vi.setSystemTime(new Date(2026, 9, 13, 23, 58, 30));
    keepSettings({ popups: false });
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    await click(bell());
    expect(rows("recent").map((row) => row.time)).toEqual(["23:58"]);

    await wait(2 * 60_000);
    await notify(services, { kind: "actions", text: "Paired." });
    expect(rows("recent").map((row) => row.time)).toEqual(["00:00", "10-13 23:58"]);
  });

  it("adds seconds to today's and another day's times with Show seconds on", async () => {
    useFakeClock();
    vi.setSystemTime(new Date(2026, 9, 13, 23, 58, 30));
    localStorage.setItem(`rr_device.${SHOW_SECONDS_KEY}`, "true");
    keepSettings({ popups: false });
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    await wait(2 * 60_000 + 5_000);
    await notify(services, { kind: "actions", text: "Paired." });

    await click(bell());
    expect(rows("recent").map((row) => row.time)).toEqual(["00:00:35", "10-13 23:58:30"]);
  });

  it("keeps every in-app notice, unmarked, as an error, and the bell doesn't count it", async () => {
    useFakeClock();
    vi.setSystemTime(new Date(2026, 9, 13, 9, 4, 0));
    const services = await mountWithServices();
    void services.dialogs.notice("Saving presets failed.");
    await flush();
    fireEvent.click(within(document.querySelector("dialog.app-dialog") as HTMLElement).getByRole("button", { name: "OK" }));
    await flush();
    expect(badge().hidden).toBe(true);
    expect(toasts()).toEqual([]);

    await click(bell());
    expect(rows("recent")).toEqual([{ text: "Saving presets failed.", time: "09:04", detail: null, classes: ["is-error"] }]);
  });

  it("keeps the last 50 messages, and Clear empties it", async () => {
    keepSettings({ popups: false });
    const services = await mountWithServices();
    for (let i = 0; i < 55; i++) {
      services.notifications.notify({ kind: "actions", text: `Message ${i}` });
    }
    await flush();

    await click(bell());
    const recent = rows("recent");
    expect(recent.length).toBe(50);
    expect([recent[0]!.text, recent[49]!.text]).toEqual(["Message 54", "Message 5"]);
    expect(listButton("Clear").disabled).toBe(false);

    await click(listButton("Clear"));
    expect(rows("recent")).toEqual([]);
    expect(emptyText().hidden).toBe(false);
    expect(listButton("Clear").disabled).toBe(true);
    expect(list().hidden).toBe(false);
  });

  it("keeps Recent on this device through a reload, with each message's time and mark, and the badge counts what didn't pop up", async () => {
    useFakeClock();
    vi.setSystemTime(new Date(2026, 9, 13, 14, 5, 0));
    keepSettings({ kinds: { devices: false } });
    const first = await mountWithServices();
    await notify(first, { kind: "devices", text: "Blacklisted on another device", detail: "holiday clip.mp4" });
    await wait(3 * 60_000);
    await notify(first, { kind: "actions", text: "Filters applied." });
    unmountPage();

    await mountWithServices();
    expect(badge().textContent).toBe("1");
    await click(bell());
    expect(rows("recent")).toEqual([
      { text: "Filters applied.", time: "14:08", detail: null, classes: [] },
      { text: "Blacklisted on another device", time: "14:05", detail: "holiday clip.mp4", classes: ["is-unread"] }
    ]);
    unmountPage();

    // Seen once, it is neither marked nor counted after the next reload.
    await mountWithServices();
    expect(badge().hidden).toBe(true);
    await click(bell());
    expect(rows("recent").map((row) => row.classes)).toEqual([[], []]);
  });

  it("keeps what Dismiss and Clear take out of Recent out after a reload", async () => {
    keepSettings({ popups: false });
    const first = await mountWithServices();
    for (const text of ["One", "Two", "Three"]) {
      await notify(first, { kind: "actions", text });
    }
    await click(bell());
    await pick(await openMenuOn(entryRow("Two")), "Dismiss");
    unmountPage();

    await mountWithServices();
    await click(bell());
    expect(rows("recent").map((row) => row.text)).toEqual(["Three", "One"]);
    await click(listButton("Clear"));
    unmountPage();

    await mountWithServices();
    await click(bell());
    expect(rows("recent")).toEqual([]);
    expect(emptyText().hidden).toBe(false);
  });

  it("closes on its Close, the bell, and Escape, which it keeps from the browser, leaving focus on the page", async () => {
    await mountWithServices();
    expect(listTitle().textContent).toBe("Notifications");
    expect(list().hidden).toBe(true);

    await click(bell());
    await click(listButton("Close"));
    expect(list().hidden).toBe(true);

    await click(bell());
    await click(bell());
    expect(list().hidden).toBe(true);

    await click(bell());
    const allowed = await pressKey(listButton("Close"), "Escape");
    expect(allowed).toBe(false);
    expect(list().hidden).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });

  it("takes Escape before the stage, so the panel stays open, but not while an in-app dialog is open", async () => {
    const services = await mountWithServices();
    await click(document.getElementById("panel-btn")!);
    expect(services.panel.isOpen.value).toBe(true);

    await click(bell());
    expect(list().hidden).toBe(false);
    await pressKey(listButton("Close"), "Escape");
    expect(list().hidden).toBe(true);
    expect(services.panel.isOpen.value).toBe(true);

    void services.dialogs.notice("Saving presets failed.");
    services.notifications.openList();
    await flush();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();
    expect(list().hidden).toBe(false);
  });

  it("leaves focus on the page however it closes, rather than on a control it hides", async () => {
    const services = await mountWithServices();
    const settingsButton = () => list().querySelector<HTMLElement>('[data-act="settings"]')!;
    const closes: [string, () => Promise<unknown>][] = [
      ["Close", () => click(listButton("Close"))],
      ["the bell", () => click(bell())],
      ["Escape", () => pressKey(listButton("Close"), "Escape")],
      [
        "a press outside",
        async () => {
          fireEvent.pointerDown(mediaArea());
          await flush();
        }
      ],
      ["the panel opening", () => click(document.getElementById("panel-btn")!)],
      ["Notification settings", () => click(settingsButton())]
    ];
    for (const [name, close] of closes) {
      await services.panel.close();
      await click(bell());
      // A tap on a button, as on an iPad, leaves focus where it was.
      listButton("Close").focus();
      await close();
      expect([list().hidden, document.activeElement], name).toEqual([true, document.body]);
    }
  });

  it("closes on a press outside it and when the panel opens, leaving focus where it was", async () => {
    await mountWithServices();
    await click(bell());
    fireEvent.pointerDown(listTitle());
    fireEvent.pointerDown(bell());
    await flush();
    expect(list().hidden).toBe(false);

    const play = document.getElementById("play-btn")!;
    play.focus();
    fireEvent.pointerDown(mediaArea());
    await flush();
    expect(list().hidden).toBe(true);
    expect(document.activeElement).toBe(play);

    await click(bell());
    await click(document.getElementById("panel-btn")!);
    expect(list().hidden).toBe(true);
    expect(bell().classList.contains("is-open")).toBe(false);
    expect(document.activeElement).toBe(play);
  });

  it("opens under the bell, lined up with its left edge in the window's left half and its right edge in the right half", async () => {
    await mountWithServices();
    let rect = new DOMRect(12, 12, 44, 44);
    bell().getBoundingClientRect = () => rect;

    await click(bell());
    expect([list().style.left, list().style.top, list().style.maxHeight]).toEqual(["12px", "62px", `${768 - 56 - 18}px`]);
    await click(bell());

    // 380 px wide, ending at the bell's right edge.
    rect = new DOMRect(900, 12, 44, 44);
    await click(bell());
    expect(list().style.left).toBe(`${944 - 380}px`);

    // Kept 8 px from the window's edge, and placed again as the window resizes.
    rect = new DOMRect(980, 40, 44, 44);
    setViewport({ width: 1024, height: 300 });
    await flush();
    expect([list().style.left, list().style.top, list().style.maxHeight]).toEqual([`${1024 - 380 - 8}px`, "90px", "220px"]);
  });
});

describe("the popup settings", () => {
  it("start on for every kind, at the bottom center, in fullscreen too, for 5 seconds", async () => {
    useFakeClock();
    stubFullscreenApi();
    const services = await mountWithServices();
    expect(services.notifications.settings.value).toEqual({
      popups: true,
      kinds: { actions: true, devices: true, refresh: true, skips: true, connection: true },
      position: "bottom-center",
      fullscreen: true,
      seconds: 5
    });
    expect(host().dataset.pos).toBe("bottom-center");

    for (const kind of ["actions", "devices", "refresh", "skips", "connection"] as const) {
      await notify(services, { kind, text: `A ${kind} message` });
      expect(toastTexts()).toContain(`A ${kind} message`);
      await click(dismissButton(toasts()[0]!));
    }

    await click(document.getElementById("fullscreen-btn")!);
    expect(services.fullscreen.active.value).toBe(true);
    await notify(services, { kind: "actions", text: "Filters applied." });
    expect(toastTexts()).toEqual(["Filters applied."]);
    await wait(4999);
    expect(toastTexts()).toEqual(["Filters applied."]);
    await wait(1);
    expect(toastTexts()).toEqual([]);
    expect(badge().hidden).toBe(true);
  });

  it("send a kind that is off only to the list, which the bell counts, and the others still pop up", async () => {
    keepSettings({ kinds: { actions: false } });
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Added to favorites" });
    expect(toasts()).toEqual([]);
    expect(badge().textContent).toBe("1");
    await notify(services, { kind: "devices", text: "Blacklisted on another device" });
    expect(toastTexts()).toEqual(["Blacklisted on another device"]);
    expect(badge().textContent).toBe("1");
  });

  it("with Show popups off, send every message only to the list", async () => {
    keepSettings({ popups: false });
    const services = await mountWithServices();
    for (const kind of ["actions", "devices", "refresh", "skips", "connection"] as const) {
      await notify(services, { kind, text: `A ${kind} message` });
    }
    expect(toasts()).toEqual([]);
    expect(badge().textContent).toBe("5");
  });

  it("show popups where Position says", async () => {
    keepSettings({ position: "top-right" });
    const services = await mountWithServices();
    expect(host().dataset.pos).toBe("top-right");
    await notify(services, { kind: "actions", text: "Paired." });
    expect(toastTexts()).toEqual(["Paired."]);
  });

  it("show popups for as long as Show for says", async () => {
    for (const seconds of [3, 10]) {
      resetPage();
      useFakeClock();
      keepSettings({ seconds });
      const services = await mountWithServices();
      await notify(services, { kind: "actions", text: "Paired." });
      await wait(seconds * 1000 - 1);
      expect(toastTexts()).toEqual(["Paired."]);
      await wait(1);
      expect(toastTexts()).toEqual([]);
    }
  });

  it("with Show in fullscreen off, close the popups showing on entering fullscreen, and send messages there only to the list", async () => {
    useFakeClock();
    keepSettings({ fullscreen: false });
    const fake = stubFullscreenApi();
    const services = await mountWithServices();
    await notify(services, { kind: "refresh", text: "Library refresh failed", warning: true });
    await notify(services, { kind: "actions", text: "Filters applied." });
    expect(toasts().length).toBe(2);

    await click(document.getElementById("fullscreen-btn")!);
    expect(fake.requests).toEqual([stage()]);
    expect(toasts()).toEqual([]);
    await notify(services, { kind: "devices", text: "Blacklisted on another device" });
    expect(toasts()).toEqual([]);
    expect(badge().textContent).toBe("1");

    await click(document.getElementById("fullscreen-btn")!);
    expect(services.fullscreen.active.value).toBe(false);
    await notify(services, { kind: "actions", text: "Added to favorites" });
    expect(toastTexts()).toEqual(["Added to favorites"]);
  });

  it("with Show in fullscreen off, do the same in pseudo-fullscreen", async () => {
    resetPage(IPHONE_USER_AGENT);
    useFakeClock();
    keepSettings({ fullscreen: false });
    stubFullscreenApi();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    expect(toasts().length).toBe(1);

    await click(document.getElementById("fullscreen-btn")!);
    expect(stage().classList.contains("fullscreen-pseudo")).toBe(true);
    expect(toasts()).toEqual([]);
    await notify(services, { kind: "skips", text: "Skipped a missing file.", detail: "one.mp4" });
    expect(toasts()).toEqual([]);
    expect(badge().textContent).toBe("1");

    // Escape leaves pseudo-fullscreen, and popups show again.
    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();
    expect(stage().classList.contains("fullscreen-pseudo")).toBe(false);
    await notify(services, { kind: "actions", text: "Added to favorites" });
    expect(toastTexts()).toEqual(["Added to favorites"]);
  });
});

/** The list's row under Recent or Now whose text reads `text`. */
function entryRow(text: string): HTMLElement {
  return within(list()).getByText(text).closest<HTMLElement>(".notify-entry")!;
}

/** Right-clicks `element` and answers the menu it opens. */
async function openMenuOn(element: Element): Promise<HTMLElement> {
  expect(rightClick(element)).toBe(false);
  await flush();
  const menu = contextMenuShown();
  if (!menu) {
    throw new Error("No menu opened.");
  }
  return menu;
}

/** Presses and clicks `label` in `menu`, as a mouse does. */
async function pick(menu: HTMLElement, label: string): Promise<void> {
  const item = menuItemIn(menu, label);
  fireEvent.pointerDown(item, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
  fireEvent.click(item);
  await flush();
}

describe("the list's menus", () => {
  it("give a message Copy text, which copies it with its second line, and Dismiss, which takes only it out, keeping the list open", async () => {
    const writeText = stubClipboard();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Added to favorites", detail: "holiday clip.mp4" });
    await notify(services, { kind: "actions", text: "Filters applied." });
    await click(bell());
    expect(entryRow("Added to favorites").classList.contains("menu-surface")).toBe(true);

    const menu = await openMenuOn(entryRow("Added to favorites"));
    expect(menuLabels(menu)).toEqual(new Set(["Copy text", "Dismiss"]));
    expect(entryRow("Added to favorites").classList.contains("is-menu-target")).toBe(true);
    await pick(menu, "Copy text");
    expect(writeText.mock.calls).toEqual([["Added to favorites\nholiday clip.mp4"]]);
    expect(list().hidden).toBe(false);
    // The list is open, so the copy's message joins it without a popup.
    await waitFor(() => expect(rows("recent").map((row) => row.text)).toEqual(["Text copied.", "Filters applied.", "Added to favorites"]));
    expect(toastTexts()).not.toContain("Text copied.");

    await pick(await openMenuOn(entryRow("Filters applied.")), "Copy text");
    expect(writeText.mock.calls.at(-1)).toEqual(["Filters applied."]);

    await pick(await openMenuOn(entryRow("Filters applied.")), "Dismiss");
    expect(rows("recent").map((row) => row.text)).toEqual(["Text copied.", "Text copied.", "Added to favorites"]);
    expect(list().hidden).toBe(false);
    expect(contextMenuShown()).toBeNull();
  });

  it("give a lasting state under Now only Copy text, which copies its text and second line", async () => {
    const writeText = stubClipboard();
    const { store } = await mountWithServices();
    store.reconnecting.value = true;
    await click(bell());

    const menu = await openMenuOn(entryRow("Reconnecting…"));
    expect(menuLabels(menu)).toEqual(new Set(["Copy text"]));
    await pick(menu, "Copy text");
    expect(writeText.mock.calls).toEqual([[`Reconnecting…\n${RECONNECTING_DETAIL}`]]);
    expect(list().hidden).toBe(false);
  });

  it("close on Escape before the list, which the next Escape closes, and with the list on a press outside both", async () => {
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    await click(bell());

    await openMenuOn(entryRow("Filters applied."));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();
    expect([contextMenuShown(), list().hidden]).toEqual([null, false]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();
    expect(list().hidden).toBe(true);

    await click(bell());
    await openMenuOn(entryRow("Filters applied."));
    fireEvent.pointerDown(mediaArea(), { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
    await flush();
    expect([contextMenuShown(), list().hidden]).toEqual([null, true]);
  });
});

describe("a popup's menu", () => {
  it("copies its text and dismisses it", async () => {
    const writeText = stubClipboard();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Added to favorites", detail: "holiday clip.mp4" });
    const [toast] = toasts();
    expect(toast!.classList.contains("menu-surface")).toBe(true);

    const menu = await openMenuOn(toast!);
    expect(menuLabels(menu)).toEqual(new Set(["Copy text", "Dismiss"]));
    expect(toast!.classList.contains("is-menu-target")).toBe(true);
    await pick(menu, "Copy text");
    expect(writeText.mock.calls).toEqual([["Added to favorites\nholiday clip.mp4"]]);
    await waitFor(() => expect(toastTexts()).toEqual(["Added to favorites", "Text copied."]));

    await pick(await openMenuOn(toast!), "Dismiss");
    expect(toastTexts()).toEqual(["Text copied."]);
  });

  it("holds its time while open, even once the mouse leaves it, and lets it run on once it closes", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    const [toast] = toasts();
    await wait(1_000);

    pointer("pointerenter", toast!, { pointerType: "mouse" });
    await openMenuOn(toast!);
    pointer("pointerleave", toast!, { pointerType: "mouse" });
    await wait(20_000);
    expect(toastTexts()).toEqual(["Filters applied."]);

    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();
    expect(contextMenuShown()).toBeNull();
    await wait(3_999);
    expect(toastTexts()).toEqual(["Filters applied."]);
    await wait(1);
    expect(toastTexts()).toEqual([]);
  });
});

describe("a long press with a finger", () => {
  it("ends a popup's swipe as its menu opens, so sliding on leaves the popup in place under its menu", async () => {
    useFakeClock();
    const services = await mountWithServices();
    await notify(services, { kind: "actions", text: "Filters applied." });
    const [toast] = toasts();

    fireEvent.pointerDown(toast!, { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 10 });
    await wait(500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy text", "Dismiss"]));
    windowPointer("pointermove", 300);
    expect(toast!.style.transform).toBe("");
    windowPointer("pointerup", 300);
    await flush();
    expect(toasts()).toEqual([toast]);
    expect(contextMenuShown()).not.toBeNull();
  });

  it("opens a popup's, a message's, and the update notice's menus, without dismissing, swiping, or reloading", async () => {
    useFakeClock();
    const reloadPage = vi.fn<() => void>();
    const services = await mountWithServices(new FakeServer(), { reloadPage });
    await notify(services, { kind: "actions", text: "Filters applied." });

    const [toast] = toasts();
    await fingerPress(toast!, 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy text", "Dismiss"]));
    expect(toastTexts()).toEqual(["Filters applied."]);
    expect(toast!.style.transform).toBe("");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await flush();

    services.store.differentBuild.value = true;
    await click(bell());
    await fingerPress(entryRow("ReelRoulette updated · Tap to reload"), 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy text"]));
    expect(reloadPage).not.toHaveBeenCalled();

    await fingerPress(entryRow("Filters applied."), 500);
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy text", "Dismiss"]));
    expect(entryRow("Filters applied.").classList.contains("is-menu-target")).toBe(true);
    expect(list().hidden).toBe(false);
  });
});

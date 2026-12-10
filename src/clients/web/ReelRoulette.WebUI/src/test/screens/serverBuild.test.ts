// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusLogLine } from "../../logging/relayLogLines";
import { activeLastingStates } from "../../state/lastingStates";
import type { AppServices } from "../../state/appServices";
import { RELOAD_PLACE_KEY } from "../../state/reloadPlace";
import { SERVER_BUILD_RELOAD_TEXT } from "../../state/serverBuildReload";
import {
  buttonIn,
  click,
  dialogWith,
  FakeServer,
  flush,
  json,
  keepPresets,
  mountWithServices,
  pageReady,
  randomAnswer,
  resetPage,
  serveControlFromAnotherMachine,
  settle,
  status,
  stubUploads
} from "./pageHarness";

const VIDEO = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

const CATALOG = {
  categories: [{ id: "cat-people", name: "People", sortOrder: 0 }],
  tags: [{ id: "t-bob", name: "Bob", categoryId: "cat-people" }],
  tagCounts: [],
  itemCount: 0
};

const RELOAD_LINE = statusLogLine(SERVER_BUILD_RELOAD_TEXT, null, 0);

interface FollowingPage {
  services: AppServices;
  server: FakeServer;
  reloadPage: ReturnType<typeof vi.fn<() => void>>;
  /** The lines the page had relayed to `last.log` as it reloaded, or null before it reloaded. */
  linesAtReload: () => string[] | null;
}

/** Mounts a connected page whose reload is a stand-in, which notes the `last.log` lines the page had sent by then. */
async function mountFollowing(setup: (server: FakeServer) => void = () => {}): Promise<FollowingPage> {
  const server = new FakeServer().playsItems(VIDEO);
  server.on("POST", "/api/random", () => randomAnswer(VIDEO));
  server.on("POST", "/api/tag-editor/model", () => json(CATALOG));
  server.on("GET", "/api/sources", () => json([]));
  setup(server);
  let lines: string[] | null = null;
  const reloadPage = vi.fn<() => void>(() => {
    lines = server.logLines();
  });
  const services = await mountWithServices(server, { reloadPage, connect: true });
  await pageReady(server);
  return { services, server, reloadPage, linesAtReload: () => lines };
}

/** The server serves another build, as the build check finds after an update. */
async function serveNewBuild(services: AppServices): Promise<void> {
  services.store.differentBuild.value = true;
  await settle();
}

/** The update notice is among the lasting states, though the pairing prompt's may outrank it on the indicator. */
function updateNoticeShows(services: AppServices): boolean {
  return activeLastingStates(services.store).some((state) => state.id === "update");
}

/** A request the server answers only once the test lets it, as a slow one. */
function holdRoute(server: FakeServer, method: string, path: string): () => void {
  const held: Array<() => void> = [];
  server.on(method, path, () => new Promise<Response>((resolve) => held.push(() => resolve(json({})))));
  return () => held.splice(0).forEach((answer) => answer());
}

beforeEach(() => {
  resetPage();
});

describe("a page following the server's build", () => {
  it("reloads itself once the server serves another build and nothing holds it, sending its line first", async () => {
    const { services, reloadPage, linesAtReload } = await mountFollowing();
    expect(services.reloadLoses.value).toBe(false);

    await serveNewBuild(services);

    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(linesAtReload()).toContain(RELOAD_LINE);
  });

  it("reloads while a video plays, keeping its place for the reload to reopen", async () => {
    const { services, reloadPage } = await mountFollowing();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(services.store.current.value?.itemId).toBe(VIDEO.itemId));

    await serveNewBuild(services);

    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(RELOAD_PLACE_KEY) ?? "null")?.playing?.itemId).toBe(VIDEO.itemId);
  });

  it("doesn't reload while Reconnecting… shows, and reloads once the connection is back", async () => {
    const { services, reloadPage } = await mountFollowing();
    services.store.reconnecting.value = true;

    await serveNewBuild(services);
    expect(reloadPage).not.toHaveBeenCalled();

    services.store.reconnecting.value = false;
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("waits for its line a request's time limit at most, and checks again that nothing holds it before it reloads", async () => {
    const { services, server, reloadPage } = await mountFollowing();
    server.on("POST", "/api/logs/client", () => new Promise<Response>(() => {}));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    services.store.differentBuild.value = true;
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reloadPage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reloadPage).toHaveBeenCalledTimes(1);

    // A hold that comes while the line waits keeps the page until it goes.
    reloadPage.mockClear();
    const reloads = await mountFollowing();
    reloads.server.on("POST", "/api/logs/client", () => new Promise<Response>(() => {}));
    reloads.services.store.differentBuild.value = true;
    await vi.advanceTimersByTimeAsync(0);
    void reloads.services.dialogs.notice("Something happened.");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reloads.reloadPage).not.toHaveBeenCalled();
    fireEvent.click(buttonIn(dialogWith("Something happened."), "OK"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reloads.reloadPage).toHaveBeenCalledTimes(1);
  });

  /** A hold, set on the page and then let go. */
  interface Hold {
    setup?: (server: FakeServer) => void;
    hold: (page: FollowingPage) => Promise<void> | void;
    release: (page: FollowingPage) => Promise<void> | void;
  }

  const HOLDS: Record<string, Hold> = {
    "a tab's unsaved changes": {
      hold: async ({ services }) => {
        services.panel.showTab("filter");
        await settle();
        await click(screen.getByLabelText("Only never played"));
      },
      release: ({ services }) => services.filterDialog.discardChanges()
    },
    "a new tag's name": {
      hold: async ({ services }) => {
        services.panel.showTab("tags");
        await settle();
        services.tagEditor.typeNewTag("Alice");
      },
      release: ({ services }) => services.tagEditor.typeNewTag("")
    },
    "a new filter preset's name": {
      hold: async ({ services }) => {
        services.panel.showTab("filter");
        await settle();
        services.filterDialog.typeNewPresetName("Evening");
      },
      release: ({ services }) => services.filterDialog.typeNewPresetName("")
    },
    "a new settings preset's name": {
      hold: ({ services }) => services.valuesTabs.settings.typeNewPresetName("Evening"),
      release: ({ services }) => services.valuesTabs.settings.typeNewPresetName("")
    },
    "text a setting refuses": {
      hold: async ({ services }) => {
        services.panel.showTab("settings");
        await settle();
        const field = document.getElementById("settings-advance-after") as HTMLInputElement;
        fireEvent.focus(field);
        fireEvent.input(field, { target: { value: "0" } });
      },
      release: () => {
        fireEvent.blur(document.getElementById("settings-advance-after")!);
      }
    },
    "an in-app dialog": {
      hold: ({ services }) => void services.dialogs.notice("Something happened."),
      release: () => {
        fireEvent.click(buttonIn(dialogWith("Something happened."), "OK"));
      }
    },
    "Edit Tag": {
      hold: async ({ services }) => {
        services.panel.showTab("tags");
        await settle();
        services.tagEditor.editTag("t-bob");
      },
      release: ({ services }) => services.tagEditor.cancelEdit()
    },
    "Edit Category": {
      hold: async ({ services }) => {
        services.panel.showTab("tags");
        await settle();
        services.tagEditor.editCategory("cat-people");
      },
      release: ({ services }) => services.tagEditor.cancelCategoryEdit()
    },
    "New Category": {
      hold: async ({ services }) => {
        services.panel.showTab("tags");
        await settle();
        services.tagEditor.addCategory();
      },
      release: ({ services }) => services.tagEditor.cancelNewCategory()
    },
    "Edit Preset": {
      setup: (server) => keepPresets([{ id: "night", kind: "settings", name: "Night", values: { "appearance.tileNames": true } }], server),
      hold: ({ services }) => services.valuesTabs.settings.editPreset("night"),
      release: ({ services }) => services.valuesTabs.settings.cancelPresetEdit()
    },
    "the profile dialog": {
      hold: ({ services }) => services.profiles.openAdd(),
      release: ({ services }) => services.profiles.closeDialog()
    },
    "Edit Tags": {
      hold: async ({ services }) => {
        services.panel.showTab("tags");
        await settle();
        services.tagSelection.click("t-bob", { shiftKey: false, ctrlKey: true, metaKey: false }, true);
        services.tagsEdit.open();
      },
      release: ({ services }) => services.tagsEdit.cancel()
    },
    "the Rate dialog": {
      hold: ({ services }) => services.library.bulk.openRate({ kind: "item", itemId: VIDEO.itemId }, null),
      release: ({ services }) => services.library.bulk.cancelRate()
    },
    "the control-token prompt": {
      setup: (server) => serveControlFromAnotherMachine(server),
      hold: ({ services }) => void services.controlAccess.ensure("Opening admin failed"),
      release: ({ services }) => services.controlAccess.cancel()
    },
    "the pairing prompt": {
      hold: ({ services }) => {
        services.store.pairingRequired.value = true;
      },
      release: ({ services }) => {
        services.store.pairingRequired.value = false;
      }
    },
    "Auto Tag": {
      hold: ({ services }) => services.autoTag.open(),
      release: ({ services }) => services.autoTag.close()
    },
    "a request on its way": {
      hold: ({ services, server }) => {
        holdWrite = holdRoute(server, "POST", "/api/library/tmdb-fetch");
        void services.api.post("/api/library/tmdb-fetch", { itemIds: [VIDEO.itemId] });
      },
      release: () => holdWrite()
    },
    "a library import": {
      setup: (server) => {
        stubUploads();
        server.on("POST", "/api/library/import/cancel", () => status(204));
      },
      hold: ({ services, server }) => {
        holdWrite = holdRoute(server, "POST", "/api/library/import/upload");
        void services.admin.transfer.importLibrary(new File(["{}"], "library.json"));
      },
      release: ({ services }) => services.admin.transfer.cancelImport()
    }
  };
  let holdWrite: () => void = () => {};

  it.each(Object.entries(HOLDS))("holds the reload while %s holds the page, showing the update notice, and reloads once it goes", async (_, hold) => {
    const page = await mountFollowing(hold.setup);
    await hold.hold(page);
    await settle();
    expect(page.services.reloadLoses.value).toBe(true);

    await serveNewBuild(page.services);
    expect([page.reloadPage.mock.calls.length, updateNoticeShows(page.services)]).toEqual([0, true]);

    await hold.release(page);
    await settle();
    await flush();
    await waitFor(() => expect(page.reloadPage).toHaveBeenCalledTimes(1));
  });
});

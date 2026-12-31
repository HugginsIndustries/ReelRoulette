// @vitest-environment happy-dom
import { fireEvent, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUEUE_FULL, queueHoldsText } from "../../queue/queueFull";
import { clearQueueQuestion } from "../../queue/queueTab";
import type { AppServices } from "../../state/appServices";
import { STARTING_QUEUE_LIMIT } from "../../state/playQueue";
import {
  API_BASE_URL,
  backGesture,
  buttonIn,
  click,
  dialogWith,
  FakeServer,
  findDialog,
  flush,
  json,
  keepSetting,
  latestStream,
  mountWithServices,
  pageReady,
  PLAYBACK_SETTINGS,
  randomAnswer,
  resetPage,
  stubLayoutSize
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

/** The item a random pick answers with, which no entry of a full queue is. */
const PICKED = item(STARTING_QUEUE_LIMIT + 1);

const mediaUrl = (index: number) => `${API_BASE_URL}/api/media/item-${index}?token=t`;

function video(): HTMLVideoElement {
  return document.getElementById("video") as HTMLVideoElement;
}

function playerButton(id: "next-btn" | "random-btn" | "play-btn" | "prev-btn" | "autoplay-btn"): HTMLButtonElement {
  return document.getElementById(id) as HTMLButtonElement;
}

/** Whether the button is disabled, and its tooltip. */
function shown(button: HTMLButtonElement): [boolean, string] {
  return [button.disabled, button.title];
}

function queued(services: AppServices): string[] {
  return services.store.queue.peek().map((entry) => entry.item.itemId);
}

function randomPicks(server: FakeServer): number {
  return server.requests("POST", "/api/random").length;
}

async function press(key: string): Promise<void> {
  fireEvent.keyDown(document.body, { key });
  fireEvent.keyUp(document.body, { key });
  await flush();
}

/**
 * Mounts the page with a queue holding as many files as it can, the last `picks` of them picks, playing the one at
 * `playing`, the last unless given, with Drop oldest files automatically on with `dropOldest`.
 */
async function mountFull({ playing = STARTING_QUEUE_LIMIT - 1, picks = 0, dropOldest = false, setup = (_server: FakeServer) => {} } = {}) {
  if (dropOldest) {
    keepSetting("playback.dropOldest", true);
  }
  stubLayoutSize();
  const items = Array.from({ length: STARTING_QUEUE_LIMIT }, (_, index) => item(index + 1));
  const server = new FakeServer().startsSessionsFor(...items);
  server.on("POST", "/api/random", () => randomAnswer(PICKED));
  setup(server);
  const services = await mountWithServices(server);
  services.store.restoreQueue(
    items.map((entry) => ({ item: entry, thumbnailVersion: null })),
    -1,
    picks
  );
  services.player.playEntry(services.store.queue.peek()[playing]!.key);
  await waitFor(() => expect(video().src).toBe(mediaUrl(playing + 1)));
  return { services, server };
}

describe("a full queue", () => {
  it("with Drop oldest files automatically off, disables Next at its end and Random, saying the queue is full, and Next steps on before the end", async () => {
    await mountFull();
    expect([shown(playerButton("next-btn")), shown(playerButton("random-btn"))]).toEqual([
      [true, QUEUE_FULL],
      [true, QUEUE_FULL]
    ]);

    await click(playerButton("prev-btn"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(STARTING_QUEUE_LIMIT - 1)));
    expect([shown(playerButton("next-btn")), shown(playerButton("random-btn"))]).toEqual([
      [false, "Next"],
      [true, QUEUE_FULL]
    ]);
    await click(playerButton("next-btn"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(STARTING_QUEUE_LIMIT)));
  });

  it("with Drop oldest files automatically on, keeps Next and Random enabled, and a pick drops the oldest played file to join", async () => {
    const { services, server } = await mountFull({ dropOldest: true });
    expect([shown(playerButton("next-btn")), shown(playerButton("random-btn"))]).toEqual([
      [false, "Next"],
      [false, "Random"]
    ]);

    await click(playerButton("next-btn"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(STARTING_QUEUE_LIMIT + 1)));
    expect([randomPicks(server), queued(services).length, queued(services)[0], queued(services).at(-1)]).toEqual([1, STARTING_QUEUE_LIMIT, "item-2", PICKED.itemId]);
    expect(findDialog(QUEUE_FULL)).toBeNull();
  });

  const paths: Array<[string, (services: AppServices) => Promise<void>]> = [
    [
      "autoplay as the video ends",
      async () => {
        await click(playerButton("autoplay-btn"));
        fireEvent.ended(video());
        await flush();
      }
    ],
    ["R", () => press("r")],
    ["the Next key at its end", () => press("ArrowRight")]
  ];

  for (const [name, add] of paths) {
    it(`opens the Queue is full dialog in place of a pick from ${name}, asking the server for none`, async () => {
      const { services, server } = await mountFull();

      await add(services);

      expect(findDialog(QUEUE_FULL)).not.toBeNull();
      expect([randomPicks(server), queued(services).length]).toEqual([0, STARTING_QUEUE_LIMIT]);
      await waitFor(() => expect(server.said("The queue had no room for more files.")).toEqual([{ count: 1, room: 0 }]));
    });
  }

  it("leaves picks out of its room, so Random stays enabled while picks fill it, and its pick takes the last pick's place", async () => {
    const { services, server } = await mountFull({ playing: STARTING_QUEUE_LIMIT - 3, picks: 2 });
    expect(shown(playerButton("random-btn"))).toEqual([false, "Random"]);

    await click(playerButton("random-btn"));
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe(PICKED.itemId));
    expect([randomPicks(server), queued(services).length, queued(services).slice(-3), services.store.queuePicks.peek()]).toEqual([
      1,
      STARTING_QUEUE_LIMIT,
      [`item-${STARTING_QUEUE_LIMIT - 2}`, PICKED.itemId, `item-${STARTING_QUEUE_LIMIT - 1}`],
      1
    ]);
    expect(findDialog(QUEUE_FULL)).toBeNull();
  });

  it("opens the Queue is full dialog in place of a pick when a missing file at its end is skipped", async () => {
    const { services, server } = await mountFull({
      playing: STARTING_QUEUE_LIMIT - 2,
      setup: (fake) => fake.onSession(`item-${STARTING_QUEUE_LIMIT}`, () => json({ error: "Media not found", code: "play_media_missing" }, 404))
    });

    await click(playerButton("next-btn"));
    await waitFor(() => expect(findDialog(QUEUE_FULL)).not.toBeNull());
    expect([randomPicks(server), queued(services).length]).toEqual([0, STARTING_QUEUE_LIMIT]);
  });
});

describe("the Queue is full dialog", () => {
  it("offers Repeat all, which turns Repeat all on from off and from Repeat one, plays the queue's first file, or leaves it playing when it's the one playing, and closes", async () => {
    const { services, server } = await mountFull();
    const repeat = () => document.getElementById("repeat-btn")!.title;
    await press("r");
    expect(repeat()).toBe("Repeat off");

    await click(buttonIn(dialogWith(QUEUE_FULL), "Repeat all"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(1)));
    expect([repeat(), findDialog(QUEUE_FULL), queued(services).length, randomPicks(server)]).toEqual(["Repeat all", null, STARTING_QUEUE_LIMIT, 0]);

    services.store.setRepeat("one");
    await press("r");
    await click(buttonIn(dialogWith(QUEUE_FULL), "Repeat all"));
    expect([repeat(), findDialog(QUEUE_FULL), video().src, server.sessionStarts("item-1").length]).toEqual(["Repeat all", null, mediaUrl(1), 1]);
  });

  it("clears the whole queue, stopping the playing file, asking first while files that haven't played would go, and closes once it has", async () => {
    const { services } = await mountFull({ playing: STARTING_QUEUE_LIMIT - 3 });
    await press("r");

    await click(buttonIn(dialogWith(QUEUE_FULL), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Cancel"));
    expect([queued(services).length, findDialog(QUEUE_FULL) !== null]).toEqual([STARTING_QUEUE_LIMIT, true]);

    await click(buttonIn(dialogWith(QUEUE_FULL), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Clear"));
    expect([queued(services), findDialog(QUEUE_FULL), services.store.current.peek()]).toEqual([[], null, null]);
    expect(shown(playerButton("random-btn"))).toEqual([false, "Random"]);
  });

  it("closes with Close and with the back gesture, leaving the queue", async () => {
    const { services } = await mountFull();
    await press("r");
    await click(buttonIn(dialogWith(QUEUE_FULL), "Close"));
    expect(findDialog(QUEUE_FULL)).toBeNull();

    await press("r");
    await backGesture(dialogWith(QUEUE_FULL));
    expect([findDialog(QUEUE_FULL), queued(services).length]).toEqual([null, STARTING_QUEUE_LIMIT]);
  });

  it("opens the Settings tab's Playback section from Settings in its text, where Drop oldest files automatically is, closing", async () => {
    await mountFull();
    await press("r");
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView");

    await click(buttonIn(dialogWith(QUEUE_FULL), "Settings"));

    const dropOldest = document.getElementById("settings-drop-oldest")!;
    const playback = dropOldest.closest("section");
    expect(findDialog(QUEUE_FULL)).toBeNull();
    expect(document.getElementById("panel-page-settings")!.hidden).toBe(false);
    expect(scrolls.mock.contexts.filter((element) => element === playback)).toHaveLength(1);
  });
});

describe("the queue's limit, Admin's Max queue size", () => {
  it("is read once the server is ready and after a resync, taken from each change the server publishes, and kept when a read fails", async () => {
    const server = new FakeServer();
    const answer = (maxQueueSize: number) => server.on("GET", "/api/playback/settings", () => json({ ...PLAYBACK_SETTINGS, maxQueueSize }));
    answer(150);
    const { store } = await mountWithServices(server, { connect: true });
    await pageReady(server);
    await waitFor(() => expect(store.queueLimit.value).toBe(150));

    latestStream().emit("playbackSettingsChanged", 1, { settings: { ...PLAYBACK_SETTINGS, maxQueueSize: 400 } });
    expect(store.queueLimit.value).toBe(400);

    answer(250);
    latestStream().emit("resyncRequired", 2, { reason: "gap" });
    await waitFor(() => expect(store.queueLimit.value).toBe(250));

    server.on("GET", "/api/playback/settings", () => json({ error: "The settings could not be read." }, 500));
    latestStream().emit("resyncRequired", 3, { reason: "gap" });
    await waitFor(() => expect(server.said("API request failed.")).toMatchObject([{ endpoint: "api-playback-settings", ex: { code: "500" } }]));
    expect([store.queueLimit.value, server.requests("GET", "/api/playback/settings").length]).toEqual([250, 3]);
  });

  it("takes no more into a queue past a lowered limit, keeping its files and naming the limit in the Queue is full dialog, and with Drop oldest files automatically on, a pick drops played files down to it", async () => {
    const { services, server } = await mountFull({ playing: 500 });
    services.store.setQueueLimit(600);
    await flush();
    expect(shown(playerButton("random-btn"))).toEqual([true, QUEUE_FULL]);
    await press("r");
    expect([dialogWith(QUEUE_FULL).textContent?.includes(queueHoldsText(600)), randomPicks(server), queued(services).length]).toEqual([
      true,
      0,
      STARTING_QUEUE_LIMIT
    ]);
    await click(buttonIn(dialogWith(QUEUE_FULL), "Close"));

    services.store.setDropOldest(true);
    await flush();
    expect(shown(playerButton("random-btn"))).toEqual([false, "Random"]);
    await click(playerButton("random-btn"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(STARTING_QUEUE_LIMIT + 1)));
    expect([randomPicks(server), queued(services).length, queued(services)[0], queued(services)[services.store.queueIndex.peek()]]).toEqual([
      1,
      600,
      "item-401",
      PICKED.itemId
    ]);
  });
});

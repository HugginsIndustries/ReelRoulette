import { describe, expect, it } from "vitest";
import type { ChoiceRequest } from "../dialogs/dialogs";
import type { NotifyRequest } from "../notifications/notifications";
import { ADD_TO_QUEUE } from "../queue/queueActions";
import { ADD_ANYWAY, ADD_WITHOUT_DUPLICATES, createQueueAdds, duplicatesQuestion } from "../queue/queueAdds";
import { createQueueFull } from "../queue/queueFull";
import { createAppStore } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { playbackItemOf, type QueuedItem } from "../state/playQueue";
import { countText } from "../text/countText";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";
import { capturedLog } from "./capturedLog";

function queued(itemId: string): QueuedItem {
  return {
    item: playbackItemOf({
      id: `/media/${itemId}.mp4`,
      itemId,
      fileName: `${itemId}.mp4`,
      mediaType: "video",
      stream: null,
      isFavorite: false,
      isBlacklisted: false,
      rating: null,
      resumePosition: null
    }),
    thumbnailVersion: null
  };
}

/**
 * Files joining a queue of `itemIds` that holds up to `limit`, through a question whose answer is `answer`, which runs
 * `whileAsking` first, as the queue can change while the question shows.
 */
function setup(itemIds: string[], { limit = 999, answer = null as string | null, whileAsking = () => {} } = {}) {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    log: capturedLog().log,
    values: profileValues().values,
    device: createDeviceStore(memoryStorage())
  });
  store.setQueueLimit(limit);
  store.addToQueue(itemIds.map(queued), "end");
  const queueFull = createQueueFull({ store, log: capturedLog().log });
  const asked: string[] = [];
  const popups: string[] = [];
  const dialogs = {
    choose<C extends string>(request: ChoiceRequest<C>) {
      asked.push(request.message);
      whileAsking();
      return Promise.resolve(request.choices.find((choice) => choice === answer) ?? null);
    }
  };
  const notifications = { notify: (request: NotifyRequest) => popups.push(request.text) };
  const adds = createQueueAdds({ store, queueFull, dialogs, notifications, log: capturedLog().log });
  return { store, queueFull, adds, asked, popups, queuedIds: () => store.queue.peek().map((entry) => entry.item.itemId) };
}

const added = (count: number) => ADD_TO_QUEUE.done(countText(count, "file"));

describe("files joining the queue", () => {
  it("opens the Queue is full dialog in place of the duplicate question while the queue has no room for them all", async () => {
    const t = setup(["a", "b"], { limit: 2, answer: ADD_ANYWAY });

    await t.adds.addFiles([queued("a")], ADD_TO_QUEUE.place, ADD_TO_QUEUE.done);

    expect([t.queuedIds(), t.queueFull.shown.peek(), t.asked, t.popups]).toEqual([["a", "b"], true, [], []]);
  });

  it("adds nothing, opening the Queue is full dialog, once the queue has filled while the question was open", async () => {
    const t = setup(["a", "b"], { limit: 3, answer: ADD_ANYWAY, whileAsking: () => t.store.addToQueue([queued("c")], "end") });

    await t.adds.addFiles([queued("a")], ADD_TO_QUEUE.place, ADD_TO_QUEUE.done);

    expect([t.queuedIds(), t.queueFull.shown.peek(), t.asked, t.popups]).toEqual([["a", "b", "c"], true, [duplicatesQuestion(1, 1)], []]);
  });

  it("leaves out a file that joined while the question was open, when the answer is Add without", async () => {
    const t = setup(["a"], { answer: ADD_WITHOUT_DUPLICATES, whileAsking: () => t.store.addToQueue([queued("b")], "end") });

    await t.adds.addFiles([queued("a"), queued("b"), queued("c")], ADD_TO_QUEUE.place, ADD_TO_QUEUE.done);

    expect([t.queuedIds(), t.queueFull.shown.peek(), t.asked, t.popups]).toEqual([["a", "b", "c"], false, [duplicatesQuestion(1, 3)], [added(1)]]);
  });
});

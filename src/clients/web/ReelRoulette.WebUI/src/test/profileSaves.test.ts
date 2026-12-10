import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { PLAYBACK_REQUEST_TIMEOUT_MS, ServerUnreachableError, UnauthorizedError } from "../api/serverRequest";
import type { KeptFilter } from "../state/appStore";
import { createProfileSaves, type ValuesSave } from "../state/profileSaves";
import { createProfileValues, readBoolean, type KeptValues } from "../state/profileValues";
import { profileState } from "./profileFixtures";
import type { AppApi } from "../state/appApi";
import { requestInitOf, routePath, type RouteFill } from "../api/routes";

const FILTER: KeptFilter = { filterState: { onlyNeverPlayed: true } as NonNullable<KeptFilter>["filterState"], presetId: null, unchanged: false };
const NOT_SAVED = "The server couldn't write to the library.";

/** The saves of a page on Kids, which keeps the settings `on` and `other`, whose requests each wait for the test to answer. */
function setup(kept: KeptValues = {}) {
  const sent: { path: string; payload: any; options?: RequestInit; answer: (response: Response) => void; fail: (error: unknown) => void }[] = [];
  const notices: { text: string; close: () => void }[] = [];
  const notKept: KeptFilter[] = [];
  const profileReady = signal(true);
  const activeProfileId = signal<string | null>("kids");
  const values = createProfileValues();
  const on = values.setting("on", readBoolean(true));
  const other = values.setting("other", readBoolean(true));
  values.take(profileState({ settings: kept }));
  let choose!: (filter: KeptFilter) => void;
  const saves = createProfileSaves({
    api: {
      post: ((route: string, payload: unknown, options?: RouteFill & RequestInit) =>
        new Promise((answer, fail) => {
          sent.push({ path: routePath(route, options), payload, options: requestInitOf(options), answer, fail });
        })) as unknown as AppApi["post"]
    },
    dialogs: { notice: (text) => new Promise((close) => notices.push({ text, close })) },
    values,
    store: {
      profileReady,
      activeProfileId,
      on: (_event, listener) => void (choose = listener as typeof choose),
      filterNotKept: (filter) => void notKept.push(filter)
    }
  });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    saves,
    values,
    on,
    other,
    sent,
    notices,
    notKept,
    profileReady,
    activeProfileId,
    choose: (filter: KeptFilter) => choose(filter),
    /** Saves a tab's settings, as Apply does, with what `build` gives once its turn comes. */
    apply: (build: () => ValuesSave | null, movedOn = () => false) =>
      saves.saveValues({ id: activeProfileId.peek()!, kind: "settings", build, movedOn }),
    settle,
    /** Answers the newest request as the server takes it. */
    async take() {
      sent.at(-1)!.answer(new Response(null, { status: 200 }));
      await settle();
    },
    /** Answers the newest request as the server refuses it. */
    async refuse() {
      sent.at(-1)!.answer(new Response(JSON.stringify({ error: NOT_SAVED }), { status: 500, headers: { "Content-Type": "application/json" } }));
      await settle();
    },
    async fail(error: unknown) {
      sent.at(-1)!.fail(error);
      await settle();
    }
  };
}

describe("profile saves", () => {
  it("are pending from the first one queued until the last is answered, between two saves' requests too", async () => {
    const page = setup();
    expect(page.saves.pending.value).toBe(false);
    page.choose(FILTER);
    page.on.save(false);
    expect(page.saves.pending.value).toBe(true);
    await page.settle();
    expect([page.sent.length, page.saves.pending.value]).toEqual([1, true]);

    // The first is answered, and the second, queued behind it, hasn't gone out yet.
    page.sent[0]!.answer(new Response(null, { status: 200 }));
    expect(page.saves.pending.value).toBe(true);
    await page.settle();
    expect([page.sent.length, page.saves.pending.value]).toEqual([2, true]);

    await page.take();
    expect(page.saves.pending.value).toBe(false);
  });

  it("go one at a time, each in the profile active as it was made, the newest filter only, and finish when the page closes", async () => {
    const page = setup();
    page.choose(FILTER);
    page.choose(null);
    page.on.save(false);
    const applied = page.apply(() => ({ values: { other: false }, replacesAll: true, presetId: "night" }));
    page.activeProfileId.value = "main/2";
    page.choose(FILTER);
    await page.settle();
    expect(page.sent.map(({ options }) => options?.keepalive)).toEqual([true]);
    for (let i = 0; i < 4; i++) {
      expect(page.sent).toHaveLength(i + 1);
      await page.take();
    }
    expect(page.sent.map(({ path, payload }) => [path, payload])).toEqual([
      ["/api/profiles/kids/filter", { filter: null }],
      ["/api/profiles/kids/values", { kind: "settings", values: { on: false } }],
      ["/api/profiles/kids/values", { kind: "settings", values: { other: false }, replacesAll: true, presetId: "night" }],
      ["/api/profiles/main%2F2/filter", { filter: FILTER }]
    ]);
    expect([await applied, page.notices]).toEqual([true, []]);
  });

  it("settle once every save has been answered", async () => {
    const page = setup();
    await page.saves.settled();
    let settled = false;
    page.on.save(false);
    page.choose(FILTER);
    void page.saves.settled().then(() => (settled = true));
    await page.settle();
    await page.take();
    expect(settled).toBe(false);
    await page.fail(new ServerUnreachableError());
    expect(settled).toBe(true);
  });

  it("say why one failed, one notice at a time, and go on with the next", async () => {
    const page = setup();
    const applied = page.apply(() => ({ values: { other: false } }));
    page.choose(FILTER);
    await page.settle();
    await page.fail(new ServerUnreachableError());
    expect([await applied, page.notices.map(({ text }) => text)]).toEqual([false, ["Saving the settings failed: Couldn't reach the server."]]);
    await page.refuse();
    expect(page.notices).toHaveLength(1);

    page.notices[0]!.close();
    await page.settle();
    page.choose(null);
    await page.settle();
    await page.refuse();
    expect(page.notices[1]!.text).toBe(`Saving the filter failed: ${NOT_SAVED}`);
    expect(page.sent).toHaveLength(3);
  });

  it("have a filter that wasn't saved saved when it's next chosen, unless the page has left its profile", async () => {
    const page = setup();
    page.choose(FILTER);
    await page.settle();
    await page.refuse();
    expect(page.notKept).toEqual([FILTER]);

    page.choose(FILTER);
    await page.settle();
    page.activeProfileId.value = "main";
    await page.refuse();
    expect(page.notKept).toEqual([FILTER]);
  });

  it("work out what Apply sends once the saves before it are done, and send nothing for nothing or once the page has moved on", async () => {
    const page = setup();
    const built: unknown[] = [];
    page.on.save(false);
    const first = page.apply(() => {
      built.push(page.on.saved.peek());
      return null;
    });
    const second = page.apply(() => ({ values: { other: false } }), () => true);
    await page.settle();
    expect(built).toEqual([]);
    await page.take();
    expect([built, await first, await second, page.sent.length]).toEqual([[false], true, true, 1]);
  });

  it("give up on one the server doesn't answer in time, counted from when it's sent, so the next isn't held", async () => {
    vi.useFakeTimers();
    try {
      const page = setup();
      page.choose(FILTER);
      const applied = page.apply(() => ({ values: { other: false } }));
      await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS);
      expect([page.sent[0]!.options!.signal!.aborted, page.notices[0]!.text]).toEqual([true, "Saving the filter failed: The server didn't answer in time."]);
      page.notices[0]!.close();
      await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS - 1);
      expect([page.sent.length, page.sent[1]!.options!.signal!.aborted]).toEqual([2, false]);
      await vi.advanceTimersByTimeAsync(1);
      expect([await applied, page.notices[1]!.text]).toEqual([false, "Saving the settings failed: The server didn't answer in time."]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("show nothing for a 401, whose pairing prompt is the thing to act on, or once the page has moved on", async () => {
    const page = setup();
    let moved = false;
    void page.apply(() => ({ values: {} }));
    await page.settle();
    await page.fail(new UnauthorizedError());
    void page.apply(() => ({ values: {} }), () => moved);
    await page.settle();
    moved = true;
    await page.refuse();
    expect([page.sent.length, page.notices]).toEqual([2, []]);
  });

  it("send nothing while the page doesn't hold the profile", async () => {
    const page = setup();
    page.profileReady.value = false;
    page.on.save(false);
    page.choose(null);
    await page.settle();
    expect(page.sent).toEqual([]);
  });
});

describe("a value saved at once", () => {
  it("becomes the saved one once it's saved, with the tab's other changes unsaved against it and the preset kept", async () => {
    const page = setup({ other: false });
    page.values.kinds.settings.landed({ other: false }, { id: "night", unchanged: true });
    page.other.set(true);
    page.on.save(false);
    await page.settle();
    expect([page.on.value.value, page.on.saved.value]).toEqual([false, true]);
    await page.take();
    expect([page.on.saved.value, page.other.value.value, page.other.saved.value]).toEqual([false, true, false]);
    expect(page.values.kinds.settings.preset.value).toEqual({ id: "night", unchanged: false });

    // Saved as it already was, it is still the preset's own.
    page.values.kinds.settings.landed({ on: false }, { id: "night", unchanged: true });
    page.on.save(false);
    await page.settle();
    await page.take();
    expect([page.sent.length, page.values.kinds.settings.preset.value]).toEqual([2, { id: "night", unchanged: true }]);
  });

  it("stays unsaved in the tab when it can't be saved, and nothing sends it again", async () => {
    const page = setup();
    page.on.save(false);
    await page.settle();
    await page.refuse();
    expect([page.on.value.value, page.on.saved.value, page.notices.map(({ text }) => text)]).toEqual([false, true, [`Saving the settings failed: ${NOT_SAVED}`]]);
    page.choose(FILTER);
    await page.settle();
    expect(page.sent.map(({ path }) => path)).toEqual(["/api/profiles/kids/values", "/api/profiles/kids/filter"]);
  });

  it.each(["answers", "fails"])("changes nothing and says nothing when the server %s once the page has other values", async (how) => {
    const page = setup();
    page.on.save(false);
    await page.settle();
    page.values.take(profileState());
    await (how === "answers" ? page.take() : page.refuse());
    expect([page.on.value.value, page.on.saved.value, page.notices]).toEqual([true, true, []]);
  });
});

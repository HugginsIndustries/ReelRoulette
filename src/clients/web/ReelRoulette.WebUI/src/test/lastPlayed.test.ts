import { describe, expect, it } from "vitest";
import { createLastPlayedBeforePlay } from "../info/lastPlayed";

const EARLIER = "2026-10-01T12:00:00Z";
const EARLIER_MS = Date.parse(EARLIER);
/** The item's own last-played time, which a play has already moved to now. */
const ITEM_NOW_MS = Date.parse("2026-10-13T20:00:00Z");

describe("last played before this play", () => {
  it("is the item's own time until a playback event says", () => {
    const lastPlayed = createLastPlayedBeforePlay();
    lastPlayed.started("item-a");

    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBe(ITEM_NOW_MS);
  });

  it("is the playing item's event's time from before the play, or never", () => {
    const lastPlayed = createLastPlayedBeforePlay();
    lastPlayed.started("item-a");
    lastPlayed.recorded("item-a", EARLIER);
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBe(EARLIER_MS);

    lastPlayed.started("item-b");
    lastPlayed.recorded("item-b", null);
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBeNull();
  });

  it("takes no event for another item, another device's play, even once that item starts", () => {
    const lastPlayed = createLastPlayedBeforePlay();
    lastPlayed.started("item-a");
    lastPlayed.recorded("item-b", EARLIER);
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBe(ITEM_NOW_MS);

    lastPlayed.started("item-b");
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBe(ITEM_NOW_MS);
  });

  it("keeps what an event said when the same item plays again, and takes the next play's event", () => {
    const lastPlayed = createLastPlayedBeforePlay();
    lastPlayed.started("item-a");
    lastPlayed.recorded("item-a", null);
    lastPlayed.started("item-a");
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBeNull();

    lastPlayed.recorded("item-a", EARLIER);
    expect(lastPlayed.shownFor(ITEM_NOW_MS)).toBe(EARLIER_MS);
  });
});

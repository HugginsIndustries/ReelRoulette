import { describe, expect, it } from "vitest";
import { QUEUE_FULL, roomReason } from "../queue/queueFull";
import { countText } from "../text/countText";

describe("roomReason", () => {
  it("gives no reason while the files fit, says the queue is full with no room, and names how many fit with some", () => {
    expect([roomReason(1, 1), roomReason(0, 0)]).toEqual([null, null]);
    expect([roomReason(1, 0), roomReason(3, -1)]).toEqual([QUEUE_FULL, QUEUE_FULL]);
    for (const room of [1, 3]) {
      const reason = roomReason(room + 1, room)!;
      expect([reason === QUEUE_FULL, reason.match(/\d+/)?.[0]]).toEqual([false, String(room)]);
    }
  });

  it("groups the number of files that fit as the other counts do", () => {
    expect(roomReason(2000, 1234)!.includes(countText(1234, "more file"))).toBe(true);
  });
});

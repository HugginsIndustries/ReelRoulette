import type { RandomCycle } from "../state/appStore";

/**
 * A `POST /api/random` answer: the picked item, or null when nothing is eligible, with the profile's cycle numbers,
 * by default one picked of one eligible with a pick and none without. A session's start answers with the item beside
 * its session, so item fixtures stay unwrapped.
 */
export function randomAnswer(item: unknown, cycle: RandomCycle = answerCycle(item)): Response {
  return new Response(JSON.stringify({ item, cycle }), { headers: { "Content-Type": "application/json" } });
}

/** The cycle numbers `randomAnswer` gives by default. */
export function answerCycle(item: unknown): RandomCycle {
  return { picked: item ? 1 : 0, eligible: item ? 1 : 0, remaining: 0 };
}

/**
 * A `POST /api/random/ahead` answer: the picks, in order, none when nothing is eligible, with the profile's cycle
 * numbers, by default none picked of the picks as the eligible files.
 */
export function picksAheadAnswer(items: unknown[], cycle: RandomCycle = { picked: 0, eligible: items.length, remaining: items.length }): Response {
  return new Response(JSON.stringify({ items, cycle }), { headers: { "Content-Type": "application/json" } });
}

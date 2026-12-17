import type { LibraryProjectionItem, MoviePoster } from "../library/libraryProjectionModel";
import type { PlaybackItem, PlayingItem } from "./appStore";

/**
 * One place in the queue: its item, as its latest session's answer, the random pick that found it, or the library read
 * that queued it gave it, and its pictures as a library read gave them, when one did. The key, unique within the page,
 * tells two entries of one item apart.
 */
export interface QueueEntry {
  readonly key: number;
  readonly item: PlaybackItem;
  /** The thumbnail's version, which its URL carries, when known. */
  readonly thumbnailVersion: string | null;
  /** Whether the item has a thumbnail, when a library read said, so its tile asks for none it hasn't. */
  readonly hasThumbnail?: boolean;
  /** The thumbnail's size in pixels, when a library read gave one, so its tile takes its shape before it loads. */
  readonly thumbnailSize?: PictureSize;
  /**
   * A movie's poster, which its tile shows in place of its thumbnail while Show movie posters is on, or null, when a
   * library read said.
   */
  readonly poster?: MoviePoster | null;
}

/** A picture's width and height in pixels. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** An item to queue, before it has a key. */
export type QueuedItem = Omit<QueueEntry, "key">;

/** What an entry knows of its item's pictures: its thumbnail, and a movie's poster. */
export type EntryPictures = Pick<QueueEntry, "thumbnailVersion" | "hasThumbnail" | "thumbnailSize" | "poster">;

/**
 * What the Library read of an item's pictures, as its entry keeps them: its thumbnail, with its size only while it has
 * one with a size, and a movie's poster, or null.
 */
export function picturesOf(item: LibraryProjectionItem): EntryPictures {
  const { thumbnailWidth: width, thumbnailHeight: height } = item;
  return {
    thumbnailVersion: item.thumbnailVersion,
    hasThumbnail: item.hasThumbnail,
    ...(item.hasThumbnail && width && height ? { thumbnailSize: { width, height } } : {}),
    poster: item.poster
  };
}

/** The entry with `pictures` in place of what it knew of its pictures. */
export function withPictures(entry: QueueEntry, pictures: EntryPictures): QueueEntry {
  const { thumbnailVersion: _version, hasThumbnail: _has, thumbnailSize: _size, poster: _poster, ...rest } = entry;
  return { ...rest, ...pictures };
}

/**
 * The queue: its entries, played and to play, and the index of the playing entry, or with nothing playing, of the entry
 * last played, or -1 while the queue counts as not started: before any entry has played, and once Stop or a playlist's
 * Load forgot its place.
 */
export interface QueueState {
  readonly entries: readonly QueueEntry[];
  readonly index: number;
  /**
   * How many of the last entries are picks: random picks made ahead of time while Autoplay is on, as Picks fill the queue
   * ahead says, the tail after everything the user queued. Picks never reach the index, as `withPickRule` keeps them, so
   * a pick that plays, and every pick before it, is an ordinary entry.
   */
  readonly picks: number;
}

export const EMPTY_QUEUE: QueueState = { entries: [], index: -1, picks: 0 };

/**
 * The queue with no more picks than follow the index, so picks never reach it: a pick that plays, by a step or a tap,
 * becomes an ordinary entry, and so does every pick before it, as Picks are edited like queue entries says.
 */
export function withPickRule(queue: QueueState): QueueState {
  const picks = Math.max(0, Math.min(queue.picks, queue.entries.length - queue.index - 1));
  return picks === queue.picks ? queue : { ...queue, picks };
}

/** Where the picks start: the index of the first pick, or the queue's length with none. */
export function pickStart(queue: QueueState): number {
  return queue.entries.length - queue.picks;
}

/**
 * The picks of `before` that are ordinary entries of `after`, in its order, as A pick counts when it joins the queue says
 * they join it: by a step or a tap reaching them, with the picks before a tapped one, or by Play next, Add to queue, or a
 * drag moving them. Entries are told apart by key, so a pick removed, trimmed, or replaced with the queue joins nothing.
 */
export function picksJoining(before: QueueState, after: QueueState): QueueEntry[] {
  if (before.picks === 0) {
    return [];
  }
  const picks = new Set(before.entries.slice(pickStart(before)).map((entry) => entry.key));
  return after.entries.slice(0, pickStart(after)).filter((entry) => picks.has(entry.key));
}

/** `entries` joining the queue's end as picks, after the picks already there. */
export function appendPicks(queue: QueueState, entries: readonly QueueEntry[]): QueueState {
  return entries.length === 0 ? queue : { ...queue, entries: [...queue.entries, ...entries], picks: queue.picks + entries.length };
}

/** The queue with only its first `keep` picks, those after them dropped from the tail's end. */
export function trimPicks(queue: QueueState, keep: number): QueueState {
  const kept = Math.max(0, Math.min(keep, queue.picks));
  return kept === queue.picks ? queue : { ...queue, entries: queue.entries.slice(0, queue.entries.length - queue.picks + kept), picks: kept };
}

/** The most entries the queue holds until the server's Max queue size is read: the server's own default. */
export const STARTING_QUEUE_LIMIT = 999;

/**
 * How many more of the user's entries the queue takes within `limit`, the most it holds: what the limit leaves beside
 * its ordinary entries, since the user's additions drop picks first, as Picks give way to the user's files says, and with
 * `dropOldest`, the played entries before the index too, since they make room as entries join a full queue. A queue past
 * a limit lowered under it has none, until enough leave.
 */
export function queueRoom(queue: QueueState, dropOldest: boolean, limit: number): number {
  return pickRoom(queue, dropOldest, limit) + queue.picks;
}

/** How many more picks the queue takes within `limit`: as `queueRoom` says, but with its picks counted toward it. */
export function pickRoom(queue: QueueState, dropOldest: boolean, limit: number): number {
  return limit - queue.entries.length + (dropOldest ? Math.max(0, queue.index) : 0);
}

/**
 * The queue with room for `count` more entries within `limit`, made by taking out as few of the oldest played entries,
 * those before the index, as that needs, and never more of them than there are.
 */
export function withRoom(queue: QueueState, count: number, limit: number): QueueState {
  const drop = Math.min(queue.entries.length + count - limit, Math.max(0, queue.index));
  return drop > 0 ? { entries: queue.entries.slice(drop), index: queue.index - drop, picks: queue.picks } : queue;
}

/** An item the Library read, as the queue holds it. */
export function queuedFromLibrary(item: LibraryProjectionItem): QueuedItem {
  return {
    item: {
      id: item.fullPath ?? "",
      itemId: item.id,
      fileName: item.fileName,
      ...(item.metadata.title ? { title: item.metadata.title } : {}),
      mediaType: item.mediaType,
      durationSeconds: item.durationSeconds,
      integratedLoudness: item.integratedLoudness,
      peakDb: item.peakDb,
      isFavorite: item.isFavorite,
      isBlacklisted: item.isBlacklisted,
      rating: item.rating,
      resumePosition: item.resumePosition
    },
    ...picturesOf(item)
  };
}

/** The playing item's details, without its stream, as its entry keeps them. */
export function playbackItemOf(playing: PlayingItem): PlaybackItem {
  const { stream: _stream, ...item } = playing;
  return item;
}

/** The playing item for an entry, before its session starts: a copy of the entry's item, without a stream. */
export function playingItemOf(entry: QueueEntry): PlayingItem {
  return { ...entry.item, stream: null };
}

/** The entry with `key`'s place, or -1 when the queue has none. */
export function entryIndex(queue: QueueState, key: number): number {
  return queue.entries.findIndex((entry) => entry.key === key);
}

/** Where entries join the queue: next, right after the index; at the end; or before the entry with a key. */
export type QueuePlace = "next" | "end" | { readonly before: number };

/**
 * The index entries joining at `place` go in at: next, right after the index, so at the front of a queue that hasn't
 * started; at the end, after the last entry the user queued but before the picks, as Picks give way to the user's files
 * says; or at the entry `before` names, or at the front once it has left, as the oldest entries leave first, so a place
 * kept while the queue changes still lands where it was, and before the picks for a pick.
 */
export function placeIndex(queue: QueueState, place: QueuePlace): number {
  if (place === "next") return queue.index + 1;
  if (place === "end") return pickStart(queue);
  return Math.min(pickStart(queue), Math.max(0, entryIndex(queue, place.before)));
}

/**
 * `place`, but the end for a place before a pick: the tail's start, which the end names however the picks change, so it
 * holds once that pick is taken out, as a file the user adds takes out its own pick.
 */
export function tailPlace(queue: QueueState, place: QueuePlace): QueuePlace {
  return typeof place === "object" && entryIndex(queue, place.before) >= pickStart(queue) ? "end" : place;
}

/**
 * `entries` put in at `at`, the index moving with the entry it marks when they go in before it. They're ordinary
 * entries, and so is any pick before them, so only the picks after them stay picks.
 */
export function insertEntries(queue: QueueState, at: number, entries: readonly QueueEntry[]): QueueState {
  const list = [...queue.entries];
  list.splice(at, 0, ...entries);
  return {
    entries: list,
    index: queue.index >= at ? queue.index + entries.length : queue.index,
    picks: Math.max(0, Math.min(queue.picks, queue.entries.length - at))
  };
}

/**
 * The place in `kept`, what stays of `entries`, of the entry at `at` in `entries`, or once it's gone, of the nearest entry
 * before it that stays, or -1 when none does.
 */
function keptPlace(entries: readonly QueueEntry[], kept: readonly QueueEntry[], at: number): number {
  const keys = new Set(kept.map((entry) => entry.key));
  for (let index = Math.min(at, entries.length - 1); index >= 0; index--) {
    const key = entries[index]!.key;
    if (keys.has(key)) {
      return kept.findIndex((entry) => entry.key === key);
    }
  }
  return -1;
}

/**
 * Takes out the entries `drop` names, but not the playing one. The index stays with its entry, or once that entry, the
 * one last played with nothing playing, is taken out, goes to the nearest entry before it that stays, so the entry that
 * followed it plays next. The picks that stay stay picks.
 */
function dropEntries(queue: QueueState, drop: (entry: QueueEntry) => boolean, playing: boolean): QueueState {
  const start = pickStart(queue);
  const entries: QueueEntry[] = [];
  let picks = 0;
  queue.entries.forEach((entry, at) => {
    if (!drop(entry) || (playing && at === queue.index)) {
      entries.push(entry);
      picks += at >= start ? 1 : 0;
    }
  });
  return entries.length === queue.entries.length ? queue : withPickRule({ entries, index: keptPlace(queue.entries, entries, queue.index), picks });
}

/** Takes out the entries with `keys`, but not the playing one, as `dropEntries` says. Null when nothing can be taken out. */
export function removeEntries(queue: QueueState, keys: ReadonlySet<number>, playing: boolean): QueueState | null {
  const next = dropEntries(queue, (entry) => keys.has(entry.key), playing);
  return next === queue ? null : next;
}

/** Takes out every entry of the items `itemIds` names, but not the playing one, as `dropEntries` says. */
export function dropItems(queue: QueueState, itemIds: ReadonlySet<string>, playing: boolean): QueueState {
  return dropEntries(queue, (entry) => itemIds.has(entry.item.itemId), playing);
}

/**
 * Takes out the picks of the items `itemIds` names, as a file the user adds or plays takes out its pick, as Picks give way
 * to the user's files says, so the file is queued once, where the user put it.
 */
export function dropPicksOf(queue: QueueState, itemIds: ReadonlySet<string>): QueueState {
  const keys = new Set(queue.entries.slice(pickStart(queue)).flatMap((entry) => (itemIds.has(entry.item.itemId) ? [entry.key] : [])));
  return keys.size === 0 ? queue : dropEntries(queue, (entry) => keys.has(entry.key), true);
}

/**
 * `items` joining `entries`, the queue's ordinary ones, split by whether their file is already anywhere among them, played
 * entries included, each part in the items' order. Picks aren't counted, since a file the user adds takes its pick out.
 */
export function splitQueued(entries: readonly QueueEntry[], items: readonly QueuedItem[]): { queued: QueuedItem[]; unqueued: QueuedItem[] } {
  const ids = new Set(entries.map((entry) => entry.item.itemId));
  const queued: QueuedItem[] = [];
  const unqueued: QueuedItem[] = [];
  for (const joining of items) {
    (ids.has(joining.item.itemId) ? queued : unqueued).push(joining);
  }
  return { queued, unqueued };
}

/**
 * The keys of `entries`' duplicates, the queue's: each copy of a file after its first, played entries included, though
 * the entry `keptKey`, the playing one's, is the copy its file keeps wherever it sits, so its file's other copies, earlier
 * ones included, are the duplicates. In queue order.
 */
export function duplicateKeys(entries: readonly QueueEntry[], keptKey: number | null): number[] {
  const keptItemId = entries.find((entry) => entry.key === keptKey)?.item.itemId;
  const seen = new Set<string>();
  return entries.flatMap(({ key, item: { itemId } }) => {
    if (itemId === keptItemId) {
      return key === keptKey ? [] : [key];
    }
    if (seen.has(itemId)) {
      return [key];
    }
    seen.add(itemId);
    return [];
  });
}

/**
 * Moves the entries with `keys` together, as one block in their queue order, to `to`: how many of the entries that don't
 * move come before the block once moved, so one entry moved goes to `to` itself, but no further than the picks that stay,
 * which it lands just before. The block is ordinary entries, the picks in it included, as Picks are edited like queue
 * entries says. The index stays with the entry it marks.
 */
export function moveEntries(queue: QueueState, keys: ReadonlySet<number>, to: number): QueueState {
  const moving = queue.entries.filter((entry) => keys.has(entry.key));
  if (moving.length === 0) {
    return queue;
  }
  const start = pickStart(queue);
  const rest = queue.entries.filter((entry) => !keys.has(entry.key));
  const picks = queue.entries.filter((entry, at) => at >= start && !keys.has(entry.key)).length;
  const at = Math.max(0, Math.min(to, rest.length - picks));
  const entries = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  if (picks === queue.picks && entries.every((entry, place) => entry === queue.entries[place])) {
    return queue;
  }
  const marked = queue.entries[queue.index]?.key;
  return { entries, index: marked === undefined ? queue.index : entries.findIndex((entry) => entry.key === marked), picks };
}

/**
 * `entries` as the queue, with the entry at the queue's index kept in place of one of them: the copy of its item at the
 * same count, so the queue's second copy of the item takes the place of `entries`' second, or of their last when they
 * hold fewer, and no picks. Null when the index marks no entry or `entries` don't hold its item.
 */
export function keepingIndexEntry(queue: QueueState, entries: readonly QueueEntry[]): QueueState | null {
  const kept = queue.entries[queue.index];
  if (!kept) {
    return null;
  }
  const itemId = kept.item.itemId;
  const copy = queue.entries.slice(0, queue.index).filter((entry) => entry.item.itemId === itemId).length;
  const places = entries.flatMap((entry, at) => (entry.item.itemId === itemId ? [at] : []));
  if (places.length === 0) {
    return null;
  }
  const at = places[Math.min(copy, places.length - 1)]!;
  const list = [...entries];
  list[at] = kept;
  return { entries: list, index: at, picks: 0 };
}

/**
 * Where a step goes: with an entry playing, the entry before or after it, and with nothing playing, the entry after the
 * one last played forward, or that entry again back. Past either end, null, or with `wraps`, as Repeat all has it, where
 * `wrapTarget` says.
 */
export function stepTarget(queue: Pick<QueueState, "entries" | "index">, step: -1 | 1, playing: boolean, wraps: boolean): number | null {
  const target = playing ? queue.index + step : step > 0 ? queue.index + 1 : queue.index;
  if (playing && queue.index < 0) {
    return null;
  }
  if (target >= 0 && target < queue.entries.length) {
    return target;
  }
  return wraps ? wrapTarget(queue, step) : null;
}

/**
 * Where Repeat all takes a step that `stepTarget` finds nothing for: forward to the queue's first entry, and back to its
 * last once the queue has started, since a queue not started, as Stop leaves it, has nothing before its first entry.
 * Null for an empty queue.
 */
export function wrapTarget(queue: Pick<QueueState, "entries" | "index">, step: -1 | 1): number | null {
  if (queue.entries.length === 0) {
    return null;
  }
  if (step > 0) {
    return 0;
  }
  return queue.index >= 0 ? queue.entries.length - 1 : null;
}

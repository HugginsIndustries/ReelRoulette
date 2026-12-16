import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import type { PlaybackItem, PlayingItem } from "./appStore";

/**
 * One place in the queue: its item, as its latest session's answer, the random pick that found it, or the library read
 * that queued it gave it, and its thumbnail as a library read gave it, when one did. The key, unique within the page,
 * tells two entries of one item apart.
 */
export interface QueueEntry {
  readonly key: number;
  readonly item: PlaybackItem;
  /** The thumbnail's version, which its URL carries, when known. */
  readonly thumbnailVersion: string | null;
  /** Whether the item has a thumbnail, when a library read said, so its row asks for none it hasn't. */
  readonly hasThumbnail?: boolean;
  /** The thumbnail's size in pixels, when a library read gave one, so its row takes its height before it loads. */
  readonly thumbnailSize?: ThumbnailSize;
}

/** A thumbnail's width and height in pixels. */
export interface ThumbnailSize {
  readonly width: number;
  readonly height: number;
}

/** An item to queue, before it has a key. */
export type QueuedItem = Omit<QueueEntry, "key">;

/** What an entry knows of its item's thumbnail. */
export type EntryThumbnail = Pick<QueueEntry, "thumbnailVersion" | "hasThumbnail" | "thumbnailSize">;

/** What the Library read of an item's thumbnail, as its entry keeps it: its size only while it has one with a size. */
export function thumbnailOf(item: LibraryProjectionItem): EntryThumbnail {
  const { thumbnailWidth: width, thumbnailHeight: height } = item;
  return {
    thumbnailVersion: item.thumbnailVersion,
    hasThumbnail: item.hasThumbnail,
    ...(item.hasThumbnail && width && height ? { thumbnailSize: { width, height } } : {})
  };
}

/** The entry with `thumbnail` in place of what it knew of its thumbnail. */
export function withThumbnail(entry: QueueEntry, thumbnail: EntryThumbnail): QueueEntry {
  const { thumbnailVersion: _version, hasThumbnail: _has, thumbnailSize: _size, ...rest } = entry;
  return { ...rest, ...thumbnail };
}

/**
 * The queue: its entries, played and to play, and the index of the playing entry, or with nothing playing, of the entry
 * last played, or -1 while the queue counts as not started: before any entry has played, and once Stop or a playlist's
 * Load forgot its place.
 */
export interface QueueState {
  readonly entries: readonly QueueEntry[];
  readonly index: number;
}

export const EMPTY_QUEUE: QueueState = { entries: [], index: -1 };

/** The most entries the queue holds until the server's Max queue size is read: the server's own default. */
export const STARTING_QUEUE_LIMIT = 999;

/**
 * How many more entries the queue takes within `limit`, the most it holds: what the limit leaves, and with `dropOldest`,
 * the played entries before the index too, since they make room as entries join a full queue. A queue past a limit
 * lowered under it has none, until enough leave.
 */
export function queueRoom(queue: QueueState, dropOldest: boolean, limit: number): number {
  return limit - queue.entries.length + (dropOldest ? Math.max(0, queue.index) : 0);
}

/**
 * The queue with room for `count` more entries within `limit`, made by taking out as few of the oldest played entries,
 * those before the index, as that needs, and never more of them than there are.
 */
export function withRoom(queue: QueueState, count: number, limit: number): QueueState {
  const drop = Math.min(queue.entries.length + count - limit, Math.max(0, queue.index));
  return drop > 0 ? { entries: queue.entries.slice(drop), index: queue.index - drop } : queue;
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
    ...thumbnailOf(item)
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

/** `entries` put in at `at`, the index moving with the entry it marks when they go in before it. */
export function insertEntries(queue: QueueState, at: number, entries: readonly QueueEntry[]): QueueState {
  const list = [...queue.entries];
  list.splice(at, 0, ...entries);
  return { entries: list, index: queue.index >= at ? queue.index + entries.length : queue.index };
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
 * followed it plays next.
 */
function dropEntries(queue: QueueState, drop: (entry: QueueEntry) => boolean, playing: boolean): QueueState {
  const entries = queue.entries.filter((entry, at) => !drop(entry) || (playing && at === queue.index));
  return entries.length === queue.entries.length ? queue : { entries, index: keptPlace(queue.entries, entries, queue.index) };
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
 * Moves the entries with `keys` together, as one block in their queue order, to `to`: how many of the entries that don't
 * move come before the block once moved, so one entry moved goes to `to` itself. The index stays with the entry it marks.
 */
export function moveEntries(queue: QueueState, keys: ReadonlySet<number>, to: number): QueueState {
  const moving = queue.entries.filter((entry) => keys.has(entry.key));
  if (moving.length === 0) {
    return queue;
  }
  const rest = queue.entries.filter((entry) => !keys.has(entry.key));
  const at = Math.max(0, Math.min(to, rest.length));
  const entries = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  if (entries.every((entry, place) => entry === queue.entries[place])) {
    return queue;
  }
  const marked = queue.entries[queue.index]?.key;
  return { entries, index: marked === undefined ? queue.index : entries.findIndex((entry) => entry.key === marked) };
}

/**
 * `entries` as the queue, with the entry at the queue's index kept in place of one of them: the copy of its item at the
 * same count, so the queue's second copy of the item takes the place of `entries`' second, or of their last when they
 * hold fewer. Null when the index marks no entry or `entries` don't hold its item.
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
  return { entries: list, index: at };
}

/** Leaves only the playing entry, or nothing with nothing playing. */
export function clearEntries(queue: QueueState, playing: boolean): QueueState {
  const kept = playing ? queue.entries[queue.index] : undefined;
  return kept ? { entries: [kept], index: 0 } : EMPTY_QUEUE;
}

/**
 * Where a step goes: with an entry playing, the entry before or after it, and with nothing playing, the entry after the
 * one last played forward, or that entry again back. Null past either end.
 */
export function stepTarget(queue: QueueState, step: -1 | 1, playing: boolean): number | null {
  const target = playing ? queue.index + step : step > 0 ? queue.index + 1 : queue.index;
  if (playing && queue.index < 0) {
    return null;
  }
  return target >= 0 && target < queue.entries.length ? target : null;
}

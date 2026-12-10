import type { ItemMetadataChange, ItemRatingChange, ItemStateChange, ServerEventPayloads } from "../types/serverContracts";
import { METADATA_FIELDS, type ItemMetadata } from "./itemMetadata";
import { parseUtcMs, type LibraryProjectionItem, type ResumePosition } from "./libraryProjectionModel";

export type PlaybackRecordedPayload = ServerEventPayloads["playbackRecorded"];
export type ResumePositionChangedPayload = ServerEventPayloads["resumePositionChanged"];

/** The loaded tiles by catalog id, built once per event so a batch looks each of its items up at once. */
export type ProjectionItemIndex = ReadonlyMap<string, LibraryProjectionItem>;

export function indexProjectionItems(items: readonly LibraryProjectionItem[]): ProjectionItemIndex {
  return new Map(items.map((item) => [item.id, item]));
}

/** Items are matched by catalog id only, so two files whose paths differ only in case stay apart. */
export function findProjectionItem(
  index: ProjectionItemIndex,
  itemId: string | null | undefined
): LibraryProjectionItem | null {
  const id = itemId != null ? String(itemId).trim() : "";
  if (!id) {
    return null;
  }
  return index.get(id) ?? null;
}

/** Puts the event's favorite and blacklist on the loaded tile with its id, saying whether they changed. */
export function applyItemStateChanged(index: ProjectionItemIndex, payload: ItemStateChange): boolean {
  const item = findProjectionItem(index, payload.itemId);
  if (!item || (item.isFavorite === payload.isFavorite && item.isBlacklisted === payload.isBlacklisted)) {
    return false;
  }
  item.isFavorite = payload.isFavorite;
  item.isBlacklisted = payload.isBlacklisted;
  return true;
}

/** Puts the event's rating on the loaded tile with its id, saying whether it changed. */
export function applyItemRatingChanged(index: ProjectionItemIndex, payload: ItemRatingChange): boolean {
  const item = findProjectionItem(index, payload.itemId);
  if (!item || item.rating === payload.rating) {
    return false;
  }
  item.rating = payload.rating;
  return true;
}

/** Puts the event's metadata, both fields, on the loaded tile with its id, saying whether any changed. */
export function applyItemMetadataChanged(index: ProjectionItemIndex, payload: ItemMetadataChange): boolean {
  const item = findProjectionItem(index, payload.itemId);
  if (!item || sameMetadata(item.metadata, payload.metadata)) {
    return false;
  }
  item.metadata = { ...payload.metadata };
  return true;
}

function sameMetadata(a: ItemMetadata, b: ItemMetadata): boolean {
  return METADATA_FIELDS.every(({ field }) => a[field] === b[field]);
}

/** Puts the event's play count and last played time on the loaded tile with its id, saying whether they changed. */
export function applyPlaybackRecorded(index: ProjectionItemIndex, payload: PlaybackRecordedPayload): boolean {
  const item = findProjectionItem(index, payload.itemId);
  if (!item) {
    return false;
  }

  const lastPlayedUtcMs = parseUtcMs(payload.lastPlayedUtc);
  if (item.playCount === payload.playCount && item.lastPlayedUtcMs === lastPlayedUtcMs) {
    return false;
  }

  item.playCount = payload.playCount;
  item.lastPlayedUtcMs = lastPlayedUtcMs;
  return true;
}

/** Puts the event's place, or none once it was cleared, on the loaded tile with its id, saying whether it changed. */
export function applyResumePositionChanged(index: ProjectionItemIndex, payload: ResumePositionChangedPayload): boolean {
  const item = findProjectionItem(index, payload.itemId);
  if (!item || sameResumePosition(item.resumePosition, payload.position)) {
    return false;
  }
  item.resumePosition = payload.position ? { ...payload.position } : null;
  return true;
}

function sameResumePosition(a: ResumePosition | null, b: ResumePosition | null): boolean {
  return a === b || (a !== null && b !== null && a.positionSeconds === b.positionSeconds && a.durationSeconds === b.durationSeconds);
}

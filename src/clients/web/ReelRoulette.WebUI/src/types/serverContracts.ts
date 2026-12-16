import type { components } from "./openapi.generated";

export type RefreshStatusSnapshot = components["schemas"]["RefreshStatusSnapshot"];
/** Each refresh stage's progress and counts, one member per stage. */
export type RefreshStages = components["schemas"]["RefreshStages"];
export type RefreshKeptSource = components["schemas"]["RefreshKeptSource"];

type Schemas = components["schemas"];

/**
 * One item's favorite and blacklist, and the ones before, as `itemStateChanged` carries them and each item of
 * `bulkItemStateChanged` does, so one change and a batch apply alike.
 */
export type ItemStateChange = Pick<
  Schemas["ItemStateChangedPayload"],
  "itemId" | "isFavorite" | "isBlacklisted" | "previousIsFavorite" | "previousIsBlacklisted"
>;
/** One item's rating and the one before, in stars, as `itemRatingChanged` and each item of `bulkItemRatingChanged` carry them. */
export type ItemRatingChange = Pick<Schemas["ItemRatingChangedPayload"], "itemId" | "rating" | "previousRating">;
/** One item's metadata after a change, as each item of `itemMetadataChanged` carries it, both fields at once. */
export type ItemMetadataChange = Pick<Schemas["ItemMetadataChangedItem"], "itemId" | "metadata">;

/**
 * Each event the server sends on `/api/events`, by name, with its payload schema's name in the contract. It's a value,
 * not only a type, so the event stream listens for every event, whether or not the page handles it.
 */
const SERVER_EVENT_SCHEMAS = {
  itemStateChanged: "ItemStateChangedPayload",
  bulkItemStateChanged: "BulkItemStateChangedPayload",
  itemRatingChanged: "ItemRatingChangedPayload",
  bulkItemRatingChanged: "BulkItemRatingChangedPayload",
  itemMetadataChanged: "ItemMetadataChangedPayload",
  itemsRemoved: "ItemsRemovedPayload",
  playbackRecorded: "PlaybackRecordedPayload",
  resumePositionChanged: "ResumePositionChangedPayload",
  resumePositionsCleared: "ResumePositionsClearedPayload",
  itemTagsChanged: "ItemTagsChangedPayload",
  itemPostersChanged: "ItemPostersChangedPayload",
  tagCatalogChanged: "TagCatalogChangedPayload",
  presetCatalogChanged: "PresetCatalogChangedPayload",
  playlistCatalogChanged: "PlaylistCatalogChangedPayload",
  profilesChanged: "ProfilesChangedPayload",
  randomCycleChanged: "RandomCycleChangedPayload",
  playbackSettingsChanged: "PlaybackSettingsChangedPayload",
  sourceAdded: "SourceAddedPayload",
  sourceUpdated: "SourceUpdatedPayload",
  sourceStateChanged: "SourceStateChangedPayload",
  sourceRemoved: "SourceRemovedPayload",
  refreshStatusChanged: "RefreshStatusChangedPayload",
  resyncRequired: "ResyncRequiredPayload",
  streamOpened: "StreamOpenedPayload"
} as const satisfies Record<string, keyof Schemas>;

type ServerEventSchemas = typeof SERVER_EVENT_SCHEMAS;

export type ServerEventType = keyof ServerEventSchemas;

/** Every event the server sends on `/api/events`. */
export const SERVER_EVENT_TYPES = Object.keys(SERVER_EVENT_SCHEMAS) as ServerEventType[];

/** Each event the server sends on `/api/events`, by name, with its payload. */
export type ServerEventPayloads = { [K in ServerEventType]: Schemas[ServerEventSchemas[K]] };

/**
 * The contract's `*Payload` schemas that no event names. Each such schema is an event payload, so one added to the
 * contract fails the typecheck here, naming it, until it has its event.
 */
type UnmappedPayloads = Exclude<Extract<keyof Schemas, `${string}Payload`>, ServerEventSchemas[ServerEventType]>;
type RequireNone<T extends never> = T;
export type ServerEventPayloadsComplete = RequireNone<UnmappedPayloads>;

/** An event as the stream sends it, with its payload typed as `TPayload`. */
export type ServerEventEnvelope<TPayload = unknown> = Omit<Schemas["ServerEventEnvelope"], "payload"> & { payload: TPayload };

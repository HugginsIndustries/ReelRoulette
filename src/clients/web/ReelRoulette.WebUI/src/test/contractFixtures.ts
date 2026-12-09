import type { FilterSource } from "../filter/filterDialogModel";
import type { components } from "../types/openapi.generated";

/** Answers as the server sends them, with what the contract requires, for tests that name only what they check. */

/**
 * A source as `GET /api/sources` lists it: enabled, with every media type, holding any files, and without a folder unless
 * the test names one.
 */
export function testSource(fields: Pick<FilterSource, "id"> & Partial<FilterSource>): FilterSource {
  return { rootPath: "", isEnabled: true, mediaTypes: "all", contents: "any", ...fields };
}

/** An item as the server sends it: a video in source "s1", never played, not a favorite or blacklisted, without tags. */
export function testItemResponse(
  fields: Partial<components["schemas"]["LibraryProjectionItem"]> = {}
): components["schemas"]["LibraryProjectionItem"] {
  const id = fields.id ?? "item-1";
  return {
    id,
    sourceId: "s1",
    fullPath: `/media/${id}.mp4`,
    relativePath: `${id}.mp4`,
    fileName: `${id}.mp4`,
    mediaType: 0,
    isFavorite: false,
    isBlacklisted: false,
    playCount: 0,
    fingerprintAlgorithm: "sha256",
    fingerprintVersion: 1,
    tagIds: [],
    ...fields
  };
}

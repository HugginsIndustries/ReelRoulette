import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import type { ControlRequests } from "../api/controlRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { compareTagNames } from "../library/tagNameOrder";
import { basenameFromPath } from "../playback/nowPlaying";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection } from "../state/serverConnection";
import { catalogTagsOf, tagsById, type TagCatalog, type TagCatalogSnapshot } from "../tags/tagCatalog";
import { mergeTagIds, tagCatalogChange } from "../tags/tagCatalogChange";
import { tagNameInText } from "../tags/tagNameText";
import { countText } from "../text/countText";
import type { components } from "../types/openapi.generated";

type Schemas = components["schemas"];
type DuplicateApplyResponse = Schemas["DuplicateApplyResponse"];
export type DuplicateFile = Schemas["DuplicateGroupItemResponse"];

/** What a scan covers: the whole library, every enabled source, or one source by its id. */
export type DuplicateScope = { kind: "all" } | { kind: "enabled" } | { kind: "source"; sourceId: string };

/** Where each group starts: keeping every file, or the best one by Select Best's order. */
export type DuplicateDefault = "keepAll" | "best";

/** Where each device keeps where groups start. */
export const DUPLICATE_DEFAULT_KEY = "admin.duplicateDefault";

/** The Duplicates card's line until a scan. */
export const NO_SCAN_YET = "No scan yet.";

/** A group under review: its files and the one kept, by item id, or null for Keep All. */
export interface ReviewGroup {
  files: DuplicateFile[];
  keep: string | null;
}

/**
 * Select Best: the highest-rated file, an unrated one counting below any rating, then the one with the most plays, then
 * the newest by its date created, a file without one counting oldest; the first in the group among equals.
 */
export function bestFile(files: readonly DuplicateFile[]): DuplicateFile {
  const rank = (file: DuplicateFile): [number, number, number] => [
    file.rating ?? -1,
    file.playCount,
    file.dateCreatedUtc ? Date.parse(file.dateCreatedUtc) : Number.NEGATIVE_INFINITY
  ];
  return files.reduce((best, file) => {
    const [a, b] = [rank(file), rank(best)];
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i]! > b[i]! ? file : best;
    }
    return best;
  });
}

/** The files Apply deletes and the groups it changes: every file but the kept one in each group that keeps one. */
export function reviewCounts(groups: readonly ReviewGroup[]): { files: number; groups: number } {
  const chosen = groups.filter((group) => group.keep !== null);
  return { files: chosen.reduce((sum, group) => sum + group.files.length - 1, 0), groups: chosen.length };
}

/** Review's footer: what Apply will delete, or that it deletes nothing. */
export function reviewSummary(counts: { files: number; groups: number }): string {
  return counts.files > 0
    ? `${countText(counts.files, "file")} to delete from ${countText(counts.groups, "group")}; Keep All groups are left as they are.`
    : "Keep All everywhere: nothing will be deleted.";
}

/** The delete button's label, for `files` files to delete: "Delete Files" while there are none. */
export function deleteLabel(files: number): string {
  if (files === 0) return "Delete Files";
  return files === 1 ? "Delete 1 File" : `Delete ${files.toLocaleString()} Files`;
}

/** The question Apply asks first, naming the groups and files to delete. */
export function applyQuestion(counts: { files: number; groups: number }): string {
  return `This permanently deletes the duplicate files you didn't keep from disk.\n\nGroups to process: ${counts.groups.toLocaleString()}\nFiles to delete: ${counts.files.toLocaleString()}`;
}

/** The Duplicates card's line after a scan. */
export function foundLine(groups: readonly { items: readonly unknown[] }[]): string {
  const files = groups.reduce((sum, group) => sum + group.items.length, 0);
  return `Found ${countText(groups.length, "group")} with ${countText(files, "file")}.`;
}

/** The first line of the notice for the files Apply didn't delete, which `last.log` gets alone, naming no file. */
export function notDeletedLead(count: number): string {
  return count === 1 ? "1 file wasn't deleted." : `${countText(count, "file")} weren't deleted.`;
}

/** The notice for the files Apply didn't delete, each by its name with the server's reason, or null when it deleted them all. */
export function notDeletedText(failures: DuplicateApplyResponse["failures"]): string | null {
  if (failures.length === 0) return null;
  return `${notDeletedLead(failures.length)}\n\n${failures.map((failure) => `${basenameFromPath(failure.fullPath)}: ${failure.reason}`).join("\n")}`;
}

/** A file's folder: its path without its name and the separator before it. */
export function folderOfPath(path: string): string {
  const name = basenameFromPath(path);
  return path.slice(0, path.length - name.length).replace(/[\\/]+$/, "") || path;
}

/** A file's size in binary units, as file managers show them: "640 KB", "812 MB", or "1.4 GB". */
export function fileSizeText(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb)).toLocaleString()} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${Math.round(mb).toLocaleString()} MB`;
  return `${(mb / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} GB`;
}

/** A file card's plays, with Favorite or Blacklisted after them when they apply. */
export function playsLine(file: DuplicateFile): string {
  return [countText(file.playCount, "play"), file.isFavorite ? "Favorite" : null, file.isBlacklisted ? "Blacklisted" : null].filter(Boolean).join(" · ");
}

/**
 * A file's tags, named from the tag catalog by id, each with its category when another category has a tag of its
 * name, as "Comedy (Genre)", in name order. An id the catalog lacks, such as a tag another device deleted, has no name
 * to show and is left out, as is every tag without a catalog.
 */
export function fileTagsInText(file: DuplicateFile, catalog: TagCatalogSnapshot | null): string[] {
  if (!catalog) {
    return [];
  }
  return catalogTagsOf(file.tagIds, tagsById(catalog))
    .map((tag) => tagNameInText(tag, catalog))
    .sort(compareTagNames);
}

/** A file card's tags, named from the tag catalog by id, or that it has none. */
export function tagsLine(file: DuplicateFile, catalog: TagCatalogSnapshot | null): string {
  const names = fileTagsInText(file, catalog);
  return names.length > 0 ? `Tags: ${names.join(", ")}` : "No tags";
}

/**
 * Duplicate review: the Duplicates card's scope, where groups start, which each device keeps, its line, and the review a
 * scan opens over admin's contents, whose Apply deletes the files not kept after a confirmation.
 */
export interface DuplicateReview {
  readonly scope: ReadonlySignal<DuplicateScope>;
  readonly startsAt: ReadonlySignal<DuplicateDefault>;
  /** The card's line: no scan yet, what the last scan found, or what the last Apply deleted. */
  readonly line: ReadonlySignal<string>;
  /** True while a scan's answer is awaited. */
  readonly scanning: ReadonlySignal<boolean>;
  /** The groups under review, or null while review doesn't show. */
  readonly groups: ReadonlySignal<ReviewGroup[] | null>;
  /** The tag catalog, which names the files' tags, or null before it has loaded. */
  readonly tagCatalog: ReadonlySignal<TagCatalogSnapshot | null>;
  /** Whether review shows its groups, whose files' tags the catalog names, so it loads while they show. */
  readonly needsTagCatalog: ReadonlySignal<boolean>;
  setScope(scope: DuplicateScope): void;
  setStartsAt(start: DuplicateDefault): void;
  /** Scans the scope, and opens review on the groups found, each starting where this device's default says. */
  scan(): Promise<void>;
  /** Keeps `itemId` in the group at `index`, or every file with null. */
  keep(index: number, itemId: string | null): void;
  /** Back to admin, as the back arrow, Cancel, and Android's back gesture go, deleting nothing. */
  close(): void;
  /** Asks first, then deletes every file not kept in each group that keeps one, and goes back to admin. */
  apply(): Promise<void>;
}

export interface DuplicateReviewOptions {
  control: ControlRequests;
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  device: DeviceStore;
  /** The tag catalog, which names the files' tags, loaded with each scan. */
  tagCatalog: Pick<TagCatalog, "catalog" | "ensureLoaded">;
  /** The server's events, whose catalog changes move a merged tag's id on the files under review. */
  connection: Pick<ServerConnection, "on">;
  /** A Your actions popup. */
  done(text: string): void;
  /** A failed request, as admin words and shows it. */
  failed(what: string, error: unknown): void;
}

function isDuplicateDefault(value: unknown): value is DuplicateDefault {
  return value === "keepAll" || value === "best";
}

/** The scan request's scope for `scope`. */
function scanRequest(scope: DuplicateScope): Schemas["DuplicateScanRequest"] {
  switch (scope.kind) {
    case "all":
      return { scope: "AllSources" };
    case "enabled":
      return { scope: "AllEnabledSources" };
    case "source":
      return { scope: "CurrentSource", sourceId: scope.sourceId };
  }
}

export function createDuplicateReview({ control, dialogs, device, tagCatalog, connection, done, failed }: DuplicateReviewOptions): DuplicateReview {
  const scope = signal<DuplicateScope>({ kind: "all" });
  const startsAt = signal(device.read(DUPLICATE_DEFAULT_KEY, "keepAll", isDuplicateDefault));
  const line = signal(NO_SCAN_YET);
  const scanning = signal(false);
  const groups = signal<ReviewGroup[] | null>(null);

  // A merged tag's files hold the tag merged into now, which their cards name in its place.
  connection.on("tagCatalogChanged", (payload) => {
    const current = groups.peek();
    const { merges } = tagCatalogChange(payload);
    if (!current || merges.size === 0) {
      return;
    }
    const next = current.map((group) => {
      const files = group.files.map((file) => {
        const tagIds = mergeTagIds(file.tagIds, merges);
        return tagIds === file.tagIds ? file : { ...file, tagIds: [...tagIds] };
      });
      return files.every((file, index) => file === group.files[index]) ? group : { ...group, files };
    });
    if (next.some((group, index) => group !== current[index])) {
      groups.value = next;
    }
  });
  /** Counts each close, so a scan's answer that comes after review was closed, as when admin closes, is dropped. */
  let closes = 0;

  return {
    scope,
    startsAt,
    line,
    scanning,
    groups,
    tagCatalog: tagCatalog.catalog,
    needsTagCatalog: computed(() => groups.value !== null),

    setScope(next) {
      scope.value = next;
    },

    setStartsAt(start) {
      startsAt.value = start;
      device.write(DUPLICATE_DEFAULT_KEY, start);
    },

    async scan() {
      if (scanning.peek()) return;
      scanning.value = true;
      const closed = closes;
      try {
        // The files' tags show by their names in the catalog, so review opens once both have loaded.
        const [answer] = await Promise.all([control.post("/api/duplicates/scan", scanRequest(scope.peek())), tagCatalog.ensureLoaded()]);
        if (closes !== closed) return;
        const best = startsAt.peek() === "best";
        batch(() => {
          line.value = foundLine(answer.groups);
          groups.value = answer.groups.length > 0 ? answer.groups.map((group) => ({ files: group.items, keep: best ? bestFile(group.items).itemId : null })) : null;
        });
      } catch (error) {
        failed("Scanning for duplicates failed", error);
      } finally {
        scanning.value = false;
      }
    },

    keep(index, itemId) {
      const current = groups.peek();
      if (!current?.[index]) return;
      groups.value = current.map((group, i) => (i === index ? { ...group, keep: itemId } : group));
    },

    close() {
      closes += 1;
      groups.value = null;
    },

    async apply() {
      const current = groups.peek();
      if (!current) return;
      const counts = reviewCounts(current);
      if (counts.files === 0) return;
      const confirmed = await dialogs.confirm({ message: applyQuestion(counts), confirmLabel: deleteLabel(counts.files), danger: true });
      if (!confirmed || groups.peek() !== current) return;
      const selections = current
        .filter((group): group is ReviewGroup & { keep: string } => group.keep !== null)
        .map((group) => ({ keepItemId: group.keep, itemIds: group.files.map((file) => file.itemId) }));
      try {
        const answer = await control.post("/api/duplicates/apply", { selections } satisfies Schemas["DuplicateApplyRequest"]);
        batch(() => {
          groups.value = null;
          line.value = `Deleted ${countText(answer.deletedOnDisk, "file")}.`;
        });
        done(`Deleted ${countText(answer.deletedOnDisk, "duplicate file")}.`);
        const kept = notDeletedText(answer.failures);
        if (kept) void dialogs.notice(kept, notDeletedLead(answer.failures.length));
      } catch (error) {
        failed("Deleting the duplicate files failed", error);
      }
    }
  };
}

import { signal, type ReadonlySignal } from "@preact/signals";
import type { ControlRequests } from "../api/controlRequest";
import { HttpStatusError, ServerUnreachableError } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { whenText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import { saveFile } from "../ui/saveFile";
import { REFRESH_RUNNING_REASON } from "./adminModel";

type LibraryImportUploadResponse = components["schemas"]["LibraryImportUploadResponse"];
/** A source of an uploaded library: its name, and its folder on the machine the library came from. */
export type ImportSource = components["schemas"]["LibraryImportSource"];
type LibraryImportRequest = components["schemas"]["LibraryImportRequest"];
type LibraryBackupListResponse = components["schemas"]["LibraryBackupListResponse"];
export type LibraryBackup = components["schemas"]["LibraryBackupResponse"];
export type SourceRemap = components["schemas"]["SourceRemap"];

/** The library export's route, which writes a standalone copy of the live catalog. */
export const EXPORT_PATH = "/api/library/catalog-checkpoint";

/** The library import's routes: the file's upload, the replace, and the upload's removal when the import is canceled. */
export const IMPORT_UPLOAD_PATH = "/api/library/import/upload";
export const IMPORT_PATH = "/api/library/import";
export const IMPORT_CANCEL_PATH = "/api/library/import/cancel";

/** The backups a restore can open, which the Backups card lists. */
export const BACKUPS_PATH = "/api/library/backups";

/** The code of an upload's refusal for a file that isn't a ReelRoulette library. */
const NOT_A_LIBRARY = "not_a_library";

/** The name a download goes by when its response names none. */
const EXPORT_FALLBACK_NAME = "library.db";

/**
 * The file name a `Content-Disposition` header suggests, its UTF-8 `filename*` first, as the server sends both, or null
 * when it names none.
 */
export function attachmentName(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]!.trim());
    } catch {
      // A name that doesn't decode falls back to the plain one.
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  const name = (plain?.[2] ?? plain?.[1])?.trim();
  return name ? name : null;
}

/** A downloaded file's body. A connection lost while it is read throws a `ServerUnreachableError`, as for a request. */
async function readFile(response: Response): Promise<Blob> {
  try {
    return await response.blob();
  } catch (error) {
    // The browser's own wording of a dropped connection, a `TypeError`, isn't written for users.
    if (error instanceof TypeError) throw new ServerUnreachableError();
    throw error;
  }
}

/**
 * Where the library import is, as the card's import line says it, named by its file: none yet, its upload's percent,
 * uploaded and waiting for its source folders, replacing the library, or how it ended, imported at `atMs`.
 */
export type ImportLine =
  | { kind: "none" }
  | { kind: "uploading"; file: string; percent: number }
  | { kind: "uploaded" | "importing" | "canceled" | "notLibrary" | "failed"; file: string }
  | { kind: "imported"; file: string; atMs: number };

/** The card's import line, with an import's time as the bell shows times. */
export function importLineText(line: ImportLine, nowMs: number, showSeconds: boolean): string {
  switch (line.kind) {
    case "none":
      return "No import in progress.";
    case "uploading":
      return `Uploading ${line.file}: ${line.percent}%`;
    case "uploaded":
      return `Uploaded ${line.file}. Choose its source folders to import it.`;
    case "importing":
      return `Importing ${line.file}…`;
    case "imported":
      return `Imported ${line.file} at ${whenText(line.atMs, nowMs, showSeconds)}.`;
    case "canceled":
      return `Import of ${line.file} canceled. The library wasn't changed.`;
    case "notLibrary":
      return notLibraryText(line.file);
    case "failed":
      return `Import of ${line.file} failed. The library wasn't changed.`;
  }
}

function notLibraryText(file: string): string {
  return `${file} isn't a ReelRoulette library. The library wasn't changed.`;
}

/** An upload's progress as a whole percent, never 100 before it has all gone. */
export function uploadPercent(fraction: number): number {
  return Math.max(0, Math.min(100, Math.floor(fraction * 100)));
}

/**
 * The remap an import sends: each source whose field holds a path, its old folder pointed at that path, trimmed. A field
 * left empty keeps its source's folder, so it isn't sent.
 */
export function remapEntries(sources: readonly ImportSource[], typed: readonly string[]): SourceRemap[] {
  return sources.flatMap((source, index) => {
    const to = (typed[index] ?? "").trim();
    return to ? [{ from: source.rootPath, to }] : [];
  });
}

/**
 * A backup's label in the restore list: when it was made, as the bell shows times, then what it came before, for one an
 * import or a restore took, or "(daily)" for one only daily retention keeps.
 */
export function backupLabel(backup: LibraryBackup, nowMs: number, showSeconds: boolean): string {
  const when = whenText(Date.parse(backup.createdAt), nowMs, showSeconds);
  if (backup.takenBefore) return `${when} (before ${backup.takenBefore})`;
  return backup.daily ? `${when} (daily)` : when;
}

/** What replaces the library on this page now, which disables the card's other replace: an import or a restore. */
export type TransferBusy = "import" | "restore" | null;

/** Why Import Library can't start now: while a refresh runs, or while this page imports or restores. Null while it can. */
export function importReason(refreshRunning: boolean, busy: TransferBusy): string | null {
  if (refreshRunning) return REFRESH_RUNNING_REASON;
  if (busy === "import") return "An import is running.";
  if (busy === "restore") return "A restore is running.";
  return null;
}

/** An uploaded library waiting for its sources to be pointed at folders on this server. */
export interface RemapRequest {
  file: string;
  /** Its sources, ordered by name as the server lists them. */
  sources: readonly ImportSource[];
}

/** The library transfer card's Export Library and Import Library…, and the Backups card's restore list. */
export interface LibraryTransfer {
  /** What replaces the library on this page now. */
  readonly busy: ReadonlySignal<TransferBusy>;
  /** The card's import line, which keeps how the last import ended while the page lives. */
  readonly line: ReadonlySignal<ImportLine>;
  /** The uploaded library whose source folders the import dialog asks for, while it shows, or null. */
  readonly remap: ReadonlySignal<RemapRequest | null>;
  /** The backups a restore can open, as the server lists them, or null until they have been read. */
  readonly backups: ReadonlySignal<LibraryBackup[] | null>;
  /** Reads the backups again; a failure shows in the notice unless `quiet`, as for the reads admin repeats. */
  loadBackups(quiet: boolean): Promise<void>;
  /**
   * Restore…, on a backup's row or in its menu: asks first, naming the backup by `label`, then replaces the library with
   * the backup, the server backing up the current one first, and reads the backups again.
   */
  restore(backup: LibraryBackup, label: string): Promise<void>;
  /**
   * Export Library: downloads the server's copy of the library, popping up its name, dated by the server, once the
   * server has written it, and saves it as a plain download.
   */
  exportLibrary(): Promise<void>;
  /**
   * Import Library…, with the file chosen: uploads it, its progress on the import line, then asks for its source folders
   * in the import dialog, or straight away to replace the library when it has none, and replaces the library with it.
   * A file that isn't a library shows in a notice, and a cancel removes the upload from the server.
   */
  importLibrary(file: File): Promise<void>;
  /**
   * The import dialog's Import: asks to replace the library, and on Replace closes the dialog and imports with `remap`.
   * Cancel there leaves the dialog open.
   */
  replace(remap: SourceRemap[]): Promise<void>;
  /** The import dialog's Cancel, Escape, or a click outside: cancels the import waiting in the dialog. */
  cancelRemap(): void;
  /**
   * Admin closing: cancels the import while its file uploads, ending the upload, or while the import dialog asks for
   * its source folders, so nothing of it waits for admin to open again. One whose replace was asked for goes on.
   */
  cancelImport(): void;
}

export interface LibraryTransferOptions {
  control: ControlRequests;
  dialogs: Pick<Dialogs, "notice" | "confirm">;
  done(text: string): void;
  failed(what: string, error: unknown, quiet?: boolean): void;
}

export function createLibraryTransfer({ control, dialogs, done, failed }: LibraryTransferOptions): LibraryTransfer {
  const busy = signal<TransferBusy>(null);
  const line = signal<ImportLine>({ kind: "none" });
  const remap = signal<RemapRequest | null>(null);
  const backups = signal<LibraryBackup[] | null>(null);
  /** Settles the import dialog's question: the remap to import with, or null when it was canceled. */
  let answerRemap: ((answer: SourceRemap[] | null) => void) | null = null;
  /** True while the dialog's Import asks to replace the library, so a second press asks nothing more. */
  let confirming = false;
  /** Ends the import's upload, while its file uploads. */
  let uploading: AbortController | null = null;

  async function loadBackups(quiet: boolean): Promise<void> {
    try {
      backups.value = (await control.get<LibraryBackupListResponse>(BACKUPS_PATH)).backups;
    } catch (error) {
      failed("Reading the backups failed", error, quiet);
    }
  }

  function replaceConfirmed(file: string): Promise<boolean> {
    return dialogs.confirm({
      message: `Replace the library with ${file}? The current library is kept aside until the new one opens.`,
      confirmLabel: "Replace",
      danger: true
    });
  }

  /** Shows the import dialog for `request` and answers its remap, or null when it is canceled. */
  function askRemap(request: RemapRequest): Promise<SourceRemap[] | null> {
    return new Promise((resolve) => {
      answerRemap = resolve;
      remap.value = request;
    });
  }

  function settleRemap(answer: SourceRemap[] | null): void {
    const settle = answerRemap;
    answerRemap = null;
    remap.value = null;
    settle?.(answer);
  }

  /** Says the import of `name` was canceled, and has the server drop its upload. */
  async function canceled(name: string): Promise<void> {
    line.value = { kind: "canceled", file: name };
    // The server drops the upload with its next upload or start anyway, so a failure here says nothing.
    await control.post(IMPORT_CANCEL_PATH).catch(() => undefined);
  }

  /**
   * Uploads `file`, answering its sources, or null once a file that isn't a library has shown in a notice, or
   * once an upload `cancelImport` ended has been canceled.
   */
  async function upload(file: File): Promise<readonly ImportSource[] | null> {
    const name = file.name;
    const abort = new AbortController();
    uploading = abort;
    let sources: readonly ImportSource[] = [];
    try {
      const answer = await control.upload<LibraryImportUploadResponse>(
        IMPORT_UPLOAD_PATH,
        file,
        (fraction) => {
          line.value = { kind: "uploading", file: name, percent: uploadPercent(fraction) };
        },
        abort.signal
      );
      sources = answer?.sources ?? [];
    } catch (error) {
      if (!abort.signal.aborted) {
        if (!(error instanceof HttpStatusError) || error.code !== NOT_A_LIBRARY) throw error;
        line.value = { kind: "notLibrary", file: name };
        void dialogs.notice(notLibraryText(name), "The file chosen to import isn't a ReelRoulette library.");
        return null;
      }
    } finally {
      uploading = null;
    }
    // Ended as it finished, the upload may have reached the server whole, so the server is asked to drop it either way.
    if (abort.signal.aborted) {
      await canceled(name);
      return null;
    }
    return sources;
  }

  /** Asks for the sources' folders in the import dialog, or with none to choose, only whether to replace the library. */
  async function chooseRemap(name: string, sources: readonly ImportSource[]): Promise<SourceRemap[] | null> {
    if (sources.length > 0) {
      line.value = { kind: "uploaded", file: name };
      return askRemap({ file: name, sources });
    }
    // The line keeps the upload's last state while the question shows, since there is nothing to choose.
    line.value = { kind: "uploading", file: name, percent: 100 };
    return (await replaceConfirmed(name)) ? [] : null;
  }

  async function runImport(file: File): Promise<void> {
    const name = file.name;
    try {
      line.value = { kind: "uploading", file: name, percent: 0 };
      const sources = await upload(file);
      if (sources === null) return;
      const chosen = await chooseRemap(name, sources);
      if (chosen === null) {
        await canceled(name);
        return;
      }
      line.value = { kind: "importing", file: name };
      await control.post(IMPORT_PATH, { remap: chosen } satisfies LibraryImportRequest);
      line.value = { kind: "imported", file: name, atMs: Date.now() };
      done(`Imported ${name}. Connected clients reload the library.`);
      // The backup of the library it replaced now heads the restore list.
      await loadBackups(true);
    } catch (error) {
      line.value = { kind: "failed", file: name };
      failed(`Importing ${name} failed`, error);
    }
  }

  return {
    busy,
    line,
    remap,
    backups,
    loadBackups,

    async importLibrary(file) {
      if (busy.peek() !== null) return;
      busy.value = "import";
      try {
        await runImport(file);
      } finally {
        busy.value = null;
      }
    },

    async replace(entries) {
      const request = remap.peek();
      if (!request || confirming) return;
      confirming = true;
      const confirmed = await replaceConfirmed(request.file);
      confirming = false;
      // Admin may have closed meanwhile, which canceled the import.
      if (confirmed && remap.peek() === request) settleRemap(entries);
    },

    cancelRemap() {
      if (remap.peek()) settleRemap(null);
    },

    cancelImport() {
      uploading?.abort();
      if (remap.peek()) settleRemap(null);
    },

    async restore(backup, label) {
      if (busy.peek() !== null) return;
      const confirmed = await dialogs.confirm({
        message: `Restore the backup from ${label}? The current library is kept aside until the backup opens.`,
        confirmLabel: "Restore",
        danger: true
      });
      if (!confirmed || busy.peek() !== null) return;
      busy.value = "restore";
      try {
        await control.post(IMPORT_PATH, { backup: backup.name } satisfies LibraryImportRequest);
        done(`Restored the backup from ${label}.`);
      } catch (error) {
        failed(`Restoring the backup from ${label} failed`, error);
      } finally {
        busy.value = null;
      }
      await loadBackups(true);
    },

    async exportLibrary() {
      try {
        // The page reads the whole file before saving it, so a failure shows as a notice with the server's reason
        // rather than as a broken download.
        const response = await control.file(EXPORT_PATH);
        const fileName = attachmentName(response.headers.get("Content-Disposition")) ?? EXPORT_FALLBACK_NAME;
        done(`Downloading ${fileName}.`);
        saveFile(await readFile(response), fileName);
      } catch (error) {
        failed("Exporting the library failed", error);
      }
    }
  };
}

import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  backupCountProblem,
  backupGapProblem,
  backupSettingsChanges,
  backupValues,
  dailyBackupDaysProblem,
  encodeLimitProblem,
  parallelismProblem,
  playbackSettingsChanges,
  playbackValues,
  queueLimitProblem,
  refreshIntervalProblem,
  refreshLine,
  refreshSettingsChanges,
  refreshStartReason,
  refreshValues,
  resumeMinimumLengthProblem,
  resumeRetentionDaysProblem,
  resumeSettingsChanges,
  resumeValues,
  resumeWindowProblem,
  type BackupValues,
  type PlaybackValues,
  type RefreshValues,
  type ResumeValues
} from "../admin/adminModel";
import type { DuplicateScope } from "../admin/duplicateReview";
import { backupLabel, importLineText, importReason, type LibraryBackup } from "../admin/libraryTransfer";
import { sourceName } from "../filter/filterDialogModel";
import { noLibraryText } from "../state/lastingStates";
import { actionBlock, createFieldReveal, isFlagged, type FieldProblem, type FieldReveal } from "../validation/fieldValidation";
import { ReasonButton, type CardRef } from "./AdminCards";
import { useApp } from "./appContext";
import { HeldButton, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";

// Admin's library and playback cards: Library refresh, Library transfer, Backups, Resume, Playback, and Duplicates. Like
// the other cards, each always shows the same lines and controls.

/**
 * A settings card's fields: only the user's edits over `loaded`, the settings as last read, so a read that changes a
 * field the user hasn't edited shows in it, and Save sends only the fields that differ. `none` fills the fields until
 * the settings have loaded.
 */
function useSettingsEdits<V extends object>(loaded: V | null, none: V): { values: V; edit(change: Partial<V>): void; clear(): void } {
  const [edits, setEdits] = useState<Partial<V>>({});
  return {
    values: { ...(loaded ?? none), ...edits },
    edit: (change) => setEdits({ ...edits, ...change }),
    clear: () => setEdits({})
  };
}

/** A setting's checkbox on a row of its own. */
function CheckSetting({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: (checked: boolean) => void; children: ComponentChildren }) {
  return (
    <div class="choice-row">
      <label>
        <input type="checkbox" id={id} checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
        {children}
      </label>
    </div>
  );
}

/** A setting's whole-number field, under its label, with its unit after it and its hint under it when it has them. */
function NumberSetting<F extends string>(props: {
  id: string;
  label: string;
  field: F;
  reveal: FieldReveal<F>;
  value: string;
  problem: FieldProblem | null;
  unit?: string;
  hint?: string;
  onInput: (value: string) => void;
}) {
  const { id, label, field, reveal, value, problem, unit, hint, onInput } = props;
  const input = (
    <ValidatedField class="number-field" problem={problem} flagged={isFlagged(problem)} reveal={{ from: reveal, field }}>
      {(control) => (
        <input {...control} type="text" inputMode="numeric" id={id} class="ctl" autocomplete="off" value={value} onInput={(event) => onInput(event.currentTarget.value)} />
      )}
    </ValidatedField>
  );
  return (
    <div class="setting">
      <label class="setting-label" for={id}>
        {label}
      </label>
      {unit ? (
        <div class="filter-row">
          {input}
          <span>{unit}</span>
        </div>
      ) : (
        input
      )}
      {hint ? <p class="setting-hint">{hint}</p> : null}
    </div>
  );
}

/**
 * A settings card's Save: held by a flagged field, its press moving to the field, and disabled by an empty one or until
 * the settings have loaded. `onSave` runs only while every field is valid.
 */
function SettingsSave<F extends string>(props: {
  id: string;
  fields: readonly F[];
  problems: Readonly<Record<F, FieldProblem | null>>;
  names: Readonly<Record<F, string>>;
  reveal: FieldReveal<F>;
  loaded: boolean;
  onSave: () => void;
}) {
  const { id, fields, problems, names, reveal, loaded, onSave } = props;
  const block = actionBlock(fields, problems);
  function press(): void {
    if (block.heldBy) reveal.reveal(block.heldBy);
    else if (!block.disabled && loaded) onSave();
  }
  return (
    <div class="card-actions">
      <HeldButton id={id} class="btn" disabled={block.disabled || !loaded} heldReason={block.heldBy ? `Correct ${names[block.heldBy]} first.` : null} onClick={press}>
        Save
      </HeldButton>
    </div>
  );
}

// ---- Library refresh ----

type RefreshField = "interval" | "parallelism";
const REFRESH_FIELDS: readonly RefreshField[] = ["interval", "parallelism"];
const REFRESH_FIELD_NAMES: Record<RefreshField, string> = { interval: "the interval", parallelism: "the fingerprint scan parallelism" };
const NO_REFRESH_VALUES: RefreshValues = { autoRefresh: false, interval: "", rescanLoudness: false, reprobeVideos: false, parallelism: "" };

/**
 * Library refresh: its one line, the running refresh's progress or how the last one ended; Refresh Now; the refresh
 * settings; and Clear All Playback Stats…. Admin reads the settings again after a refresh, which can clear a forced
 * rescan, and that shows in every field not edited.
 */
export function RefreshCard({ cardRef }: { cardRef: CardRef }) {
  const { admin, store, settings } = useApp();
  const { status, refresh, refreshSettings } = admin.data.value;
  const progress = store.refreshProgress.value;
  const noLibrary = status !== null && status.libraryState !== "ready";
  const line = refreshLine(progress, refresh, Date.now(), settings.showSeconds.value);
  const { values, edit, clear } = useSettingsEdits(refreshSettings ? refreshValues(refreshSettings) : null, NO_REFRESH_VALUES);
  const reveal = useMemo(() => createFieldReveal<RefreshField>(), []);
  const problems: Record<RefreshField, FieldProblem | null> = {
    interval: refreshIntervalProblem(values.interval),
    parallelism: parallelismProblem(values.parallelism)
  };
  async function save(): Promise<void> {
    if (refreshSettings && (await admin.saveRefreshSettings(refreshSettingsChanges(refreshSettings, values)))) clear();
  }

  return (
    <section class="card" id="admin-card-refresh" ref={cardRef}>
      <h3>
        <Icon name="sync" />
        Library refresh
      </h3>
      <p id="admin-refresh-line" class="card-status" title={line}>
        {line}
      </p>
      <div class="card-row">
        <ReasonButton id="admin-refresh-now" reason={refreshStartReason(noLibrary, progress !== null)} onClick={() => void admin.startRefresh()}>
          <Icon name="sync" />
          Refresh Now
        </ReasonButton>
      </div>
      <div class="setting">
        <CheckSetting id="admin-refresh-auto" checked={values.autoRefresh} onChange={(autoRefresh) => edit({ autoRefresh })}>
          Refresh sources automatically
        </CheckSetting>
        <p class="setting-hint">Turn this off while moving files around.</p>
      </div>
      <NumberSetting
        id="admin-refresh-interval"
        label="Every"
        unit="minutes"
        field="interval"
        reveal={reveal}
        value={values.interval}
        problem={problems.interval}
        onInput={(interval) => edit({ interval })}
      />
      <div class="setting">
        <CheckSetting id="admin-refresh-loudness" checked={values.rescanLoudness} onChange={(rescanLoudness) => edit({ rescanLoudness })}>
          Rescan loudness on the next refresh
        </CheckSetting>
        <CheckSetting id="admin-refresh-reprobe" checked={values.reprobeVideos} onChange={(reprobeVideos) => edit({ reprobeVideos })}>
          Reprobe videos on the next refresh
        </CheckSetting>
      </div>
      <NumberSetting
        id="admin-refresh-parallelism"
        label="Fingerprint scan parallelism"
        field="parallelism"
        reveal={reveal}
        value={values.parallelism}
        problem={problems.parallelism}
        onInput={(parallelism) => edit({ parallelism })}
      />
      <SettingsSave id="admin-refresh-save" fields={REFRESH_FIELDS} problems={problems} names={REFRESH_FIELD_NAMES} reveal={reveal} loaded={refreshSettings !== null} onSave={() => void save()} />
      <div class="card-head card-subhead">
        <h4>Playback stats</h4>
      </div>
      <div class="card-row">
        <ReasonButton id="admin-clear-stats" danger reason={noLibrary ? noLibraryText(null) : null} onClick={() => void admin.clearAllPlaybackStats()}>
          <Icon name="history" />
          Clear All Playback Stats…
        </ReasonButton>
      </div>
    </section>
  );
}

// ---- Library transfer ----

/** What the library transfer card's hint says export and import do. */
export const TRANSFER_HINT =
  "Export saves the whole library: items, tags, presets, playlists, profiles, and stats. Import replaces it while the server runs; the current library is kept aside until the new one opens.";

/**
 * Library transfer: Export Library, which downloads the server's copy of the library; Import Library…, which uploads a
 * library file chosen on this device and replaces the library with it, and works without a library, since it brings
 * one back; and the import line, which says where an import is or how the last one ended.
 */
export function TransferCard({ cardRef }: { cardRef: CardRef }) {
  const { admin, store, settings } = useApp();
  const transfer = admin.transfer;
  const { status } = admin.data.value;
  const noLibrary = status !== null && status.libraryState !== "ready";
  const line = importLineText(transfer.line.value, Date.now(), settings.showSeconds.value);
  const picker = useRef<HTMLInputElement>(null);

  return (
    <section class="card" id="admin-card-transfer" ref={cardRef}>
      <h3>
        <Icon name="swap_vert" />
        Library transfer
      </h3>
      <p class="setting-hint">{TRANSFER_HINT}</p>
      <div class="card-row">
        <ReasonButton id="admin-export" reason={noLibrary ? noLibraryText(null) : null} onClick={() => void transfer.exportLibrary()}>
          <Icon name="download" />
          Export Library
        </ReasonButton>
        <ReasonButton id="admin-import" reason={importReason(store.refreshProgress.value !== null, transfer.busy.value)} onClick={() => picker.current?.click()}>
          <Icon name="upload" />
          Import Library…
        </ReasonButton>
        <input
          ref={picker}
          type="file"
          id="admin-import-file"
          accept=".db"
          hidden
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            // Cleared, so choosing the same file again imports it again.
            input.value = "";
            if (file) void transfer.importLibrary(file);
          }}
        />
      </div>
      <p id="admin-import-line" class="card-status" title={line}>
        {line}
      </p>
    </section>
  );
}

// ---- Backups ----

type BackupField = "gap" | "count" | "dailyDays";
const BACKUP_FIELDS: readonly BackupField[] = ["gap", "count", "dailyDays"];
const BACKUP_FIELD_NAMES: Record<BackupField, string> = { gap: "the time between backups", count: "the backups kept", dailyDays: "the days of daily backups kept" };
const NO_BACKUP_VALUES: BackupValues = { enabled: false, gap: "", count: "", dailyDays: "" };

/**
 * Backups: server backups on or off, the time between them, how many are kept, and the days of daily backups kept; then
 * the restore list, the backups a restore can open, each with Restore…. Its list grows, so the card has a height of its
 * own, which its bottom edge resizes in Edit Layout, `resizable`.
 */
export function BackupsCard({ cardRef, resizable = false }: { cardRef: CardRef; resizable?: boolean }) {
  const { admin, store, settings } = useApp();
  const backup = admin.data.value.backup;
  const transfer = admin.transfer;
  const backups = transfer.backups.value ?? [];
  // A restore replaces the library as an import does, so it waits for the same things.
  const restoreReason = importReason(store.refreshProgress.value !== null, transfer.busy.value);
  const now = Date.now();
  const seconds = settings.showSeconds.value;
  const { values, edit, clear } = useSettingsEdits(backup ? backupValues(backup) : null, NO_BACKUP_VALUES);
  const reveal = useMemo(() => createFieldReveal<BackupField>(), []);
  const problems: Record<BackupField, FieldProblem | null> = {
    gap: backupGapProblem(values.gap),
    count: backupCountProblem(values.count),
    dailyDays: dailyBackupDaysProblem(values.dailyDays)
  };
  async function save(): Promise<void> {
    if (backup && (await admin.saveBackupSettings(backupSettingsChanges(backup, values)))) clear();
  }

  return (
    <section class="card is-sized" id="admin-card-backups" ref={cardRef}>
      <h3>
        <Icon name="storage" />
        Backups
      </h3>
      <div class="setting">
        <CheckSetting id="admin-backup-enabled" checked={values.enabled} onChange={(enabled) => edit({ enabled })}>
          Back up the library and server settings
        </CheckSetting>
      </div>
      <NumberSetting
        id="admin-backup-gap"
        label="Time between backups"
        unit="minutes"
        field="gap"
        reveal={reveal}
        value={values.gap}
        problem={problems.gap}
        onInput={(gap) => edit({ gap })}
      />
      <NumberSetting id="admin-backup-count" label="Backups kept" field="count" reveal={reveal} value={values.count} problem={problems.count} onInput={(count) => edit({ count })} />
      <NumberSetting
        id="admin-backup-days"
        label="Days of daily backups kept"
        hint="One backup per day for this many days, on top of the count above. 0, the default, turns it off."
        field="dailyDays"
        reveal={reveal}
        value={values.dailyDays}
        problem={problems.dailyDays}
        onInput={(dailyDays) => edit({ dailyDays })}
      />
      <SettingsSave id="admin-backup-save" fields={BACKUP_FIELDS} problems={problems} names={BACKUP_FIELD_NAMES} reveal={reveal} loaded={backup !== null} onSave={() => void save()} />
      <div class="card-head card-subhead">
        <h4>Restore</h4>
      </div>
      <div class="list card-fill themed-scrollbar" id="admin-backup-list">
        {backups.map((entry) => (
          <BackupRow key={entry.name} backup={entry} label={backupLabel(entry, now, seconds)} reason={restoreReason} />
        ))}
      </div>
      {resizable ? <div class="resize-handle" title="Drag to resize"></div> : null}
    </section>
  );
}

/** A backup's row in the restore list: its label and Restore…, which its menu holds too. */
function BackupRow({ backup, label, reason }: { backup: LibraryBackup; label: string; reason: string | null }) {
  const { admin } = useApp();
  const row = useRef<HTMLDivElement>(null);
  const restore = () => void admin.transfer.restore(backup, label);
  useMenuSurface(row, () => [[{ label: "Restore…", icon: "settings_backup_restore", disabledReason: reason, onPick: restore }]]);
  return (
    <div class="list-row menu-surface" ref={row}>
      <span class="list-row-main">{label}</span>
      <ReasonButton reason={reason} onClick={restore}>
        Restore…
      </ReasonButton>
    </div>
  );
}

// ---- Resume ----

type ResumeField = "startWindow" | "endWindow" | "minimumLength" | "retentionDays";
const RESUME_FIELDS: readonly ResumeField[] = ["startWindow", "endWindow", "minimumLength", "retentionDays"];
/** Each Resume field's name in Save's tooltip while it holds Save. */
export const RESUME_FIELD_NAMES: Record<ResumeField, string> = {
  startWindow: "the start window",
  endWindow: "the end window",
  minimumLength: "the minimum length",
  retentionDays: "the days a place is kept"
};
const NO_RESUME_VALUES: ResumeValues = { enabled: false, startWindow: "", endWindow: "", minimumLength: "", retentionDays: "" };

/**
 * Resume: whether the server keeps where each video was left, the start and end windows, in percent of the video, where
 * a place saves nothing or counts the video as finished, the end window also where a play counts, the length below which
 * a video keeps no place, and how long a place is kept.
 */
export function ResumeCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const resume = admin.data.value.resume;
  const { values, edit, clear } = useSettingsEdits(resume ? resumeValues(resume) : null, NO_RESUME_VALUES);
  const reveal = useMemo(() => createFieldReveal<ResumeField>(), []);
  const problems: Record<ResumeField, FieldProblem | null> = {
    startWindow: resumeWindowProblem(values.startWindow),
    endWindow: resumeWindowProblem(values.endWindow),
    minimumLength: resumeMinimumLengthProblem(values.minimumLength),
    retentionDays: resumeRetentionDaysProblem(values.retentionDays)
  };
  async function save(): Promise<void> {
    if (resume && (await admin.saveResumeSettings(resumeSettingsChanges(resume, values)))) clear();
  }

  return (
    <section class="card" id="admin-card-resume" ref={cardRef}>
      <h3>
        <Icon name="resume" />
        Resume
      </h3>
      <div class="setting">
        <CheckSetting id="admin-resume-enabled" checked={values.enabled} onChange={(enabled) => edit({ enabled })}>
          Resume videos where they were left
        </CheckSetting>
      </div>
      <NumberSetting
        id="admin-resume-start"
        label="Start window"
        unit="%"
        hint="A place in a video's first part saves nothing."
        field="startWindow"
        reveal={reveal}
        value={values.startWindow}
        problem={problems.startWindow}
        onInput={(startWindow) => edit({ startWindow })}
      />
      <NumberSetting
        id="admin-resume-end"
        label="End window"
        unit="%"
        hint="A place in a video's last part counts it as finished, and a play counts once the video reaches it."
        field="endWindow"
        reveal={reveal}
        value={values.endWindow}
        problem={problems.endWindow}
        onInput={(endWindow) => edit({ endWindow })}
      />
      <NumberSetting
        id="admin-resume-minimum"
        label="Minimum length"
        unit="minutes"
        hint="Shorter videos keep no place. 0 keeps one for every video."
        field="minimumLength"
        reveal={reveal}
        value={values.minimumLength}
        problem={problems.minimumLength}
        onInput={(minimumLength) => edit({ minimumLength })}
      />
      <NumberSetting
        id="admin-resume-retention"
        label="Keep places for"
        unit="days"
        hint="A place not saved again in this time is forgotten."
        field="retentionDays"
        reveal={reveal}
        value={values.retentionDays}
        problem={problems.retentionDays}
        onInput={(retentionDays) => edit({ retentionDays })}
      />
      <SettingsSave id="admin-resume-save" fields={RESUME_FIELDS} problems={problems} names={RESUME_FIELD_NAMES} reveal={reveal} loaded={resume !== null} onSave={() => void save()} />
    </section>
  );
}

// ---- Playback ----

type PlaybackField = "encodeLimit" | "queueLimit";
const PLAYBACK_FIELDS: readonly PlaybackField[] = ["encodeLimit", "queueLimit"];
export const PLAYBACK_FIELD_NAMES: Record<PlaybackField, string> = { encodeLimit: "the videos encoded at once", queueLimit: "the max queue size" };
const NO_PLAYBACK_VALUES: PlaybackValues = { encodeLimit: "", queueLimit: "" };

/** Max queue size's hint. */
const QUEUE_LIMIT_HINT = "The most files the queue holds, on every device. A queue already past it keeps its files and takes no more until it's under, unless the \"Drop oldest files automatically\" setting makes room.";

/** Playback: how many videos the server encodes at once, and the most files the queue holds, for every device. */
export function PlaybackCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const playback = admin.data.value.playback;
  const { values, edit, clear } = useSettingsEdits(playback ? playbackValues(playback) : null, NO_PLAYBACK_VALUES);
  const reveal = useMemo(() => createFieldReveal<PlaybackField>(), []);
  const problems: Record<PlaybackField, FieldProblem | null> = {
    encodeLimit: encodeLimitProblem(values.encodeLimit),
    queueLimit: queueLimitProblem(values.queueLimit)
  };
  async function save(): Promise<void> {
    if (playback && (await admin.savePlaybackSettings(playbackSettingsChanges(playback, values)))) clear();
  }

  return (
    <section class="card" id="admin-card-playback" ref={cardRef}>
      <h3>
        <Icon name="play_circle" />
        Playback
      </h3>
      <NumberSetting
        id="admin-playback-encodes"
        label="Videos encoded at once"
        hint="Videos past this wait their turn to start. Lower it if playback stutters while several devices play."
        field="encodeLimit"
        reveal={reveal}
        value={values.encodeLimit}
        problem={problems.encodeLimit}
        onInput={(encodeLimit) => edit({ encodeLimit })}
      />
      <NumberSetting
        id="admin-playback-queue-size"
        label="Max queue size"
        hint={QUEUE_LIMIT_HINT}
        field="queueLimit"
        reveal={reveal}
        value={values.queueLimit}
        problem={problems.queueLimit}
        onInput={(queueLimit) => edit({ queueLimit })}
      />
      <SettingsSave id="admin-playback-save" fields={PLAYBACK_FIELDS} problems={problems} names={PLAYBACK_FIELD_NAMES} reveal={reveal} loaded={playback !== null} onSave={() => void save()} />
    </section>
  );
}

// ---- Duplicates ----

/** A scope as the scope dropdown's option value. */
function scopeValue(scope: DuplicateScope): string {
  return scope.kind === "source" ? `source:${scope.sourceId}` : scope.kind;
}

function scopeOf(value: string): DuplicateScope {
  if (value === "enabled") return { kind: "enabled" };
  return value.startsWith("source:") ? { kind: "source", sourceId: value.slice("source:".length) } : { kind: "all" };
}

/**
 * Duplicates: the scan's scope, the whole library, every enabled source, or one source; Scan, which opens duplicate
 * review on the groups found; where each group starts, which each device keeps; and its one line.
 */
export function DuplicatesCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const review = admin.duplicates;
  const { status, library } = admin.data.value;
  const sources = library?.sources ?? [];
  const noLibrary = status !== null && status.libraryState !== "ready";
  const scope = review.scope.value;
  const line = review.line.value;
  const startsAt = review.startsAt.value;
  // A source removed since it was chosen leaves the whole library chosen.
  const stale = scope.kind === "source" && library !== null && !sources.some((source) => source.sourceId === scope.sourceId);
  useEffect(() => {
    if (stale) review.setScope({ kind: "all" });
  }, [stale]);
  const scanReason = noLibrary ? noLibraryText(null) : review.scanning.value ? "A scan is running." : null;

  return (
    <section class="card" id="admin-card-duplicates" ref={cardRef}>
      <h3>
        <Icon name="content_paste" />
        Duplicates
      </h3>
      <div class="card-row">
        <label for="admin-dup-scope">Scan</label>
        <select id="admin-dup-scope" class="ctl" value={stale ? "all" : scopeValue(scope)} onChange={(event) => review.setScope(scopeOf(event.currentTarget.value))}>
          <option value="all">The whole library</option>
          <option value="enabled">All enabled sources</option>
          {sources.map((source) => (
            <option key={source.sourceId} value={`source:${source.sourceId}`}>
              {sourceName(source)}
            </option>
          ))}
        </select>
        <ReasonButton id="admin-dup-scan" reason={scanReason} onClick={() => void review.scan()}>
          Scan
        </ReasonButton>
      </div>
      <div class="setting">
        <span class="setting-label" id="admin-dup-default-label">
          Each group starts at
        </span>
        <div class="choice-row" role="radiogroup" aria-labelledby="admin-dup-default-label">
          <label>
            <input type="radio" name="admin-dup-default" id="admin-dup-keep-all" checked={startsAt === "keepAll"} onChange={() => review.setStartsAt("keepAll")} />
            Keep All
          </label>
          <label>
            <input type="radio" name="admin-dup-default" id="admin-dup-best" checked={startsAt === "best"} onChange={() => review.setStartsAt("best")} />
            Select Best
          </label>
        </div>
      </div>
      <p id="admin-dup-line" class="card-status" title={line}>
        {line}
      </p>
    </section>
  );
}

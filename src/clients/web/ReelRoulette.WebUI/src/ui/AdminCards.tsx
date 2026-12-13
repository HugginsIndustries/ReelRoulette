import type { ComponentChildren, Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SourcePathCheck } from "../admin/admin";
import {
  CLIENT_LIST_COPY,
  clientRows,
  controlTokenProblem,
  eventLine,
  hostnameProblem,
  libraryLine,
  MOVE_WHILE_REFRESHING_REASON,
  PLAYBACK_SESSION_LIST_COPY,
  playbackCounts,
  playbackSessionRows,
  portProblem,
  refreshStartReason,
  rowsText,
  runningForText,
  sharedTokenProblem,
  SOURCE_CONTENTS,
  SOURCE_MEDIA_TYPES,
  SOURCE_PATH_CHECK_MS,
  sourceNameProblem,
  sourceStatsLine,
  TMDB_NO_TOKEN_REASON,
  TMDB_NOTICE,
  TMDB_SAVED_TOKEN_PLACEHOLDER,
  TMDB_TYPE_TOKEN_REASON,
  tmdbTokenLine,
  updateView,
  type ListRow
} from "../admin/adminModel";
import { sourceName } from "../filter/filterDialogModel";
import { noLibraryText } from "../state/lastingStates";
import type { components } from "../types/openapi.generated";
import { actionBlock, createFieldReveal, EMPTY_FIELD, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { CopiedValue, useCopyMenu } from "./CopyMenu";
import { copyNameItem, copyPathItem } from "./copyText";
import { EditDialog, SubmitField } from "./Dialog";
import { HeldButton, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";

type SourceStatsResponse = components["schemas"]["SourceStatsResponse"];
type SourceMediaTypes = components["schemas"]["SourceMediaTypes"];
type SourceContents = components["schemas"]["SourceContents"];

// Admin's cards. Each always shows the same lines and controls: a state changes their text, or disables a control with
// its reason as the tooltip, so a card's size changes only with the window.

/** A card's element, for the columns to measure and place. */
export type CardRef = Ref<HTMLElement>;

/** A text button disabled with `reason` as its tooltip while it can't be used, red with `danger`. */
export function ReasonButton(props: { id?: string; reason: string | null; danger?: boolean; onClick: () => void; children: ComponentChildren }) {
  const { id, reason, danger = false, onClick, children } = props;
  return (
    <button id={id} type="button" class={danger ? "btn btn-danger" : "btn"} disabled={reason !== null} title={reason ?? undefined} onClick={onClick}>
      {children}
    </button>
  );
}

// ---- Server ----

export function ServerCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const { status, update, library } = admin.data.value;
  const view = updateView(update, admin.downloading.value);
  const runningFor = status ? runningForText(Date.parse(status.startedUtc), Date.parse(status.serverTimeUtc)) : "";
  const libraryText = status ? libraryLine(status.libraryState ?? "ready", library) : "";
  // Running without a library, the line's tooltip holds the server's message.
  const libraryTip = status && (status.libraryState ?? "ready") !== "ready" ? noLibraryText(status.libraryMessage ?? null) : undefined;
  const updateLine = useCopyMenu<HTMLParagraphElement>("update status", view.line, "Copy");
  return (
    <section class="card" id="admin-card-server" ref={cardRef}>
      <div class="card-head">
        <h3>
          <Icon name="dns" />
          Server
        </h3>
        <button id="admin-refresh-status" type="button" class="btn" onClick={() => void admin.refreshStatus()}>
          <Icon name="refresh" />
          Refresh Status
        </button>
      </div>
      <dl class="facts">
        <dt>Version</dt>
        <CopiedValue id="admin-version" what="server version" value={update?.runningVersion ?? ""} />
        <dt>Running for</dt>
        <CopiedValue id="admin-running-for" what="running time" value={runningFor} />
        <dt>Library</dt>
        <CopiedValue id="admin-library" what="library status" title={libraryTip} value={libraryText} />
      </dl>
      <div class="card-row">
        <button id="admin-restart" type="button" class="btn" onClick={() => void admin.restart()}>
          <Icon name="restart_alt" />
          Restart
        </button>
        <button id="admin-stop" type="button" class="btn" onClick={() => void admin.stop()}>
          <Icon name="power_settings_new" />
          Stop
        </button>
      </div>
      <div class="card-head card-subhead">
        <h4>Updates</h4>
        <ReasonButton id="admin-update-check" reason={view.reasons.check} onClick={() => void admin.checkForUpdates()}>
          <Icon name="update" />
          Check for Updates
        </ReasonButton>
      </div>
      <p id="admin-update-line" class="card-status menu-surface" ref={updateLine} title={view.line}>
        {view.line}
      </p>
      <div class="card-row">
        <ReasonButton id="admin-update-download" reason={view.reasons.download} onClick={() => void admin.downloadUpdate()}>
          <Icon name="download" />
          Download Update
        </ReasonButton>
        <ReasonButton id="admin-update-apply" reason={view.reasons.apply} onClick={() => void admin.applyUpdate()}>
          Apply &amp; Restart
        </ReasonButton>
      </div>
    </section>
  );
}

// ---- Web access ----

type WebField = "port" | "host" | "token";
const WEB_FIELDS: readonly WebField[] = ["port", "host", "token"];
const WEB_FIELD_NAMES: Record<WebField, string> = { port: "the port", host: "the LAN hostname", token: "the shared token" };

/** Port, Allow remote connections, mDNS and the LAN hostname, and authentication with its shared token. */
export function WebAccessCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const web = admin.data.value.web;
  const revision = admin.webRevision.value;
  const [remote, setRemote] = useState(false);
  const [port, setPort] = useState("");
  const [mdns, setMdns] = useState(false);
  const [host, setHost] = useState("");
  const [tokenRequired, setTokenRequired] = useState(false);
  const [token, setToken] = useState("");
  const reveal = useMemo(() => createFieldReveal<WebField>(), []);

  // Each load and each save of this card shows the server's values; the Control card's saves leave these alone.
  useEffect(() => {
    if (!web) return;
    setRemote(web.bindOnLan);
    setPort(String(web.port));
    setMdns(web.mdnsEnabled);
    setHost(web.lanHostname);
    setTokenRequired(web.authMode.trim().toLowerCase() !== "off");
    setToken(web.sharedToken ?? "");
  }, [revision, web !== null]);

  const problems: Record<WebField, FieldProblem | null> = {
    port: portProblem(port),
    host: hostnameProblem(host),
    token: sharedTokenProblem(token, tokenRequired)
  };
  const block = actionBlock(WEB_FIELDS, problems);
  function save(): void {
    if (block.heldBy) {
      reveal.reveal(block.heldBy);
      return;
    }
    if (block.disabled) return;
    void admin.saveWebAccess({ bindOnLan: remote, port: Number(port.trim()), mdnsEnabled: mdns, lanHostname: host, tokenRequired, sharedToken: token });
  }
  return (
    <section class="card" id="admin-card-web" ref={cardRef}>
      <h3>
        <Icon name="lan" />
        Web access
      </h3>
      <div class="setting">
        <div class="choice-row">
          <label>
            <input type="checkbox" id="admin-web-remote" checked={remote} onChange={(event) => setRemote(event.currentTarget.checked)} />
            Allow remote connections
          </label>
        </div>
        <p class="setting-hint">Other devices connect over the LAN or through a proxy. Listening on the LAN starts at the server's next start.</p>
      </div>
      <div class="setting">
        <label class="setting-label" for="admin-web-port">
          Port
        </label>
        <ValidatedField class="number-field" problem={problems.port} flagged={isFlagged(problems.port)} reveal={{ from: reveal, field: "port" }}>
          {(control) => <input {...control} type="text" inputMode="numeric" id="admin-web-port" class="ctl" autocomplete="off" value={port} onInput={(event) => setPort(event.currentTarget.value)} />}
        </ValidatedField>
      </div>
      <div class="setting">
        <div class="choice-row">
          <label>
            <input type="checkbox" id="admin-web-mdns" checked={mdns} onChange={(event) => setMdns(event.currentTarget.checked)} />
            Advertise on the local network (mDNS)
          </label>
        </div>
      </div>
      <div class="setting">
        <label class="setting-label" for="admin-web-host">
          LAN hostname
        </label>
        <ValidatedField class="text-field" problem={problems.host} flagged={isFlagged(problems.host)} reveal={{ from: reveal, field: "host" }}>
          {(control) => <input {...control} type="text" id="admin-web-host" class="ctl" autocomplete="off" value={host} onInput={(event) => setHost(event.currentTarget.value)} />}
        </ValidatedField>
        <p class="setting-hint">Reached as {host.trim() || "reel"}.local on networks that support it.</p>
      </div>
      <div class="setting">
        <span class="setting-label" id="admin-web-auth-label">
          Authentication
        </span>
        <div class="choice-stack" role="radiogroup" aria-labelledby="admin-web-auth-label">
          <label>
            <input type="radio" name="admin-web-auth" id="admin-web-auth-off" checked={!tokenRequired} onChange={() => setTokenRequired(false)} />
            No authentication
          </label>
          <label>
            <input type="radio" name="admin-web-auth" id="admin-web-auth-token" checked={tokenRequired} onChange={() => setTokenRequired(true)} />
            Require the shared token or pairing
          </label>
        </div>
      </div>
      <div class="setting">
        <label class="setting-label" for="admin-web-token">
          Shared token
        </label>
        <ValidatedField class="text-field" problem={problems.token} flagged={isFlagged(problems.token)} reveal={{ from: reveal, field: "token" }}>
          {(control) => <input {...control} type="password" id="admin-web-token" class="ctl" autocomplete="off" value={token} onInput={(event) => setToken(event.currentTarget.value)} />}
        </ValidatedField>
      </div>
      <div class="card-actions">
        <HeldButton id="admin-web-save" class="btn" disabled={block.disabled || !web} heldReason={block.heldBy ? `Correct ${WEB_FIELD_NAMES[block.heldBy]} first.` : null} onClick={save}>
          Save
        </HeldButton>
      </div>
    </section>
  );
}

// ---- Control ----

/** The control token, hidden with Show and Copy, the dev update channel, and Launch Server on Startup. */
export function ControlCard({ cardRef }: { cardRef: CardRef }) {
  const { admin, copyText } = useApp();
  const { control, startup } = admin.data.value;
  const revision = admin.controlRevision.value;
  const [token, setToken] = useState("");
  const [shown, setShown] = useState(false);
  const [devChannel, setDevChannel] = useState(false);
  const [launch, setLaunch] = useState(false);
  const copy = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!control) return;
    setToken(control.adminSharedToken ?? "");
    setDevChannel(control.devChannelEnabled ?? false);
  }, [revision, control !== null]);
  useEffect(() => {
    if (startup) setLaunch(startup.launchServerOnStartup);
  }, [revision, startup !== null]);

  const problem = controlTokenProblem(token);
  // A server that can't register itself to start with the system says why.
  const launchReason = startup && !startup.supported ? startup.message : null;
  function save(): void {
    if (problem) return;
    void admin.saveControl({ token, devChannel, launchOnStartup: launch });
  }
  return (
    <section class="card" id="admin-card-control" ref={cardRef}>
      <h3>
        <Icon name="key" />
        Control
      </h3>
      <div class="setting">
        <label class="setting-label" for="admin-control-token">
          Control token
        </label>
        <div class="card-row card-row-tight">
          <ValidatedField class="text-field" problem={problem} flagged={isFlagged(problem)}>
            {(control) =>
              shown ? (
                <input {...control} type="text" id="admin-control-token" class="ctl" autocomplete="off" value={token} onInput={(event) => setToken(event.currentTarget.value)} />
              ) : (
                <input {...control} type="password" id="admin-control-token" class="ctl" autocomplete="off" value={token} onInput={(event) => setToken(event.currentTarget.value)} />
              )
            }
          </ValidatedField>
          <button id="admin-control-show" type="button" class="icon-btn" aria-label={shown ? "Hide the token" : "Show the token"} title={shown ? "Hide" : "Show"} onClick={() => setShown(!shown)}>
            <Icon name={shown ? "visibility_off" : "visibility"} />
          </button>
          <button
            id="admin-control-copy"
            ref={copy}
            type="button"
            class="icon-btn"
            aria-label="Copy the token"
            title="Copy"
            onClick={() => void copyText(token, { copied: "Control token copied.", failed: "Copying the control token failed.", key: "admin-copy" }, copy.current!)}
          >
            <Icon name="content_copy" />
          </button>
        </div>
        <p class="setting-hint">Other machines need it to open Admin. Changing it signs them out.</p>
      </div>
      <div class="setting">
        <div class="choice-row">
          <label>
            <input type="checkbox" id="admin-control-dev" checked={devChannel} onChange={(event) => setDevChannel(event.currentTarget.checked)} />
            Dev (pre-release) update channel
          </label>
        </div>
        <div class="choice-row">
          <label title={launchReason ?? undefined}>
            <input type="checkbox" id="admin-control-startup" checked={launch} disabled={launchReason !== null} onChange={(event) => setLaunch(event.currentTarget.checked)} />
            Launch Server on Startup
          </label>
        </div>
      </div>
      <div class="card-actions">
        <HeldButton id="admin-control-save" class="btn" disabled={problem !== null || !control} heldReason={null} onClick={save}>
          Save
        </HeldButton>
      </div>
    </section>
  );
}

// ---- Sources ----

/** The server's answer for the path typed, for the sources as they were when it checked. */
interface PathCheck extends SourcePathCheck {
  path: string;
  sources: string;
}

/** Add Source's or Edit Source's values, while it's open: Add Source's while `sourceId` is null. */
interface SourceFields {
  sourceId: string | null;
  path: string;
  name: string;
  mediaTypes: SourceMediaTypes;
  contents: SourceContents;
}

/** Add Source's values as it opens: no folder yet, taking every media type and holding any files. */
const NEW_SOURCE: SourceFields = { sourceId: null, path: "", name: "", mediaTypes: "all", contents: "any" };

/** One of a source's choices, which media files it takes or what it holds, under its label in the source dialog. */
function SourceChoiceSelect<T extends string>(props: {
  id: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const { id, options, value, onChange } = props;
  return (
    <select id={id} class="ctl" value={value} onChange={(event) => onChange(event.currentTarget.value as T)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The sources, each with its switch, name, path, statistics, and Edit, and its menu; and in the heading, Refresh
 * sources for them all, since a refresh covers every source, and Add source, which opens Add Source empty. The list
 * grows, so the card has a height of its own, which its bottom edge resizes in Edit Layout, `resizable`.
 */
export function SourcesCard({ cardRef, resizable = false }: { cardRef: CardRef; resizable?: boolean }) {
  const { admin, store } = useApp();
  const { status, library } = admin.data.value;
  const sources = library?.sources ?? [];
  const noLibrary = status !== null && status.libraryState !== "ready";
  // Without a library, Refresh sources and Add source say so in their tooltips.
  const noLibraryReason = noLibrary ? noLibraryText(null) : null;
  const refreshReason = refreshStartReason(noLibrary, store.refreshProgress.value !== null);
  const [fields, setFields] = useState<SourceFields | null>(null);
  // Edit Source closes when its source leaves the library.
  const editing = fields !== null && fields.sourceId !== null ? sources.find((source) => source.sourceId === fields.sourceId) : undefined;
  const open = fields !== null && (fields.sourceId === null || editing !== undefined);

  // The source dialog renders beside the card rather than in it, so the card's own styles, such as its heading's, stay
  // off it.
  return (
    <>
      <section class="card is-sized" id="admin-card-sources" ref={cardRef}>
        <div class="card-head">
          <h3>
            <Icon name="folder" />
            Sources
          </h3>
          <button
            id="admin-sources-refresh"
            type="button"
            class="icon-btn"
            aria-label="Refresh sources"
            title={refreshReason ?? "Refresh sources"}
            disabled={refreshReason !== null}
            onClick={() => void admin.startRefresh()}
          >
            <Icon name="sync" />
          </button>
          <button
            id="admin-source-add"
            type="button"
            class="icon-btn"
            aria-label="Add source"
            title={noLibraryReason ?? "Add source"}
            disabled={noLibrary}
            onClick={() => setFields(NEW_SOURCE)}
          >
            <Icon name="add" />
          </button>
        </div>
        <div class="list card-fill themed-scrollbar" id="admin-source-list">
          {sources.map((source) => (
            <SourceRow
              key={source.sourceId}
              source={source}
              onEdit={() =>
                setFields({
                  sourceId: source.sourceId,
                  path: source.rootPath,
                  name: sourceName(source),
                  mediaTypes: source.mediaTypes,
                  contents: source.contents
                })
              }
            />
          ))}
        </div>
        {resizable ? <div class="resize-handle" title="Drag to resize"></div> : null}
      </section>
      {open ? <SourceDialog source={editing ?? null} sources={sources} fields={fields} onChange={setFields} onClose={() => setFields(null)} /> : null}
    </>
  );
}

/**
 * A source's row: its switch, name, path, and statistics, and Edit. Its menu acts as the switch, Edit, and Remove do, and
 * copies its name or path.
 */
function SourceRow({ source, onEdit }: { source: SourceStatsResponse; onEdit: () => void }) {
  const { admin, copyText } = useApp();
  const row = useRef<HTMLDivElement>(null);
  const name = sourceName(source);
  const enabled = source.isEnabled;
  useMenuSurface(row, () => [
    [{ label: enabled ? "Disable" : "Enable", icon: enabled ? "visibility_off" : "visibility", onPick: () => void admin.setSourceEnabled(source, !enabled) }],
    [{ label: "Edit…", icon: "edit_note", onPick: onEdit }],
    [copyNameItem(copyText, name), copyPathItem(copyText, source.rootPath, name)],
    [{ label: "Remove…", icon: "remove", danger: true, onPick: () => void admin.removeSource(source) }]
  ]);
  return (
    <div class="list-row menu-surface" ref={row}>
      <label title={enabled ? "Enabled" : "Disabled"}>
        <input type="checkbox" aria-label={`Enable ${name}`} checked={enabled} onChange={(event) => void admin.setSourceEnabled(source, event.currentTarget.checked)} />
      </label>
      <div class="list-row-main">
        <div class="list-row-name">{name}</div>
        <div class="list-row-detail">{source.rootPath}</div>
        <div class="list-row-detail">{sourceStatsLine(source)}</div>
      </div>
      <button type="button" class="icon-btn" aria-label={`Edit source ${name}`} title="Edit source" onClick={onEdit}>
        <Icon name="edit_note" />
      </button>
    </div>
  );
}

/**
 * Add Source and Edit Source, one dialog: the folder's path, the name, which no other source may have, what the source
 * takes, whose Save asks first when it would remove items, and what it holds. Enter in the path or the name saves. The
 * server checks the path as it is typed, and a refusal of it on Save shows on it too, keeping the dialog open.
 * - Adding, `source` is null: the path is a folder on the server that isn't a source yet. The name may stay blank, which
 *   names the source after its folder, the name the field shows as its placeholder once the server has checked the
 *   path, and which no other source may have either.
 * - Editing starts on the source's folder, which isn't checked. Another folder moves the source there, its files having
 *   moved, so it's checked for the source's files, and an emptied path is flagged with the server's sentence. Save waits
 *   while a refresh runs, which would write the old folder's paths back. Editing needs a name, and has Remove, since the
 *   source's files stay on disk.
 */
function SourceDialog(props: {
  source: SourceStatsResponse | null;
  sources: readonly SourceStatsResponse[];
  fields: SourceFields;
  onChange: (fields: SourceFields) => void;
  onClose: () => void;
}) {
  const { source, sources, fields, onChange, onClose } = props;
  const { admin, store } = useApp();
  const pathField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [check, setCheck] = useState<PathCheck | null>(null);
  const saving = useRef(false);
  const path = fields.path.trim();
  const sourceId = source?.sourceId ?? null;
  const folder = source?.rootPath ?? null;
  // Editing, the source's own folder keeps it, so nothing checks it.
  const ownFolder = folder !== null && path === folder;
  // Editing, a move on another device takes Path along while it still names the folder it showed, so a save of the
  // other fields doesn't move the source back. A path typed since stays.
  const shownFolder = useRef(folder);
  useEffect(() => {
    if (folder === null || folder === shownFolder.current) return;
    if (path === shownFolder.current) onChange({ ...fields, path: folder });
    shownFolder.current = folder;
  }, [folder]);
  // A source added, removed, or moved can change what the server says about the path, so the path is checked again.
  const sourcesKey = sources.map((other) => `${other.sourceId}:${other.rootPath}`).join("\n");

  // The server checks the path once typing rests. An answer for a path no longer in the field is dropped.
  useEffect(() => {
    if (ownFolder || (!sourceId && !path)) return;
    let current = true;
    const timer = setTimeout(() => {
      void admin.checkSourcePath(path, sourceId ? { sourceId } : undefined).then((answer) => {
        if (current) setCheck({ path, sources: sourcesKey, ...answer });
      });
    }, SOURCE_PATH_CHECK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [sourceId, ownFolder, path, sourcesKey]);

  // The path disables Save unflagged while it's waiting for the server's answer for it as it is now, and adding, while
  // it's empty, which may sit empty. Editing, the source always has a folder, so the server's sentence flags it emptied.
  const answer = check !== null && check.path === path && check.sources === sourcesKey ? check : null;
  const pathProblem: FieldProblem | null = ownFolder
    ? null
    : (!source && !path) || !answer
      ? EMPTY_FIELD
      : answer.message
        ? { message: answer.message }
        : null;
  // Adding, a blank name takes its folder's name, a problem only when another source has that name.
  const nameProblem = source
    ? sourceNameProblem(fields.name, source.sourceId, sources)
    : fields.name.trim()
      ? sourceNameProblem(fields.name, "", sources)
      : answer?.defaultName
        ? sourceNameProblem(answer.defaultName, "", sources)
        : null;
  // Each field is in the dialog Save is in, so any problem in it disables Save, and the field's icon says why.
  const block = actionBlock(["path", "name"], { path: pathProblem, name: nameProblem }, ["path", "name"]);
  // A move waits for a running refresh, and Save says so; the other fields save while it runs.
  const moveWaits = source !== null && !ownFolder && store.refreshProgress.value !== null;

  async function save(): Promise<void> {
    if (block.disabled || moveWaits || saving.current) return;
    saving.current = true;
    const result = source
      ? await admin.updateSource(source, path, fields.name, fields.mediaTypes, fields.contents)
      : await admin.addSource(path, fields.name, fields.mediaTypes, fields.contents);
    saving.current = false;
    if (result.saved) {
      onClose();
    } else if (result.problem) {
      setCheck({ path, sources: sourcesKey, message: result.problem, defaultName: answer?.defaultName ?? null });
    }
  }

  return (
    <EditDialog
      title={source ? "Edit Source" : "Add Source"}
      saveId="admin-source-save"
      saveDisabled={block.disabled || moveWaits}
      saveDisabledReason={moveWaits ? MOVE_WHILE_REFRESHING_REASON : undefined}
      onSave={() => void save()}
      onCancel={onClose}
      deleteLabel="Remove"
      onDelete={source ? () => void admin.removeSource(source).then((removed) => removed && onClose()) : undefined}
      initialField={source ? nameField : pathField}
    >
      <label for="admin-source-path">Path</label>
      <SubmitField
        id="admin-source-path"
        placeholder={source ? undefined : "/media/new-folder"}
        value={fields.path}
        problem={pathProblem}
        flagged={isFlagged(pathProblem)}
        controlRef={pathField}
        onInput={(text) => onChange({ ...fields, path: text })}
        onEnter={() => void save()}
      />
      <p class="filter-hint">
        {source
          ? "Change it only after moving the source's files there. The server checks it as you type."
          : "A folder on the server that isn't a source yet. The server checks it as you type."}
      </p>
      <label for="admin-source-name">Source Name</label>
      <SubmitField
        id="admin-source-name"
        placeholder={source ? undefined : (answer?.defaultName ?? undefined)}
        value={fields.name}
        problem={nameProblem}
        flagged={isFlagged(nameProblem)}
        controlRef={nameField}
        onInput={(text) => onChange({ ...fields, name: text })}
        onEnter={() => void save()}
      />
      <label for="admin-source-media-types">Media Type</label>
      <SourceChoiceSelect
        id="admin-source-media-types"
        options={SOURCE_MEDIA_TYPES}
        value={fields.mediaTypes}
        onChange={(chosen) => onChange({ ...fields, mediaTypes: chosen })}
      />
      <label for="admin-source-contents">Holds</label>
      <SourceChoiceSelect id="admin-source-contents" options={SOURCE_CONTENTS} value={fields.contents} onChange={(chosen) => onChange({ ...fields, contents: chosen })} />
    </EditDialog>
  );
}

// ---- Connected clients and API events ----

// ---- TMDB ----

/**
 * The server owner's TMDB API Read Access Token, saved and cleared, and shown only as whether one is set, in the line
 * under it and as a row of dots in the empty field, then TMDB's credit: its logo, smaller than ReelRoulette's own and
 * linking to TMDB, and its notice.
 */
export function TmdbCard({ cardRef }: { cardRef: CardRef }) {
  const { admin } = useApp();
  const tmdb = admin.data.value.tmdb;
  const [token, setToken] = useState("");
  const saveReason = token.trim() === "" ? TMDB_TYPE_TOKEN_REASON : null;
  const clearReason = tmdb && !tmdb.tokenSet ? TMDB_NO_TOKEN_REASON : null;
  async function save(): Promise<void> {
    if (!tmdb || saveReason) return;
    if (await admin.saveTmdbToken(token)) setToken("");
  }
  return (
    <section class="card" id="admin-card-tmdb" ref={cardRef}>
      <h3>
        <Icon name="movie" />
        TMDB
      </h3>
      <div class="setting">
        <label class="setting-label" for="admin-tmdb-token">
          API Read Access Token
        </label>
        <div class="card-row card-row-tight">
          <SubmitField
            id="admin-tmdb-token"
            inputType="password"
            fieldClass="text-field"
            placeholder={tmdb?.tokenSet ? TMDB_SAVED_TOKEN_PLACEHOLDER : undefined}
            value={token}
            problem={null}
            flagged={false}
            onInput={setToken}
            onEnter={() => void save()}
          />
          <button
            id="admin-tmdb-save"
            type="button"
            class="icon-btn"
            aria-label="Save the token"
            title={saveReason ?? "Save the token"}
            disabled={!tmdb || saveReason !== null}
            onClick={() => void save()}
          >
            <Icon name="check" />
          </button>
          <button
            id="admin-tmdb-clear"
            type="button"
            class="icon-btn"
            aria-label="Clear the token"
            title={clearReason ?? "Clear the token"}
            disabled={!tmdb || clearReason !== null}
            onClick={() => void admin.clearTmdbToken()}
          >
            <Icon name="delete" />
          </button>
        </div>
        <p class="setting-hint" id="admin-tmdb-state">
          {tmdbTokenLine(tmdb)}
        </p>
        <p class="setting-hint">From the API page of your TMDB account's settings. It goes only to TMDB, with the ids of the movies being fetched.</p>
      </div>
      <div class="tmdb-credit">
        <a class="tmdb-link" href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer" title="TMDB">
          <img class="tmdb-logo" src="/assets/tmdb-logo.svg" alt="TMDB" />
        </a>
        <p class="setting-hint">{TMDB_NOTICE}</p>
      </div>
    </section>
  );
}

/**
 * An Activity list card: its counts as chips, its rows, each a name over its detail, and Copy, which copies the rows as
 * text, popping up `copyTexts`' sentence for how it went.
 */
function ActivityListCard(props: {
  id: string;
  icon: string;
  title: string;
  counts: ReadonlyArray<readonly [string, string | number]>;
  countsId: string;
  rows: readonly ListRow[];
  listId: string;
  copyId: string;
  copyTexts: { copied: string; failed: string };
}) {
  const { copyText } = useApp();
  const copy = useRef<HTMLButtonElement>(null);
  return (
    <section class="card is-sized" id={props.id}>
      <h3>
        <Icon name={props.icon} />
        {props.title}
      </h3>
      <div class="chips" id={props.countsId}>
        {props.counts.map(([label, count]) => (
          <span key={label} class="chip">
            {label}: {count}
          </span>
        ))}
      </div>
      <div class="list mono card-fill themed-scrollbar" id={props.listId}>
        {props.rows.map((row) => (
          <div key={row.key} class="list-row">
            <div class="list-row-main">
              <div class="list-row-name">{row.name}</div>
              <div class="list-row-detail">{row.detail}</div>
            </div>
          </div>
        ))}
      </div>
      <div class="card-row">
        <button id={props.copyId} ref={copy} type="button" class="btn" onClick={() => void copyText(rowsText(props.rows), { ...props.copyTexts, key: "admin-copy" }, copy.current!)}>
          <Icon name="content_copy" />
          Copy
        </button>
      </div>
    </section>
  );
}

export function ClientsCard() {
  const { admin, settings } = useApp();
  const connected = admin.data.value.status?.connectedClients ?? null;
  return (
    <ActivityListCard
      id="admin-card-clients"
      icon="group"
      title="Connected clients"
      counts={[
        ["API sessions", connected?.apiPairedSessions ?? 0],
        ["Control sessions", connected?.controlPairedSessions ?? 0],
        ["Event streams", connected?.sseSubscribers ?? 0]
      ]}
      countsId="admin-client-counts"
      rows={connected ? clientRows(connected.activeSseClients ?? [], Date.now(), settings.showSeconds.value) : []}
      listId="admin-client-list"
      copyId="admin-clients-copy"
      copyTexts={CLIENT_LIST_COPY}
    />
  );
}

/** The live playback sessions, the most recently used first, with the encode slots' counts. */
export function PlaybackSessionsCard() {
  const { admin, settings } = useApp();
  const { playbackDiagnostics: diagnostics, status } = admin.data.value;
  const clients = status?.connectedClients.activeSseClients ?? [];
  return (
    <ActivityListCard
      id="admin-card-playback-sessions"
      icon="smart_display"
      title="Playback sessions"
      counts={playbackCounts(diagnostics)}
      countsId="admin-playback-counts"
      rows={diagnostics ? playbackSessionRows(diagnostics.sessions, clients, Date.now(), settings.showSeconds.value) : []}
      listId="admin-playback-list"
      copyId="admin-playback-copy"
      copyTexts={PLAYBACK_SESSION_LIST_COPY}
    />
  );
}

/** The API events, each box with a menu that copies all of it. */
export function EventsCard() {
  const { admin } = useApp();
  const status = admin.data.value.status;
  const incoming = (status?.incomingApiEvents ?? []).map(eventLine).join("\n");
  const outgoing = (status?.outgoingApiEvents ?? []).map(eventLine).join("\n");
  const incomingBox = useCopyMenu<HTMLDivElement>("incoming events", incoming, "Copy");
  const outgoingBox = useCopyMenu<HTMLDivElement>("outgoing events", outgoing, "Copy");
  return (
    <section class="card is-sized" id="admin-card-events">
      <h3>
        <Icon name="description" />
        API events
      </h3>
      <div class="events card-fill">
        <div>
          <h4>Incoming</h4>
          <div class="logbox mono themed-scrollbar menu-surface" id="admin-events-in" ref={incomingBox}>
            {incoming}
          </div>
        </div>
        <div>
          <h4>Outgoing</h4>
          <div class="logbox mono themed-scrollbar menu-surface" id="admin-events-out" ref={outgoingBox}>
            {outgoing}
          </div>
        </div>
      </div>
    </section>
  );
}

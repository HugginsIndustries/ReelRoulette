import type { ComponentChildren, Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { TestingValues } from "../admin/admin";
import {
  clientRows,
  clientsText,
  controlTokenProblem,
  eventLine,
  hostnameProblem,
  libraryLine,
  portProblem,
  refreshStartReason,
  runningForText,
  sharedTokenProblem,
  SOURCE_PATH_CHECK_MS,
  sourceName,
  sourceNameProblem,
  sourceStatsLine,
  TESTING_MODE_FIRST,
  TESTING_SCENARIOS,
  updateView
} from "../admin/adminModel";
import { noLibraryText } from "../state/lastingStates";
import type { components } from "../types/openapi.generated";
import { actionBlock, createFieldReveal, EMPTY_FIELD, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { NameDialog } from "./Dialog";
import { HeldButton, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";

type SourceStatsResponse = components["schemas"]["SourceStatsResponse"];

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
        <dd id="admin-version">{update?.runningVersion ?? ""}</dd>
        <dt>Running for</dt>
        <dd id="admin-running-for">{runningFor}</dd>
        <dt>Library</dt>
        <dd id="admin-library" title={libraryTip}>
          {libraryText}
        </dd>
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
      <p id="admin-update-line" class="card-status" title={view.line}>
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
interface PathCheck {
  path: string;
  sources: string;
  message: string | null;
}

/**
 * The sources, each with its switch, name, path, statistics, and Edit, and its menu; one Refresh Sources for them all,
 * since a refresh covers every source; and the path of a folder on the server to add, which the server checks as it is
 * typed. Its list grows, so the card has a height of its own, which its bottom edge resizes in Edit Layout, `resizable`.
 */
export function SourcesCard({ cardRef, resizable = false }: { cardRef: CardRef; resizable?: boolean }) {
  const { admin, store } = useApp();
  const { status, library } = admin.data.value;
  const sources = library?.sources ?? [];
  const noLibrary = status !== null && status.libraryState !== "ready";
  // Without a library, Refresh Sources, the path, and Add Source say so in their tooltips.
  const noLibraryReason = noLibrary ? noLibraryText(null) : null;
  const refreshReason = refreshStartReason(noLibrary, store.refreshProgress.value !== null);
  const [edit, setEdit] = useState<{ sourceId: string; name: string } | null>(null);
  const editing = edit ? sources.find((source) => source.sourceId === edit.sourceId) : undefined;

  const [text, setText] = useState("");
  const [check, setCheck] = useState<PathCheck | null>(null);
  const adding = useRef(false);
  const path = text.trim();
  // A source added or removed can change what the server says about the path, so the path is checked again.
  const sourcesKey = sources.map((source) => `${source.sourceId}:${source.rootPath}`).join("\n");

  // The server checks the path once typing rests. An answer for a path no longer in the field is dropped.
  useEffect(() => {
    if (!path || noLibrary) return;
    let current = true;
    const timer = setTimeout(() => {
      void admin.checkSourcePath(path).then((message) => {
        if (current) setCheck({ path, sources: sourcesKey, message });
      });
    }, SOURCE_PATH_CHECK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path, noLibrary, sourcesKey]);

  // Empty, or waiting for the server's answer for the path as it is now, the path disables Add Source unflagged.
  const answer = check !== null && check.path === path && check.sources === sourcesKey ? check : null;
  const problem: FieldProblem | null = !path || !answer ? EMPTY_FIELD : answer.message ? { message: answer.message } : null;
  // Add Source sits beside the path, so any problem in it disables Add Source, and the field's icon says why.
  const block = actionBlock(["path"], { path: problem }, ["path"]);

  async function add(): Promise<void> {
    if (block.disabled || noLibrary || adding.current) return;
    adding.current = true;
    const result = await admin.addSource(path);
    adding.current = false;
    if (result.added) {
      setText("");
      setCheck(null);
    } else if (result.problem) {
      setCheck({ path, sources: sourcesKey, message: result.problem });
    }
  }

  // Edit Source renders beside the card rather than in it, so the card's own styles, such as its heading's, stay off it.
  return (
    <>
      <section class="card is-sized" id="admin-card-sources" ref={cardRef}>
        <div class="card-head">
          <h3>
            <Icon name="folder" />
            Sources
          </h3>
          <ReasonButton id="admin-sources-refresh" reason={refreshReason} onClick={() => void admin.startRefresh()}>
            <Icon name="sync" />
            Refresh Sources
          </ReasonButton>
        </div>
        <div class="list card-fill themed-scrollbar" id="admin-source-list">
          {sources.map((source) => (
            <SourceRow key={source.sourceId} source={source} onEdit={() => setEdit({ sourceId: source.sourceId, name: sourceName(source) })} />
          ))}
        </div>
        <div class="setting">
          <label class="setting-label" for="admin-source-path">
            Add a folder on the server
          </label>
          <div class="card-row card-row-tight">
            <ValidatedField class="grow" problem={problem} flagged={isFlagged(problem)}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  id="admin-source-path"
                  class="ctl"
                  placeholder="/media/new-folder"
                  autocomplete="off"
                  disabled={noLibrary}
                  title={noLibraryReason ?? undefined}
                  value={text}
                  onInput={(event) => setText(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.isComposing) {
                      event.preventDefault();
                      void add();
                    }
                  }}
                />
              )}
            </ValidatedField>
            <HeldButton
              id="admin-source-add"
              class="btn"
              disabled={block.disabled || noLibrary}
              heldReason={null}
              disabledReason={noLibraryReason}
              onClick={() => void add()}
            >
              Add Source
            </HeldButton>
          </div>
          <p class="setting-hint">The server checks the path as you type: a folder on the server that isn't a source yet.</p>
        </div>
        {resizable ? <div class="resize-handle" title="Drag to resize"></div> : null}
      </section>
      {edit && editing ? (
        <EditSourceDialog source={editing} sources={sources} name={edit.name} onInput={(name) => setEdit({ ...edit, name })} onClose={() => setEdit(null)} />
      ) : null}
    </>
  );
}

/** A source's row: its switch, name, path, and statistics, and Edit. Its menu acts as the switch, Edit, and Remove do. */
function SourceRow({ source, onEdit }: { source: SourceStatsResponse; onEdit: () => void }) {
  const { admin } = useApp();
  const row = useRef<HTMLDivElement>(null);
  const name = sourceName(source);
  const enabled = source.isEnabled;
  useMenuSurface(row, () => [
    [{ label: enabled ? "Disable" : "Enable", icon: enabled ? "visibility_off" : "visibility", onPick: () => void admin.setSourceEnabled(source, !enabled) }],
    [
      { label: "Edit…", icon: "edit_note", onPick: onEdit },
      { label: "Remove…", icon: "remove", danger: true, onPick: () => void admin.removeSource(source) }
    ]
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

/** Edit Source: the source's name, which no other source may have, and Remove, since the source's files stay on disk. */
function EditSourceDialog(props: {
  source: SourceStatsResponse;
  sources: readonly SourceStatsResponse[];
  name: string;
  onInput: (name: string) => void;
  onClose: () => void;
}) {
  const { source, sources, name, onInput, onClose } = props;
  const { admin } = useApp();
  const problem = sourceNameProblem(name, source.sourceId, sources);
  return (
    <NameDialog
      title="Edit Source"
      label="Source Name"
      fieldId="admin-source-edit-name"
      saveId="admin-source-edit-save"
      value={name}
      problem={problem}
      flagged={isFlagged(problem)}
      onInput={onInput}
      onSave={() => void admin.renameSource(source, name).then((renamed) => renamed && onClose())}
      onCancel={onClose}
      deleteLabel="Remove"
      onDelete={() => void admin.removeSource(source).then((removed) => removed && onClose())}
    />
  );
}

// ---- Testing suite ----

const NO_SCENARIOS = Object.fromEntries(TESTING_SCENARIOS.map(({ flag }) => [flag, false])) as Omit<TestingValues, "testingModeEnabled">;

/**
 * Testing mode and the fault scenarios it allows, which the server needs testing mode on for. Its list grows, so the
 * card has a height of its own, which its bottom edge resizes in Edit Layout, `resizable`.
 */
export function TestingCard({ cardRef, resizable = false }: { cardRef: CardRef; resizable?: boolean }) {
  const { admin } = useApp();
  const testing = admin.data.value.testing;
  const revision = admin.testingRevision.value;
  const [values, setValues] = useState<TestingValues>({ testingModeEnabled: false, ...NO_SCENARIOS });

  useEffect(() => {
    if (!testing) return;
    setValues({
      testingModeEnabled: testing.testingModeEnabled,
      forceApiVersionMismatch: testing.forceApiVersionMismatch,
      forceCapabilityMismatch: testing.forceCapabilityMismatch,
      forceApiUnavailable: testing.forceApiUnavailable,
      forceMediaMissing: testing.forceMediaMissing,
      forceSseDisconnect: testing.forceSseDisconnect
    });
  }, [revision, testing !== null]);

  const scenarioReason = values.testingModeEnabled ? null : TESTING_MODE_FIRST;
  return (
    <section class="card is-sized" id="admin-card-testing" ref={cardRef}>
      <h3>
        <Icon name="bug_report" />
        Testing suite
      </h3>
      <div class="choice-row">
        <label>
          <input
            type="checkbox"
            id="admin-testing-mode"
            checked={values.testingModeEnabled}
            onChange={(event) => {
              const on = event.currentTarget.checked;
              // Turning testing mode off clears the scenarios, as the server does.
              setValues(on ? { ...values, testingModeEnabled: true } : { testingModeEnabled: false, ...NO_SCENARIOS });
            }}
          />
          Testing mode
        </label>
      </div>
      <div class="card-fill choice-stack themed-scrollbar" id="admin-testing-scenarios">
        {TESTING_SCENARIOS.map(({ flag, label }) => (
          <label key={flag} title={scenarioReason ?? undefined}>
            <input type="checkbox" data-flag={flag} checked={values[flag]} disabled={scenarioReason !== null} onChange={(event) => setValues({ ...values, [flag]: event.currentTarget.checked })} />
            {label}
          </label>
        ))}
      </div>
      <div class="card-row">
        <button id="admin-testing-apply" type="button" class="btn" disabled={!testing} onClick={() => void admin.applyTesting(values)}>
          Apply
        </button>
        <button id="admin-testing-reset" type="button" class="btn" disabled={!testing} onClick={() => void admin.resetTesting()}>
          Reset
        </button>
      </div>
      {resizable ? <div class="resize-handle" title="Drag to resize"></div> : null}
    </section>
  );
}

// ---- Connected clients and API events ----

export function ClientsCard() {
  const { admin, settings, copyText } = useApp();
  const connected = admin.data.value.status?.connectedClients ?? null;
  const rows = connected ? clientRows(connected.activeSseClients ?? [], Date.now(), settings.showSeconds.value) : [];
  const copy = useRef<HTMLButtonElement>(null);
  const counts: Array<[string, number]> = [
    ["API sessions", connected?.apiPairedSessions ?? 0],
    ["Control sessions", connected?.controlPairedSessions ?? 0],
    ["Event streams", connected?.sseSubscribers ?? 0]
  ];
  return (
    <section class="card is-sized" id="admin-card-clients">
      <h3>
        <Icon name="group" />
        Connected clients
      </h3>
      <div class="chips" id="admin-client-counts">
        {counts.map(([label, count]) => (
          <span key={label} class="chip">
            {label}: {count}
          </span>
        ))}
      </div>
      <div class="list mono card-fill themed-scrollbar" id="admin-client-list">
        {rows.map((row) => (
          <div key={row.key} class="list-row">
            <div class="list-row-main">
              <div class="list-row-name">{row.name}</div>
              <div class="list-row-detail">{row.detail}</div>
            </div>
          </div>
        ))}
      </div>
      <div class="card-row">
        <button
          id="admin-clients-copy"
          ref={copy}
          type="button"
          class="btn"
          onClick={() => void copyText(clientsText(rows), { copied: "Client list copied.", failed: "Copying the client list failed.", key: "admin-copy" }, copy.current!)}
        >
          <Icon name="content_copy" />
          Copy
        </button>
      </div>
    </section>
  );
}

export function EventsCard() {
  const { admin } = useApp();
  const status = admin.data.value.status;
  return (
    <section class="card is-sized" id="admin-card-events">
      <h3>
        <Icon name="description" />
        API events
      </h3>
      <div class="events card-fill">
        <div>
          <h4>Incoming</h4>
          <div class="logbox mono themed-scrollbar" id="admin-events-in">
            {(status?.incomingApiEvents ?? []).map(eventLine).join("\n")}
          </div>
        </div>
        <div>
          <h4>Outgoing</h4>
          <div class="logbox mono themed-scrollbar" id="admin-events-out">
            {(status?.outgoingApiEvents ?? []).map(eventLine).join("\n")}
          </div>
        </div>
      </div>
    </section>
  );
}

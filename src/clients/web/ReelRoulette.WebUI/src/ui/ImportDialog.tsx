import type { RefObject } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { SOURCE_PATH_CHECK_MS } from "../admin/adminModel";
import { remapEntries, type ImportSource, type RemapRequest } from "../admin/libraryTransfer";
import { actionBlock, EMPTY_FIELD, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { Dialog } from "./Dialog";
import { HeldButton, ValidatedField } from "./FieldValidation";

// The import dialog: an uploaded library's sources, each pointed at its folder on this server or left empty to
// keep its path, before the library is replaced.

/** The server's answer for a path typed in a source folder's field. */
interface PathCheck {
  path: string;
  message: string | null;
}

/**
 * A source's field, under the source's name, with its old folder as the field's hint, which an empty field keeps. The
 * server checks the path typed once typing rests: only that it is a full path to a folder on the server. An answer for a
 * path no longer in the field is dropped.
 */
function RemapField(props: {
  id: string;
  source: ImportSource;
  value: string;
  problem: FieldProblem | null;
  controlRef?: RefObject<HTMLInputElement | null>;
  onInput: (text: string) => void;
  onCheck: (check: PathCheck) => void;
  onEnter: () => void;
}) {
  const { id, source, value, problem, controlRef, onInput, onCheck, onEnter } = props;
  const { admin } = useApp();
  const path = value.trim();
  const report = useRef(onCheck);
  report.current = onCheck;
  useEffect(() => {
    if (!path) return;
    let current = true;
    const timer = setTimeout(() => {
      void admin.checkSourcePath(path, { forImport: true }).then((message) => {
        if (current) report.current({ path, message });
      });
    }, SOURCE_PATH_CHECK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path]);

  return (
    <>
      <label for={id}>{source.name}</label>
      <ValidatedField problem={problem} flagged={isFlagged(problem)} controlRef={controlRef}>
        {(control) => (
          <input
            {...control}
            type="text"
            id={id}
            class="ctl"
            autocomplete="off"
            placeholder={source.rootPath}
            value={value}
            onInput={(event) => onInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault();
                onEnter();
              }
            }}
          />
        )}
      </ValidatedField>
    </>
  );
}

/**
 * Asks where each of an uploaded library's sources is on this server: one field per source, under its name, every one
 * empty at the start, which keeps its old folder. Import asks to replace the library, and Cancel cancels the import.
 */
export function ImportDialog({ request }: { request: RemapRequest }) {
  const { admin } = useApp();
  const { file, sources } = request;
  const titleId = useId();
  const first = useRef<HTMLInputElement>(null);
  const [texts, setTexts] = useState<string[]>(() => sources.map(() => ""));
  const [checks, setChecks] = useState<Array<PathCheck | null>>(() => sources.map(() => null));
  const fields = sources.map((_, index) => String(index));
  // An empty field keeps its source's folder, so it has no problem; a path waiting for the server's answer disables
  // Import unflagged, and one the server refused is flagged with its sentence.
  const problems: Record<string, FieldProblem | null> = Object.fromEntries(
    sources.map((_, index) => {
      const path = texts[index]!.trim();
      const check = checks[index];
      const answer = check && check.path === path ? check : null;
      return [String(index), !path ? null : !answer ? EMPTY_FIELD : answer.message ? { message: answer.message } : null];
    })
  );
  // The fields are in the dialog Import is in, so any problem in one disables Import, and the field's icon says why.
  const disabled = actionBlock(fields, problems, fields).disabled;

  function submit(): void {
    if (!disabled) void admin.transfer.replace(remapEntries(sources, texts));
  }

  return (
    <Dialog id="admin-import-dialog" labelledBy={titleId} onCancel={() => admin.transfer.cancelRemap()} initialFocus={first}>
      <div class="dialog-body">
        <h3 id={titleId}>Import {file}</h3>
        <p class="dialog-message">Its source folders were on another machine. Point each one at its folder on this server, or leave it to keep the path.</p>
        {sources.map((source, index) => (
          <RemapField
            key={source.rootPath}
            id={`admin-import-folder-${index}`}
            source={source}
            value={texts[index]!}
            problem={problems[String(index)] ?? null}
            controlRef={index === 0 ? first : undefined}
            onInput={(text) => setTexts((all) => all.map((old, at) => (at === index ? text : old)))}
            onCheck={(check) => setChecks((all) => all.map((old, at) => (at === index ? check : old)))}
            onEnter={submit}
          />
        ))}
        <div class="dialog-actions">
          <span class="dialog-spacer" />
          <button type="button" class="btn" onClick={() => admin.transfer.cancelRemap()}>
            Cancel
          </button>
          <HeldButton id="admin-import-submit" class="btn" disabled={disabled} heldReason={null} onClick={submit}>
            Import
          </HeldButton>
        </div>
      </div>
    </Dialog>
  );
}

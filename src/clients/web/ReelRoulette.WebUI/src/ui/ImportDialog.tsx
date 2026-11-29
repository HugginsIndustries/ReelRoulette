import type { RefObject } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { SOURCE_PATH_CHECK_MS } from "../admin/adminModel";
import { remapEntries, type RemapRequest } from "../admin/libraryTransfer";
import { actionBlock, EMPTY_FIELD, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { Dialog } from "./Dialog";
import { HeldButton, ValidatedField } from "./FieldValidation";

// The import dialog: an uploaded library's source folders, each pointed at its folder on this server or left empty to
// keep its path, before the library is replaced.

/** The server's answer for a path typed in a source folder's field. */
interface PathCheck {
  path: string;
  message: string | null;
}

/**
 * A source folder's field, its old path as its label. The server checks the path typed once typing rests: only that it
 * is a full path to a folder on the server. An answer for a path no longer in the field is dropped.
 */
function RemapField(props: {
  id: string;
  from: string;
  value: string;
  problem: FieldProblem | null;
  controlRef?: RefObject<HTMLInputElement | null>;
  onInput: (text: string) => void;
  onCheck: (check: PathCheck) => void;
  onEnter: () => void;
}) {
  const { id, from, value, problem, controlRef, onInput, onCheck, onEnter } = props;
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
      <label for={id}>{from}</label>
      <ValidatedField problem={problem} flagged={isFlagged(problem)} controlRef={controlRef}>
        {(control) => (
          <input
            {...control}
            type="text"
            id={id}
            class="ctl"
            autocomplete="off"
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
 * Asks where each of an uploaded library's source folders is on this server: one field per folder, every one empty at
 * the start, which keeps its path. Import asks to replace the library, and Cancel cancels the import.
 */
export function ImportDialog({ request }: { request: RemapRequest }) {
  const { admin } = useApp();
  const { file, folders } = request;
  const titleId = useId();
  const first = useRef<HTMLInputElement>(null);
  const [texts, setTexts] = useState<string[]>(() => folders.map(() => ""));
  const [checks, setChecks] = useState<Array<PathCheck | null>>(() => folders.map(() => null));
  const fields = folders.map((_, index) => String(index));
  // An empty field keeps its folder's path, so it has no problem; a path waiting for the server's answer disables
  // Import unflagged, and one the server refused is flagged with its sentence.
  const problems: Record<string, FieldProblem | null> = Object.fromEntries(
    folders.map((_, index) => {
      const path = texts[index]!.trim();
      const check = checks[index];
      const answer = check && check.path === path ? check : null;
      return [String(index), !path ? null : !answer ? EMPTY_FIELD : answer.message ? { message: answer.message } : null];
    })
  );
  // The fields are in the dialog Import is in, so any problem in one disables Import, and the field's icon says why.
  const disabled = actionBlock(fields, problems, fields).disabled;

  function submit(): void {
    if (!disabled) void admin.transfer.replace(remapEntries(folders, texts));
  }

  return (
    <Dialog id="admin-import-dialog" labelledBy={titleId} onCancel={() => admin.transfer.cancelRemap()} initialFocus={first}>
      <div class="dialog-body">
        <h3 id={titleId}>Import {file}</h3>
        <p class="dialog-message">Its source folders were on another machine. Point each one at its folder on this server, or leave it to keep the path.</p>
        {folders.map((from, index) => (
          <RemapField
            key={from}
            id={`admin-import-folder-${index}`}
            from={from}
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

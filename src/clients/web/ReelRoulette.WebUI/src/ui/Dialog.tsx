import type { ComponentChildren, RefObject } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { CONTROL_TOKEN_MESSAGE, CONTROL_TOKEN_TITLE } from "../api/controlAccess";
import type { OpenDialog } from "../dialogs/dialogs";
import { actionBlock, isFlagged, type FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { useCopyMenu } from "./CopyMenu";
import { HeldButton, ValidatedField, type FieldValidationOptions } from "./FieldValidation";

// The WebUI's dialog: a themed modal in the browser's top layer, so each one opens above any dialog already open, and
// above the overlays and fullscreen. It is rendered inside the fullscreen stage, so it shows in iOS pseudo-fullscreen
// too. Android's back gesture or a click outside closes only the top one, and the browser's Escape closes none. Auto
// Tag, which covers the whole page, is one too, with its own class, no outside to click, and a scan to wait for.

export interface DialogProps {
  /** The id of what names it: its heading, or a confirmation's or notice's message. Admin, which has no heading, has none. */
  labelledBy?: string;
  /** For a confirmation or a notice. */
  role?: "alertdialog";
  /** A click outside, or the browser closing it, as Android's back gesture does. */
  onCancel: () => void;
  /** Takes focus when it opens. */
  initialFocus: RefObject<HTMLElement | null>;
  /** Selects the text of the field that takes focus. */
  selectInitial?: boolean;
  id?: string;
  /** In place of the in-app dialog's own `app-dialog`. */
  class?: string;
  /** False when a click on the dialog itself isn't a click outside it, as for one that covers the whole page. */
  backdropCancels?: boolean;
  /** Whether a close the browser makes anyway, after its cancel, opens it again, as Auto Tag does while a scan runs. */
  stayOpen?: () => boolean;
  children: ComponentChildren;
}

/** A modal that opens when it renders and closes when it stops rendering. */
export function Dialog(props: DialogProps) {
  const { labelledBy, role, onCancel, initialFocus, selectInitial, id, backdropCancels = true, stayOpen, children } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  const keepOpen = useRef(stayOpen);
  keepOpen.current = stayOpen;
  /** Whether the last press on the dialog started on its backdrop, or null before any press. */
  const pressOnBackdrop = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    let closing = false;
    // The browser asks to close it on a back gesture; this page decides what closing means.
    const onBrowserCancel = (event: Event) => {
      event.preventDefault();
      cancel.current();
    };
    const show = () => {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    };
    // Some browsers close it anyway after repeated requests, so a close this page didn't make is a cancel, and one that
    // should stay open opens again.
    const onBrowserClose = () => {
      if (closing) {
        return;
      }
      cancel.current();
      if (keepOpen.current?.()) {
        show();
      }
    };
    // Escape is the browser's, so it closes no dialog. The browser fires keydown before its close request, and when the
    // page cancels the keydown, nothing further happens: no cancel, and the dialog stays open
    // (https://html.spec.whatwg.org/multipage/interaction.html#close-requests). A back gesture fires no keydown, so it
    // still comes as a cancel. Heard from the page, not only the dialog, since focus is on the body after a press on a
    // part of the dialog that takes no focus.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    dialog.addEventListener("cancel", onBrowserCancel);
    dialog.addEventListener("close", onBrowserClose);
    document.addEventListener("keydown", onKeyDown);
    show();
    const target = initialFocus.current;
    target?.focus();
    if (selectInitial && target instanceof HTMLInputElement) {
      target.select();
    }
    return () => {
      closing = true;
      dialog.removeEventListener("cancel", onBrowserCancel);
      dialog.removeEventListener("close", onBrowserClose);
      document.removeEventListener("keydown", onKeyDown);
      if (dialog.open && typeof dialog.close === "function") {
        dialog.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      id={id}
      class={props.class ?? "app-dialog"}
      role={role}
      aria-labelledby={labelledBy}
      onPointerDown={(event) => {
        pressOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // The content fills the dialog, so a click on the dialog itself landed on the backdrop. A press that started
        // inside, such as selecting a field's text, doesn't count.
        const startedOnBackdrop = pressOnBackdrop.current;
        pressOnBackdrop.current = null;
        if (backdropCancels && event.target === event.currentTarget && startedOnBackdrop !== false) {
          cancel.current();
        }
      }}
    >
      {children}
    </dialog>
  );
}

export interface EditDialogProps {
  title: string;
  saveId: string;
  /** Save's label, such as Continue for a step before an action. Defaults to Save. */
  saveLabel?: string;
  saveDisabled?: boolean;
  /** Save's tooltip while it's disabled for a reason no field shows, such as a refresh that runs. */
  saveDisabledReason?: string;
  onSave: () => void;
  onCancel: () => void;
  /** Shows a red Delete, which should ask first in a dialog stacked above. */
  onDelete?: () => void;
  /** Delete's label, such as Remove for a source, whose files stay on disk. Defaults to Delete. */
  deleteLabel?: string;
  /** The field that takes focus, with its text selected, as it opens, in place of Cancel. */
  initialField?: RefObject<HTMLInputElement | null>;
  children: ComponentChildren;
}

/** A dialog that edits something: its title, its fields, an optional Delete on the left, and Cancel and Save. */
export function EditDialog(props: EditDialogProps) {
  const { title, saveId, saveLabel = "Save", saveDisabled = false, saveDisabledReason, onSave, onCancel, onDelete, deleteLabel = "Delete", initialField, children } = props;
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog labelledBy={titleId} onCancel={onCancel} initialFocus={initialField ?? cancel} selectInitial>
      <div class="dialog-body">
        <h3 id={titleId}>{title}</h3>
        {children}
        <div class="dialog-actions">
          {onDelete ? (
            <button type="button" class="btn btn-danger" onClick={onDelete}>
              {deleteLabel}
            </button>
          ) : null}
          <span class="dialog-spacer" />
          <button ref={cancel} type="button" class="btn" onClick={onCancel}>
            Cancel
          </button>
          <HeldButton id={saveId} class="btn" disabled={saveDisabled} heldReason={null} disabledReason={saveDisabledReason} onClick={onSave}>
            {saveLabel}
          </HeldButton>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * `onSave` is also Enter in the name, while it has no problem. The caller closes the dialog, or keeps it open with the
 * server's refusal as the name's problem.
 */
export interface NameDialogProps extends Omit<EditDialogProps, "saveDisabled" | "initialField" | "children"> {
  /** The name field's label. */
  label: string;
  fieldId: string;
  /** "password" for a secret, such as the control token. Defaults to "text". */
  inputType?: "text" | "password";
  value: string;
  /** The name's problem, from the field validation pattern. Any problem disables Save, since the field is beside it. */
  problem: FieldProblem | null;
  /** Whether the field shows its problem, from `isFlagged`. */
  flagged: boolean;
  onInput: (text: string) => void;
  /** Fields after the name, such as Edit Tag's category. */
  children?: ComponentChildren;
}

export interface SubmitFieldProps<F extends string = string> {
  id: string;
  /** The field's name where no label names it. */
  ariaLabel?: string;
  /** "password" for a secret, such as the control token. Defaults to "text". */
  inputType?: "text" | "password";
  /** The input's classes. Defaults to the shared `ctl`. */
  class?: string;
  /** The classes of the field around the input, such as `text-field` for its width in a card. */
  fieldClass?: string;
  placeholder?: string;
  value: string;
  /** The field's problem, from the field validation pattern. */
  problem: FieldProblem | null;
  /** Whether the field shows its problem, from `isFlagged`. */
  flagged: boolean;
  controlRef?: RefObject<HTMLInputElement | null>;
  /** Moves to the field when it's revealed, from the field validation pattern. */
  reveal?: FieldValidationOptions<F, HTMLInputElement>["reveal"];
  onInput: (text: string) => void;
  /** Enter, outside composing text, such as a save, which decides itself whether it can run. */
  onEnter: () => void;
}

/** A text field using the field validation pattern, whose Enter submits what it's in, such as a dialog's Save. */
export function SubmitField<F extends string = string>(props: SubmitFieldProps<F>) {
  const { id, ariaLabel, inputType = "text", class: classes = "ctl", fieldClass, placeholder, value, problem, flagged, controlRef, reveal } = props;
  const { onInput, onEnter } = props;
  return (
    <ValidatedField class={fieldClass} problem={problem} flagged={flagged} controlRef={controlRef} reveal={reveal}>
      {(control) => (
        <input
          {...control}
          // Preact types each input type's attributes apart, so the type is spread.
          {...(inputType === "password" ? { type: "password" } : { type: "text" })}
          id={id}
          aria-label={ariaLabel}
          class={classes}
          autocomplete="off"
          placeholder={placeholder}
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
  );
}

/**
 * An edit dialog with a name field using the field validation pattern, and any fields after it. It opens with the name
 * focused and selected.
 */
export function NameDialog({ label, fieldId, inputType = "text", value, problem, flagged, onInput, children, ...dialog }: NameDialogProps) {
  const name = useRef<HTMLInputElement>(null);
  // The name is a field of the dialog Save is in, so any problem in it disables Save.
  const saveDisabled = actionBlock(["name"], { name: problem }, ["name"]).disabled;
  return (
    <EditDialog {...dialog} saveDisabled={saveDisabled} initialField={name}>
      <label for={fieldId}>{label}</label>
      <SubmitField
        id={fieldId}
        inputType={inputType}
        value={value}
        problem={problem}
        flagged={flagged}
        controlRef={name}
        onInput={onInput}
        onEnter={() => {
          if (!saveDisabled) dialog.onSave();
        }}
      />
      {children}
    </EditDialog>
  );
}

/** A confirmation's or a notice's message, with a menu that copies it. */
function DialogMessage({ id, message }: { id: string; message: string }) {
  const element = useCopyMenu<HTMLParagraphElement>("text", message);
  return <p id={id} class="dialog-message menu-surface" ref={element}>{message}</p>;
}

/** One of a question's actions: its button's label, whether it's red, and the answer it gives. */
interface AskAction {
  label: string;
  danger: boolean;
  answer: boolean | string;
}

/** A confirmation's or a choice's actions, as `AskDialog` shows them after Cancel. */
function askActions(dialog: Extract<OpenDialog, { kind: "confirm" | "choice" }>): AskAction[] {
  return dialog.kind === "confirm"
    ? [{ label: dialog.confirmLabel, danger: dialog.danger, answer: true }]
    : dialog.choices.map((choice) => ({ label: choice, danger: false, answer: choice }));
}

/**
 * Asks before an action, or which of several to take: Cancel, then a button for each action. Cancel starts focused, so
 * Enter never acts by default.
 */
function AskDialog({ message, actions, answer }: { message: string; actions: readonly AskAction[]; answer: (answer: boolean | string) => void }) {
  const messageId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog role="alertdialog" labelledBy={messageId} onCancel={() => answer(false)} initialFocus={cancel}>
      <div class="dialog-body">
        <DialogMessage id={messageId} message={message} />
        <div class="dialog-actions">
          <span class="dialog-spacer" />
          <button ref={cancel} type="button" class="btn" onClick={() => answer(false)}>
            Cancel
          </button>
          {actions.map((action) => (
            <button key={action.label} type="button" class={action.danger ? "btn btn-danger" : "btn"} onClick={() => answer(action.answer)}>
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

/** Something the user must see, with one OK, and after it the notice's action when it offers one. OK starts focused. */
function NoticeDialog({ dialog, answer }: { dialog: Extract<OpenDialog, { kind: "notice" }>; answer: (confirmed: boolean) => void }) {
  const messageId = useId();
  const ok = useRef<HTMLButtonElement>(null);
  return (
    <Dialog role="alertdialog" labelledBy={messageId} onCancel={() => answer(false)} initialFocus={ok}>
      <div class="dialog-body">
        <DialogMessage id={messageId} message={dialog.message} />
        <div class="dialog-actions">
          <span class="dialog-spacer" />
          <button ref={ok} type="button" class="btn" onClick={() => answer(false)}>
            OK
          </button>
          {dialog.action ? (
            <button type="button" class="btn" onClick={() => answer(true)}>
              {dialog.action}
            </button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/** The control-token prompt, while an admin action asks for the token. */
function ControlTokenDialog() {
  const { controlAccess } = useApp();
  const view = controlAccess.prompt.value;
  if (!view) {
    return null;
  }
  return (
    <NameDialog
      title={CONTROL_TOKEN_TITLE}
      label={CONTROL_TOKEN_MESSAGE}
      fieldId="control-token-input"
      saveId="control-token-continue"
      saveLabel="Continue"
      inputType="password"
      value={view.token}
      problem={view.problem}
      flagged={isFlagged(view.problem)}
      onInput={controlAccess.input}
      onSave={() => void controlAccess.submit()}
      onCancel={controlAccess.cancel}
    />
  );
}

/**
 * The control-token prompt, and the confirmations, choices, and notices the dialog service shows, each above the ones
 * before it.
 */
export function DialogHost() {
  const { dialogs } = useApp();
  return (
    <>
      <ControlTokenDialog />
      {dialogs.open.value.map((dialog) => {
        const answer = (value: boolean | string) => dialogs.answer(dialog.id, value);
        return dialog.kind === "notice" ? (
          <NoticeDialog key={dialog.id} dialog={dialog} answer={answer} />
        ) : (
          <AskDialog key={dialog.id} message={dialog.message} actions={askActions(dialog)} answer={answer} />
        );
      })}
    </>
  );
}

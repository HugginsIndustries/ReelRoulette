import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";

/** What is wrong with a field's value. Its message is the tooltip, which says what the field expects. */
export interface FieldProblem {
  message: string;
  /**
   * A field that may sit empty, such as a name typed for an action, is empty: never flagged, so it has no message, and
   * it disables the action that needs it. A field that must always hold a value for the app to work, such as Advance
   * after, never sets this: emptied, it has a message and is flagged, so the user sees it.
   */
  empty?: boolean;
}

/** The problem of a field that may sit empty, while it is empty. */
export const EMPTY_FIELD: FieldProblem = { message: "", empty: true };

/** Whether a field shows its problem: always, except while a field that may sit empty is empty. */
export function isFlagged(problem: FieldProblem | null): boolean {
  return problem !== null && !problem.empty;
}

/** What an action's fields do to it. */
export interface ActionBlock<F extends string = string> {
  /** The action is disabled: it dims, and pressing it does nothing. */
  disabled: boolean;
  /** The first field elsewhere whose problem holds the action, which pressing it moves to, or null. */
  heldBy: F | null;
}

/**
 * Decides whether an action can proceed. A field that may sit empty disables it while it is empty, and so does any
 * problem in a field that sits right next to it (`beside`): a field beside its button, or a field of the dialog the
 * action is in, which says why itself. Otherwise the first of its fields, in order, with a problem holds it. Disabling
 * wins over holding.
 */
export function actionBlock<F extends string>(
  fields: readonly F[],
  problems: Readonly<Record<F, FieldProblem | null>>,
  beside: readonly F[] = []
): ActionBlock<F> {
  const disabled = fields.some((field) => problems[field]?.empty) || beside.some((field) => problems[field] !== null);
  return { disabled, heldBy: disabled ? null : (fields.find((field) => problems[field] !== null) ?? null) };
}

/**
 * Moves to a field when an action it holds is pressed. The field's component attaches its move, which shows the
 * field's section and focuses its control, and `reveal` runs it at once, within the press, since a phone opens its
 * on-screen keyboard only for a focus made within the press, and then brings the focused field above it.
 */
export interface FieldReveal<F extends string = string> {
  /** Runs the move attached for `field`, at once; nothing while none is attached. */
  reveal(field: F): void;
  /** Attaches `field`'s move and returns its removal, which leaves a move attached for the field since in place. */
  attach(field: F, move: () => void): () => void;
}

export function createFieldReveal<F extends string>(): FieldReveal<F> {
  const moves = new Map<F, () => void>();
  return {
    reveal(field) {
      moves.get(field)?.();
    },
    attach(field, move) {
      moves.set(field, move);
      return () => {
        if (moves.get(field) === move) {
          moves.delete(field);
        }
      };
    }
  };
}

export interface SettingFieldOptions {
  /** The value in use, as the field shows it. */
  inUse(): string;
  /** The field's problem, which a setting that must always hold a value gives an emptied field too, or null. */
  problemOf(text: string): FieldProblem | null;
  /** Takes a value that has no problem, which then previews until Apply saves it. */
  take(text: string): void;
}

/**
 * The field of a setting that must always hold a value. A valid value typed is taken only on Enter or when the field
 * loses focus or hides, so a value passed through on the way, such as the "1" of "120", never takes effect. While the
 * field has focus, a value that is not valid stays flagged; once it loses focus, or hides, it shows the value in use
 * again, unflagged.
 */
export interface SettingField {
  readonly text: ReadonlySignal<string>;
  readonly problem: ReadonlySignal<FieldProblem | null>;
  /** A valid value other than the one in use is typed and not taken yet, so it counts as an unsaved change. */
  readonly typed: ReadonlySignal<boolean>;
  /** Text the field refuses is typed, which a reload would lose, though it's no change to save. */
  readonly refused: ReadonlySignal<boolean>;
  /** The field's text, as typed. */
  input(text: string): void;
  /** Enter, or the tab's action that uses it: takes a valid value typed since the last one taken. */
  commit(): void;
  /** The field loses focus or hides: takes a valid value typed since the last one taken, then shows the value in use. */
  leave(): void;
  /** Shows the value in use again, dropping what was typed, as after Reset to defaults puts the values back. */
  show(): void;
}

export function createSettingField(options: SettingFieldOptions): SettingField {
  const text = signal(options.inUse());
  const problem = computed(() => options.problemOf(text.value));
  /** Typed since the last value taken, or since the field showed the value in use. */
  const edited = signal(false);
  const typed = computed(() => edited.value && problem.value === null && text.value !== options.inUse());
  const refused = computed(() => edited.value && problem.value !== null);

  function commit(): void {
    if (edited.peek() && problem.peek() === null) {
      batch(() => {
        edited.value = false;
        options.take(text.peek());
      });
    }
  }

  function show(): void {
    batch(() => {
      edited.value = false;
      text.value = options.inUse();
    });
  }

  return {
    text,
    problem,
    typed,
    refused,
    input(next) {
      batch(() => {
        text.value = next;
        edited.value = true;
      });
    },
    commit,
    leave() {
      commit();
      show();
    },
    show
  };
}

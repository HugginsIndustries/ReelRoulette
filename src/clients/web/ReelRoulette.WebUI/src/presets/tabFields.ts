import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { createFieldReveal, type FieldProblem, type FieldReveal } from "../validation/fieldValidation";

/** A field of a tab whose changes wait for Apply. */
export interface TabField {
  /** The field's problem, which holds the tab's actions, or null. */
  readonly problem: ReadonlySignal<FieldProblem | null>;
  /** Why it holds an action, its title, ending "to apply" or "first". */
  heldReason(ending: string): string;
  /** For a field that keeps its text until Enter or it's left: a valid change is typed in it and not taken yet. */
  readonly typed?: ReadonlySignal<boolean>;
  /** For such a field: text it refuses is typed in it. */
  readonly refused?: ReadonlySignal<boolean>;
  /** Takes a valid value typed in such a field, as Enter does. */
  commit?(): void;
}

/**
 * The fields of a tab whose changes wait for Apply, each added by its element's id while it can be changed. One with a
 * problem holds the tab's actions, which move to it.
 */
export interface TabFields {
  /** Each field's problem, or null, by id, in the order they were added. */
  readonly problems: ReadonlySignal<Readonly<Record<string, FieldProblem | null>>>;
  /** A valid change is typed in a field and not taken yet. */
  readonly typed: ReadonlySignal<boolean>;
  /** Text a field refuses is typed in it, which a reload would lose. */
  readonly refused: ReadonlySignal<boolean>;
  /** Moves to a field when an action it holds is pressed. */
  readonly reveal: FieldReveal;
  /** Adds a field, and returns its removal. */
  add(id: string, field: TabField): () => void;
  /** Why the field holds an action. */
  heldReason(id: string, ending: string): string;
  /** Takes each valid value still being typed, before an action uses them: a tap on iOS leaves a field focused. */
  commit(): void;
}

export function createTabFields(): TabFields {
  const fields = signal<ReadonlyMap<string, TabField>>(new Map());
  return {
    problems: computed(() => Object.fromEntries(Array.from(fields.value, ([id, field]) => [id, field.problem.value]))),
    typed: computed(() => Array.from(fields.value.values()).some((field) => field.typed?.value)),
    refused: computed(() => Array.from(fields.value.values()).some((field) => field.refused?.value)),
    reveal: createFieldReveal(),
    add(id, field) {
      fields.value = new Map(fields.peek()).set(id, field);
      return () => {
        if (fields.peek().get(id) === field) {
          const left = new Map(fields.peek());
          left.delete(id);
          fields.value = left;
        }
      };
    },
    heldReason: (id, ending) => fields.peek().get(id)?.heldReason(ending) ?? "",
    commit() {
      fields.peek().forEach((field) => field.commit?.());
    }
  };
}

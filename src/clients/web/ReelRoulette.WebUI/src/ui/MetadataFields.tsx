import type { EditedSection, MetadataEditorView } from "../info/metadataEditor";
import { METADATA_FIELDS, type MetadataField } from "../library/itemMetadata";
import { isFlagged } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { HeldButton, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";

/** The editor's Discard changes, which drops what was typed and closes it, as the other tabs' undo button is named. */
export const DISCARD_CHANGES_LABEL = "Discard changes";

/** A field's placeholder for several items while it keeps each item's own value. */
export const KEEP_CURRENT = "Keep current";

/** A field's placeholder for several items once its X clears it on every item; Title's says what then shows. */
export const CLEARED = "Cleared";
export const EACH_FILE_NAME = "Each file's name";

const LABELS = Object.fromEntries(METADATA_FIELDS.map(({ field, label }) => [field, label])) as Record<MetadataField, string>;

/**
 * An Info tab section's metadata, turned into fields by its Edit: Title, Year beside Genre, Creator or artist, Album or
 * series, and Comment, with Discard changes (`undo`), which closes the editor, and Save (`save`), icon buttons as the
 * other tabs' footers have, Save's orange dot saying it would change something. For one item each
 * field starts at its value, and Title shows the file's name while it is empty. For several, every field starts at
 * Keep current; a field typed in turns orange with an undo after it, and X, there while a field keeps its values,
 * clears it on every item.
 */
export function MetadataFields({ section, view }: { section: EditedSection; view: MetadataEditorView }) {
  const { metadataEditor } = useApp();
  const field = (name: MetadataField) => <Field key={name} section={section} view={view} field={name} />;
  return (
    <div class="info-edit" id={`info-edit-${section}`}>
      {field("title")}
      <div class="info-edit-pair">
        {field("year")}
        {field("genre")}
      </div>
      {field("creator")}
      {field("album")}
      {field("comment")}
      <div class="info-edit-actions">
        <button
          id={`info-edit-discard-${section}`}
          class="icon-btn"
          type="button"
          title={DISCARD_CHANGES_LABEL}
          aria-label={DISCARD_CHANGES_LABEL}
          onClick={() => metadataEditor.cancel(section)}
        >
          <Icon name="undo" />
        </button>
        <HeldButton
          id={`info-edit-save-${section}`}
          class={view.unsaved ? "icon-btn has-pending" : "icon-btn"}
          label="Save"
          dot={view.unsaved}
          disabled={view.saveReason !== null}
          disabledReason={view.saveReason}
          heldReason={null}
          onClick={() => void metadataEditor.save(section)}
        >
          <Icon name="save" />
        </HeldButton>
      </div>
    </div>
  );
}

function Field({ section, view, field }: { section: EditedSection; view: MetadataEditorView; field: MetadataField }) {
  const { metadataEditor } = useApp();
  const id = `info-edit-${section}-${field}`;
  const label = LABELS[field];
  const several = view.items.kind === "several";
  const changed = several && view.changes[field];
  const cleared = view.draft.cleared.includes(field);
  const placeholder = !several
    ? field === "title" && view.items.kind === "item"
      ? view.items.fileName
      : undefined
    : cleared
      ? field === "title"
        ? EACH_FILE_NAME
        : CLEARED
      : KEEP_CURRENT;
  const classes = changed ? "ctl is-changed" : "ctl";
  const onInput = (text: string) => metadataEditor.type(section, field, text);
  let control;
  if (field === "comment") {
    control = (
      <textarea
        id={id}
        class={`${classes} ctl-multiline`}
        rows={3}
        placeholder={placeholder}
        value={view.draft.text.comment}
        onInput={(event) => onInput(event.currentTarget.value)}
      />
    );
  } else {
    control = (
      <ValidatedField problem={field === "year" ? view.yearProblem : null} flagged={field === "year" && isFlagged(view.yearProblem)}>
        {(validated) => (
          <input
            {...validated}
            id={id}
            class={classes}
            type="text"
            {...(field === "year" ? { inputMode: "numeric" as const } : {})}
            autocomplete="off"
            placeholder={placeholder}
            value={view.draft.text[field]}
            onInput={(event) => onInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              // Enter in a field of one line saves, while Save can.
              if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault();
                if (view.saveReason === null) {
                  void metadataEditor.save(section);
                }
              }
            }}
          />
        )}
      </ValidatedField>
    );
  }
  return (
    <div class={field === "year" ? "info-edit-field info-edit-year" : "info-edit-field"}>
      <label for={id}>{label}</label>
      {several ? (
        <div class="info-edit-row">
          {control}
          {changed ? (
            <button
              type="button"
              class="icon-btn icon-btn-small"
              title={KEEP_CURRENT}
              aria-label={`${KEEP_CURRENT}: ${label}`}
              onClick={() => metadataEditor.clear(section, field, false)}
            >
              <Icon name="undo" />
            </button>
          ) : (
            <button
              type="button"
              class="icon-btn icon-btn-small"
              title="Clear on every item"
              aria-label={`Clear on every item: ${label}`}
              onClick={() => metadataEditor.clear(section, field, true)}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      ) : (
        control
      )}
    </div>
  );
}

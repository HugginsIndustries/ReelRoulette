import type { EditedSection, MetadataEditorView } from "../info/metadataEditor";
import { METADATA_FIELDS, fileNameStem, type MetadataField } from "../library/itemMetadata";
import { isFlagged } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { HeldButton, ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";

/** The editor's Discard changes, which drops what was typed and closes it, as the other tabs' undo button is named. */
export const DISCARD_CHANGES_LABEL = "Discard changes";

/** The Release date field's placeholder for one item while it is empty, the way a day is written. */
export const RELEASE_DATE_PLACEHOLDER = "YYYY-MM-DD";

/** A field's placeholder for several items while it keeps each item's own value. */
export const KEEP_CURRENT = "Keep current";

/** A field's placeholder for several items once its X clears it on every item; Title's says what then shows. */
export const CLEARED = "Cleared";
export const EACH_FILE_NAME = "Each file's name";

const LABELS = Object.fromEntries(METADATA_FIELDS.map(({ field, label }) => [field, label])) as Record<MetadataField, string>;

/**
 * An Info tab section's metadata, turned into fields by its Edit: Title, then Release date, each as wide as the section,
 * with Discard changes (`undo`), which closes the editor, and Save (`save`), icon buttons as the other tabs' footers
 * have, Save's orange dot saying it would change something. For one item each field starts at its value, an item
 * without a title its Title at its file's name without the extension, and while empty, Title shows that name, which the
 * item then shows, and Release date how a day is written. For several, every field starts at Keep current; a field typed in turns orange
 * with an undo after it, and X, there while a field keeps its values, clears it on every item.
 */
export function MetadataFields({ section, view }: { section: EditedSection; view: MetadataEditorView }) {
  const { metadataEditor } = useApp();
  const field = (name: MetadataField) => <Field key={name} section={section} view={view} field={name} />;
  return (
    <div class="info-edit" id={`info-edit-${section}`}>
      {field("title")}
      {field("releaseDate")}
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
  const placeholder =
    view.items.kind === "item"
      ? field === "title"
        ? fileNameStem(view.items.fileName)
        : RELEASE_DATE_PLACEHOLDER
      : cleared
        ? field === "title"
          ? EACH_FILE_NAME
          : CLEARED
        : KEEP_CURRENT;
  const classes = changed ? "ctl is-changed" : "ctl";
  const onInput = (text: string) => metadataEditor.type(section, field, text);
  const control = (
    <ValidatedField
      problem={field === "releaseDate" ? view.releaseDateProblem : null}
      flagged={field === "releaseDate" && isFlagged(view.releaseDateProblem)}
    >
      {(validated) => (
        <input
          {...validated}
          id={id}
          class={classes}
          type="text"
          autocomplete="off"
          placeholder={placeholder}
          value={view.draft.text[field]}
          onInput={(event) => onInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Enter in a field saves, while Save can.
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
  return (
    <div class="info-edit-field">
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

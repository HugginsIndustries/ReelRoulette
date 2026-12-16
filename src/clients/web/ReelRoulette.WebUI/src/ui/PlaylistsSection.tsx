import { useRef } from "preact/hooks";
import type { Playlists } from "../playlists/playlists";
import { CHOOSE_PLAYLIST_PLACEHOLDER, NEW_PLAYLIST, NO_PLAYLISTS, NO_PLAYLISTS_TO_CHOOSE, PLAYLIST_WORDS } from "../playlists/playlistWords";
import { DEFAULT_PRESET_NAME } from "../presets/presetNames";
import { isFlagged } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { EditDialog, SubmitField } from "./Dialog";
import { EditSavedDialog, SavedSection } from "./SavedSection";

/** What the Playlists subtab's ids start with. */
const PREFIX = "queue";

/**
 * The Queue tab's Playlists subtab: Choose Playlist, with Load playlist and Update playlist, Create New Playlist From
 * Queue, and Manage Playlists, each row with Add to queue and Play after its name and its menu. Everything saves
 * at once, so there's no Apply.
 */
export function PlaylistsSection() {
  const { playlists, store } = useApp();
  // What Choose Playlist's box and Manage Playlists say while the list can't show playlists.
  const unlisted = playlists.listMessage.value;
  const load = playlists.load.value;
  const update = playlists.update.value;
  const add = playlists.add.value;
  const problem = playlists.newNameProblem.value;
  // Each row's buttons follow the queue's room.
  store.queueRoom.value;
  return (
    <SavedSection
      id="queue-tab"
      prefix={PREFIX}
      words={PLAYLIST_WORDS}
      entries={playlists.shown.value}
      madeFrom="Queue"
      placeholder={CHOOSE_PLAYLIST_PLACEHOLDER}
      noEntries={unlisted ?? NO_PLAYLISTS_TO_CHOOSE}
      chosen={playlists.chosen.value}
      newName={playlists.newName.value}
      block={null}
      load={load}
      update={{ disabled: update.disabled, heldReason: null, disabledReason: update.reason }}
      add={{ disabled: add.disabled, heldReason: null, disabledReason: add.reason }}
      nameProblem={problem}
      nameFlagged={isFlagged(problem)}
      emptyText={unlisted ?? NO_PLAYLISTS}
      onChoose={(value) => playlists.choose(value)}
      onLoad={() => void playlists.loadChosen()}
      onUpdate={() => void playlists.updateChosen()}
      onTypeName={(text) => playlists.typeNewName(text)}
      onAdd={() => void playlists.addNew()}
      onMove={(from, to) => void playlists.move(from, to)}
      menu={(id) => playlists.menu(id)}
      rowButtons={(entry) => <PlaylistButtons playlists={playlists} id={entry.id} />}
    />
  );
}

/** A playlist row's Add to queue and Play, each disabled with why while it can't act. */
function PlaylistButtons({ playlists, id }: { playlists: Playlists; id: string }) {
  const adding = playlists.addToQueueAction(id);
  const playing = playlists.playAction(id);
  return (
    <>
      <button type="button" class="icon-btn" aria-label="Add to queue" title={adding.reason ?? "Add to queue"} disabled={adding.disabled} onClick={() => void playlists.addToQueue(id)}>
        <span class="material-symbol-icon">add_to_queue</span>
      </button>
      <button type="button" class="icon-btn" aria-label="Play" title={playing.reason ?? "Play"} disabled={playing.disabled} onClick={() => void playlists.play(id)}>
        <span class="material-symbol-icon">play_arrow</span>
      </button>
    </>
  );
}

/**
 * Edit Playlist: renames a playlist, chooses its filter preset, Default or one the profile shows, and the profiles that
 * show it, each saved at once with Save, or deletes it after asking.
 */
export function EditPlaylistDialog() {
  const { playlists } = useApp();
  const edit = playlists.edit.value;
  if (!edit) {
    return null;
  }
  return (
    <EditSavedDialog
      prefix={PREFIX}
      words={PLAYLIST_WORDS}
      kind="playlist"
      name={edit.name}
      nameProblem={edit.problem}
      nameFlagged={edit.flagged}
      showIn={edit.showIn}
      onTypeName={(text) => playlists.typeEditName(text)}
      onShowIn={(choice) => playlists.chooseEditShowIn(choice)}
      onSave={() => void playlists.saveEdit()}
      onCancel={() => playlists.cancelEdit()}
      onDelete={() => void playlists.deleteEdited()}
    >
      <FilterPresetField id={`${PREFIX}-playlist-edit-preset`} value={edit.filterPresetId} onChoose={(id) => playlists.chooseEditFilterPreset(id)} />
    </EditSavedDialog>
  );
}

/**
 * Save Playlist, which the Queue subtab's Save playlist opens: Playlist chooses a new playlist, with its name, or one the
 * profile shows to save over, then its filter preset, Default or one the profile shows, and Save saves the queue.
 */
export function SavePlaylistDialog() {
  const { playlists } = useApp();
  const name = useRef<HTMLInputElement>(null);
  const saving = playlists.saving;
  const view = saving.view.value;
  if (!view) {
    return null;
  }
  const isNew = view.targetId === null;
  const save = () => void saving.save();
  return (
    <EditDialog title="Save Playlist" saveId={`${PREFIX}-playlist-save-btn`} saveDisabled={view.problem !== null} initialField={isNew ? name : undefined} onSave={save} onCancel={() => saving.cancel()}>
      <label for={`${PREFIX}-playlist-save-target`}>Playlist</label>
      <select id={`${PREFIX}-playlist-save-target`} class="ctl" value={view.targetId ?? ""} onChange={(event) => saving.chooseTarget(event.currentTarget.value || null)}>
        <option value="">{NEW_PLAYLIST}</option>
        {playlists.shown.value.map((playlist) => (
          <option key={playlist.id} value={playlist.id}>{playlist.name}</option>
        ))}
      </select>
      {isNew ? (
        <>
          <label for={`${PREFIX}-playlist-save-name`}>Playlist Name</label>
          <SubmitField
            id={`${PREFIX}-playlist-save-name`}
            value={view.name}
            problem={view.problem}
            flagged={view.flagged}
            controlRef={name}
            onInput={(text) => saving.typeName(text)}
            onEnter={() => {
              if (view.problem === null) save();
            }}
          />
        </>
      ) : null}
      <FilterPresetField id={`${PREFIX}-playlist-save-preset`} value={view.filterPresetId} onChoose={(id) => saving.chooseFilterPreset(id)} />
    </EditDialog>
  );
}

/** A playlist's Filter Preset: Default, or a filter preset the profile shows. */
function FilterPresetField({ id, value, onChoose }: { id: string; value: string | null; onChoose: (id: string | null) => void }) {
  const { store } = useApp();
  return (
    <>
      <label for={id}>Filter Preset</label>
      <select id={id} class="ctl" value={value ?? ""} onChange={(event) => onChoose(event.currentTarget.value || null)}>
        <option value="">{DEFAULT_PRESET_NAME}</option>
        {store.shownFilterPresets.value.map((preset) => (
          <option key={preset.id} value={preset.id}>{preset.name}</option>
        ))}
      </select>
    </>
  );
}

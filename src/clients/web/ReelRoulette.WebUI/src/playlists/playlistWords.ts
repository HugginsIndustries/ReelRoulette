import { removeDuplicatesQuestion } from "../queue/queueActions";
import type { SavedNameWords } from "../saved/savedNames";
import { countText } from "../text/countText";

/** What the Playlists subtab calls a playlist. */
export const PLAYLIST_WORDS = { noun: "playlist", Noun: "Playlist" } as const;

/** What the Queue tab's heading names with no playlist loaded. */
export const UNSAVED_PLAYLIST_NAME = "Unsaved";

/** Playlists reserve no name, not even Default, since none stands for no playlist. */
export const PLAYLIST_NAME_WORDS: SavedNameWords = {
  taken: "Use a name no other playlist has.",
  takenByHidden: "Use a name no other playlist has. A playlist this profile hides has it.",
  reserved: null
};

/** Why Load playlist and Update playlist can't act: Choose Playlist shows no playlist. */
export const CHOOSE_PLAYLIST_FIRST = "Choose a playlist first.";

/** Why Discard changes can't act: no playlist is loaded. */
export const NO_PLAYLIST_LOADED = "No playlist is loaded.";

/** Why Discard changes can't act: the queue is the loaded playlist. */
export const QUEUE_UNCHANGED = "The queue hasn't changed.";

/** Save Playlist's choice of a new playlist, before the playlists to save over. */
export const NEW_PLAYLIST = "New playlist";

/** Why a playlist can't be saved from the queue. */
export const QUEUE_EMPTY = "The queue is empty.";

/** Why a playlist can't be played, loaded, or added to the queue. */
export const NO_SHOWN_FILES = "This playlist has no files this profile shows.";

/** What Choose Playlist shows with no playlist chosen. */
export const CHOOSE_PLAYLIST_PLACEHOLDER = "Choose a playlist";

/** What Choose Playlist shows, disabled, with no playlists to choose. */
export const NO_PLAYLISTS_TO_CHOOSE = "None to choose";

/** What a list of the playlists says once it has loaded with none. */
export const NO_PLAYLISTS = "No playlists";

/** What a list of the playlists says while its first read has failed. */
export const PLAYLISTS_LOAD_FAILED = "Error loading playlists";

/** Why saving the queue over a playlist would change nothing. */
export function holdsQueueReason(name: string): string {
  return `Playlist "${name}" already has this queue.`;
}

/** Play's or Load's question, when replacing the queue would throw away `count` entries that haven't played. */
export function replaceQueueQuestion(count: number): string {
  return count === 1
    ? "Replace the queue? 1 file that hasn't played will be removed."
    : `Replace the queue? ${countText(count, "file")} that haven't played will be removed.`;
}

/** What a save over a playlist that replaces every entry says it drops: `count` of its files the profile doesn't show. */
function dropsHiddenText(count: number): string {
  return `drops ${count.toLocaleString()} of its files that this profile doesn't show`;
}

/** Update's question, when saving the queue over the playlist drops `count` of its files the profile doesn't show. */
export function dropsHiddenQuestion(name: string, count: number): string {
  return `Saving over "${name}" ${dropsHiddenText(count)}.`;
}

/**
 * Remove duplicates' question for the playlist `name`, when it would remove `count` copies, saying too that the save
 * drops the `hidden` files the profile doesn't show, as Update's question does, when there are any.
 */
export function removePlaylistDuplicatesQuestion(name: string, count: number, hidden: number): string {
  const question = removeDuplicatesQuestion(count, `"${name}"`);
  return hidden > 0 ? `${question} This also ${dropsHiddenText(hidden)}.` : question;
}

/** The popup when a playlist played or loaded has `count` files more than the queue's `limit` holds. */
export function leftOutText(count: number, limit: number): string {
  return `Left out the last ${countText(count, "file")}: the queue holds ${limit.toLocaleString()}.`;
}

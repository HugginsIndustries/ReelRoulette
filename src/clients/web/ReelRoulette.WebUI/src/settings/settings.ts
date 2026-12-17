import { signal, type ReadonlySignal } from "@preact/signals";
import { AMBIENT_KEY, AMBIENT_TUNING_KEY, DEFAULT_AMBIENT_TUNING, readAmbientTuning, type AmbientTuning } from "../playback/ambient";
import { DEFAULT_AUTO_PAUSE_MODE, isAutoPauseMode, type AutoPauseMode } from "../playback/autoPause";
import { BOOST_LIMIT_RANGE, MANUAL_TARGET_RANGE } from "../playback/loudnessNormalization";
import { HIDE_AFTER_RANGE } from "../playback/playerControls";
import { MAX_ADVANCE_AFTER_SECONDS, MIN_ADVANCE_AFTER_SECONDS, PICK_AHEAD_RANGE } from "../state/appStore";
import type { DeviceStore } from "../state/deviceStore";
import { followChanges, readAccepted, readBoolean, type ProfileValues } from "../state/profileValues";
import type { FieldProblem } from "../validation/fieldValidation";
import { DEFAULT_THEME_CHOICE, isThemeChoice, STARTUP_THEME_KEY, THEME_KEY, type ThemeChoice } from "./theme";

/**
 * The names the profile keeps the Auto-Pause mode, Show names on tiles, Show seconds, the seek step, and Show
 * layout measurements under.
 */
export const AUTO_PAUSE_KEY = "panel.autoPause";
export const TILE_NAMES_KEY = "appearance.tileNames";
export const SHOW_SECONDS_KEY = "appearance.showSeconds";
export const SEEK_STEP_KEY = "player.seekStep";
export const LAYOUT_MEASUREMENTS_KEY = "developer.layoutMeasurements";

/** The names the profile keeps the Touch section's Drag hold and Menu hold under. */
export const DRAG_HOLD_KEY = "touch.dragHold";
export const MENU_HOLD_KEY = "touch.menuHold";

/**
 * Drag hold, in ms: how long a finger or a pen rests on a tile before moving on drags it rather than scrolls.
 * Below 20 ms a swipe lifts the tile too often to scroll.
 */
export const DRAG_HOLD_RANGE = { min: 20, max: 1000 } as const;
export const DEFAULT_DRAG_HOLD_MS = 50;
/** Menu hold, in ms: how long a finger or a pen presses before a long press opens a menu. */
export const MENU_HOLD_RANGE = { min: 200, max: 2000 } as const;
export const DEFAULT_MENU_HOLD_MS = 400;

/** A reader of a whole number setting from `range.min` to `range.max`. */
function readWholeNumber(fallback: number, range: { min: number; max: number }): (kept: unknown) => number {
  return (kept) => (Number.isInteger(kept) && (kept as number) >= range.min && (kept as number) <= range.max ? (kept as number) : fallback);
}

/** The seek step's choices, in seconds: the desktop's. */
export const SEEK_STEPS = [1, 5, 10] as const;
export type SeekStep = (typeof SEEK_STEPS)[number];
export const DEFAULT_SEEK_STEP: SeekStep = 5;

export function isSeekStep(value: unknown): value is SeekStep {
  return SEEK_STEPS.includes(value as SeekStep);
}

/** A range's unit after its maximum, or nothing for a value without one, such as a ratio. */
function unitText(unit: string): string {
  return unit ? ` ${unit}` : "";
}

/**
 * A field's text when it is a whole number from `min` to `max`, or the problem that says what it takes, such as "Use
 * a whole number from 1 to 3600 seconds." An emptied field is flagged too, since a setting's field must always hold a
 * value for the app to work.
 */
export function wholeNumberProblem(text: string, min: number, max: number, unit: string): FieldProblem | null {
  const trimmed = text.trim();
  const value = Number(trimmed);
  return /^\d+$/.test(trimmed) && value >= min && value <= max ? null : { message: `Use a whole number from ${min} to ${max}${unitText(unit)}.` };
}

/**
 * A field's text when it is a number from `min` to `max`, a negative or decimal one included, such as "-23.5", or the
 * problem that says what it takes, such as "Use a number from -50 to -10 LUFS." An emptied field is flagged too.
 */
export function numberProblem(text: string, min: number, max: number, unit: string): FieldProblem | null {
  const trimmed = text.trim();
  const value = Number(trimmed);
  return /^-?\d+(\.\d+)?$/.test(trimmed) && value >= min && value <= max ? null : { message: `Use a number from ${min} to ${max}${unitText(unit)}.` };
}

/** Advance after's problem: it takes a whole number of seconds from 1 to 3600. */
export function advanceAfterProblem(text: string): FieldProblem | null {
  return wholeNumberProblem(text, MIN_ADVANCE_AFTER_SECONDS, MAX_ADVANCE_AFTER_SECONDS, "seconds");
}

/** Pick ahead's problem: it takes a whole number of files from 0 to 50, with no unit in its message. */
export function pickAheadProblem(text: string): FieldProblem | null {
  return wholeNumberProblem(text, PICK_AHEAD_RANGE.min, PICK_AHEAD_RANGE.max, "");
}

/** Hide after's problem: it takes a whole number of seconds from 1 to 30. */
export function hideAfterProblem(text: string): FieldProblem | null {
  return wholeNumberProblem(text, HIDE_AFTER_RANGE.min, HIDE_AFTER_RANGE.max, "seconds");
}

/** Manual's target's problem: it takes a number of LUFS from -50 to -10. */
export function manualTargetProblem(text: string): FieldProblem | null {
  return numberProblem(text, MANUAL_TARGET_RANGE.min, MANUAL_TARGET_RANGE.max, "LUFS");
}

/** Menu hold's problem: it takes a whole number of ms from 200 to 2000. */
export function menuHoldProblem(text: string): FieldProblem | null {
  return wholeNumberProblem(text, MENU_HOLD_RANGE.min, MENU_HOLD_RANGE.max, "ms");
}

/**
 * Drag hold's problem: it takes a whole number of ms from 20 to 1000, and no more than `menuHold`, so a finger can always
 * drag a tile by the time its menu opens. The same as Menu hold is fine: the menu opens, and moving on drags.
 */
export function dragHoldProblem(text: string, menuHold: number): FieldProblem | null {
  const range = wholeNumberProblem(text, DRAG_HOLD_RANGE.min, DRAG_HOLD_RANGE.max, "ms");
  if (range) return range;
  return Number(text.trim()) > menuHold ? { message: `Use no more than Menu hold, ${menuHold} ms.` } : null;
}

/** The boost limit's problem: it takes a whole number of dB from 0 to 24. */
export function boostLimitProblem(text: string): FieldProblem | null {
  return wholeNumberProblem(text, BOOST_LIMIT_RANGE.min, BOOST_LIMIT_RANGE.max, "dB");
}

/**
 * The Settings tab's settings that no other part of the page keeps: the Auto-Pause mode, the theme, ambient mode and
 * its settings, whether tiles show their file names, Show seconds, the seek step, Drag hold and Menu hold, and Show
 * layout measurements. Each
 * previews as it changes, and Apply saves it in the profile. The store keeps Advance after, the autoplay settings, and
 * Don't record plays, the library Show movie posters, the player's controls Hide player controls and its settings, the
 * audio stage Enhanced audio and the volume step, loudness normalization and compression their own settings, and the
 * notifications service the popup settings.
 */
export interface Settings {
  readonly autoPauseMode: ReadonlySignal<AutoPauseMode>;
  setAutoPauseMode(mode: AutoPauseMode): void;
  /**
   * The theme chosen, System by default, which the page follows. Until the profile's settings have been read, it is the
   * startup theme, the device's copy of the last saved one.
   */
  readonly theme: ReadonlySignal<ThemeChoice>;
  setTheme(choice: ThemeChoice): void;
  /** Ambient mode, on by default: a soft glow of the picture's colors fills the black space around it. */
  readonly ambient: ReadonlySignal<boolean>;
  setAmbient(on: boolean): void;
  /** Ambient mode's settings, which apply whether it is on or off. */
  readonly ambientTuning: ReadonlySignal<AmbientTuning>;
  /** Changes the settings given, keeping the others. */
  setAmbientTuning(changes: Partial<AmbientTuning>): void;
  /** Puts every one of ambient mode's settings back to its default. */
  resetAmbientTuning(): void;
  /** Tiles show their file names, off by default; a tile's tooltip names it either way. */
  readonly tileNames: ReadonlySignal<boolean>;
  setTileNames(on: boolean): void;
  /** Show seconds, off by default: where times are shown, they read HH:MM:SS in place of HH:MM. */
  readonly showSeconds: ReadonlySignal<boolean>;
  setShowSeconds(on: boolean): void;
  /**
   * Counts the requests to show the popup settings, which the bell's list's Notification settings makes: each one new,
   * so asking again shows them again. The Settings tab opens Popup settings and moves to Show popups for each.
   */
  readonly popupSettingsRequest: ReadonlySignal<number>;
  revealPopupSettings(): void;
  /**
   * Counts the requests to show the Playback settings, which the Queue is full dialog's Settings makes: each one new, so
   * asking again shows them again. The Settings tab moves to Playback for each.
   */
  readonly playbackSettingsRequest: ReadonlySignal<number>;
  revealPlaybackSettings(): void;
  /** How far J and L seek, in seconds: 1, 5, or 10, and 5 by default. */
  readonly seekStep: ReadonlySignal<SeekStep>;
  setSeekStep(step: SeekStep): void;
  /**
   * Counts the requests to show the keyboard shortcuts, which H makes once the Settings tab shows: each one new, so
   * asking again shows them again. The Settings tab expands Keyboard shortcuts and moves to it for each.
   */
  readonly shortcutsRequest: ReadonlySignal<number>;
  revealShortcuts(): void;
  /**
   * Drag hold, 50 ms by default: how long a finger or a pen rests on a tile before moving on drags it rather than
   * scrolls the grid. While it's more than Menu hold, its field is flagged, and the long press arms the drag first.
   */
  readonly dragHold: ReadonlySignal<number>;
  setDragHold(ms: number): void;
  /** Menu hold, 400 ms by default: how long a finger or a pen presses before a long press opens a menu, anywhere. */
  readonly menuHold: ReadonlySignal<number>;
  setMenuHold(ms: number): void;
  /** Show layout measurements, off by default: the layout's sizes and details show over the page, live. */
  readonly layoutMeasurements: ReadonlySignal<boolean>;
  setLayoutMeasurements(on: boolean): void;
}

export interface SettingsOptions {
  /** Keeps the startup theme. */
  device: DeviceStore;
  /** Keeps the settings. */
  values: Pick<ProfileValues, "setting">;
}

export function createSettings(options: SettingsOptions): Settings {
  const { device, values } = options;
  const { value: autoPauseMode, set: setAutoPauseMode } = values.setting(AUTO_PAUSE_KEY, readAccepted(DEFAULT_AUTO_PAUSE_MODE, isAutoPauseMode));
  const startupTheme = device.read(STARTUP_THEME_KEY, DEFAULT_THEME_CHOICE, isThemeChoice);
  const { value: theme, saved: savedTheme, set: setTheme } = values.setting(THEME_KEY, readAccepted(DEFAULT_THEME_CHOICE, isThemeChoice), startupTheme);
  const { value: ambient, set: setAmbient } = values.setting(AMBIENT_KEY, readBoolean(true));
  const { value: ambientTuning, set: keepAmbientTuning } = values.setting(AMBIENT_TUNING_KEY, readAmbientTuning);
  const { value: tileNames, set: setTileNames } = values.setting(TILE_NAMES_KEY, readBoolean(false));
  const { value: showSeconds, set: setShowSeconds } = values.setting(SHOW_SECONDS_KEY, readBoolean(false));
  const popupSettingsRequest = signal(0);
  const playbackSettingsRequest = signal(0);
  const { value: seekStep, set: setSeekStep } = values.setting(SEEK_STEP_KEY, readAccepted(DEFAULT_SEEK_STEP, isSeekStep));
  const shortcutsRequest = signal(0);
  const { value: dragHold, set: setDragHold } = values.setting(DRAG_HOLD_KEY, readWholeNumber(DEFAULT_DRAG_HOLD_MS, DRAG_HOLD_RANGE));
  const { value: menuHold, set: setMenuHold } = values.setting(MENU_HOLD_KEY, readWholeNumber(DEFAULT_MENU_HOLD_MS, MENU_HOLD_RANGE));
  const { value: layoutMeasurements, set: setLayoutMeasurements } = values.setting(LAYOUT_MEASUREMENTS_KEY, readBoolean(false));
  // Not a preview, so a reload first paints the theme it then loads.
  followChanges(savedTheme, (choice) => device.write(STARTUP_THEME_KEY, choice));
  return {
    autoPauseMode,
    setAutoPauseMode,
    theme,
    setTheme,
    ambient,
    setAmbient,
    ambientTuning,
    setAmbientTuning(changes) {
      keepAmbientTuning({ ...ambientTuning.peek(), ...changes });
    },
    resetAmbientTuning() {
      keepAmbientTuning({ ...DEFAULT_AMBIENT_TUNING });
    },
    tileNames,
    setTileNames,
    showSeconds,
    setShowSeconds,
    popupSettingsRequest,
    revealPopupSettings() {
      popupSettingsRequest.value += 1;
    },
    playbackSettingsRequest,
    revealPlaybackSettings() {
      playbackSettingsRequest.value += 1;
    },
    seekStep,
    setSeekStep,
    shortcutsRequest,
    revealShortcuts() {
      shortcutsRequest.value += 1;
    },
    dragHold,
    setDragHold,
    menuHold,
    setMenuHold,
    layoutMeasurements,
    setLayoutMeasurements
  };
}

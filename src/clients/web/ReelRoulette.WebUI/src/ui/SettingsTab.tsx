import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { APP_VERSION } from "../config/appVersion";
import { SHORTCUT_LINES } from "../keyboard/shortcuts";
import { POPUP_POSITIONS, type NotificationKind, type PopupPosition } from "../notifications/notifications";
import { AMBIENT_RANGES, AMBIENT_SETTINGS, formatAmbientSetting, type AmbientSetting } from "../playback/ambient";
import { VOLUME_STEPS, type VolumeStep } from "../playback/audioStage";
import type { AutoPauseMode } from "../playback/autoPause";
import { automaticLine, TARGET_LUFS, type NormalizationTarget } from "../playback/loudnessNormalization";
import { CUSTOM_RANGES, type CompressionStrength, type CompressorValues } from "../playback/compression";
import type { HideControlsMode } from "../playback/playerControls";
import { queueHoldsText } from "../queue/queueFull";
import {
  advanceAfterProblem,
  pickAheadProblem,
  boostLimitProblem,
  dragHoldProblem,
  hideAfterProblem,
  manualTargetProblem,
  menuHoldProblem,
  numberProblem,
  SEEK_STEPS,
  wholeNumberProblem,
  type SeekStep
} from "../settings/settings";
import type { ThemeChoice } from "../settings/theme";
import type { AutoplayMode, PlayBehavior } from "../state/appStore";
import { profileHeldText } from "../state/lastingStates";
import type { EventStreamState } from "../state/serverConnection";
import type { FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { CopiedValue } from "./CopyMenu";
import { SettingTextField, type SettingTextFieldProps } from "./FieldValidation";
import { ProfileContents } from "./ProfileContents";
import { useSectionRequest } from "./sectionRequest";
import { Checkbox, Choices, OptionList, Section, type Choice } from "./SettingControls";
import { revealInValues, ValuesTabPanel } from "./ValuesTab";

const AUTOPLAY_MODE_CHOICES: readonly Choice<AutoplayMode>[] = [
  { value: "normal", title: "Normal", description: "Photos advance after the timer; videos play to the end." },
  { value: "timer", title: "Timer", description: "Every item advances after the timer. Pausing a video holds it." }
];

const VOLUME_STEP_CHOICES: readonly Choice<`${VolumeStep}`>[] = VOLUME_STEPS.map((step) => ({ value: `${step}`, title: `${step}%` }));

const SEEK_STEP_CHOICES: readonly Choice<`${SeekStep}`>[] = SEEK_STEPS.map((step) => ({ value: `${step}`, title: step === 1 ? "1 second" : `${step} seconds` }));

export const PLAY_BEHAVIOR_CHOICES: readonly Choice<PlayBehavior>[] = [
  { value: "insert", title: "Insert", description: "Puts the item right after the current one, ahead of what's queued." },
  { value: "jump", title: "Jump", description: "Adds the item at the end of the queue, after everything queued." }
];

/** Target loudness's choices, Automatic's line naming the library's baseline once it has loaded. */
function targetChoices(baseline: number | null): Choice<NormalizationTarget>[] {
  return [
    { value: "automatic", title: "Automatic", description: automaticLine(baseline) },
    { value: "quieter", title: "Quieter", description: `${TARGET_LUFS.quieter} LUFS` },
    { value: "standard", title: "Standard", description: `${TARGET_LUFS.standard} LUFS` },
    { value: "louder", title: "Louder", description: `${TARGET_LUFS.louder} LUFS` },
    { value: "manual", title: "Manual" }
  ];
}

/** Compression's Strength: the presets, Medium by default, and Custom. */
const STRENGTH_CHOICES: readonly Choice<CompressionStrength>[] = [
  { value: "light", title: "Light", description: "Evens out the loudest moments a little." },
  { value: "medium", title: "Medium", description: "Brings loud and quiet moments closer." },
  { value: "strong", title: "Strong", description: "Keeps loud and quiet moments close, for quiet listening." },
  { value: "custom", title: "Custom", description: "Set each value yourself." }
];

/**
 * One of Custom's values: its field's label, unit, and hint, how many of its unit make the value's, whether it takes only
 * whole numbers, and its keyboard.
 */
interface CustomField {
  key: keyof CompressorValues;
  label: string;
  unit: string;
  hint: string;
  scale: number;
  whole: boolean;
  inputMode?: "numeric" | "decimal";
}

const CUSTOM_FIELDS: readonly CustomField[] = [
  { key: "thresholdDb", label: "Threshold", unit: "dB", hint: "Lower turns down more of the sound; higher, only the loudest moments.", scale: 1, whole: false },
  { key: "ratio", label: "Ratio", unit: "to 1", hint: "Higher turns loud moments down harder.", scale: 1, whole: false, inputMode: "decimal" },
  { key: "kneeDb", label: "Knee", unit: "dB", hint: "Higher starts turning down more gradually, for a softer effect.", scale: 1, whole: false, inputMode: "decimal" },
  {
    key: "attackSeconds",
    label: "Attack",
    unit: "ms",
    hint: "Lower catches sudden loud sounds faster; higher lets their first moment through.",
    scale: 1000,
    whole: true,
    inputMode: "numeric"
  },
  { key: "releaseSeconds", label: "Release", unit: "ms", hint: "Lower brings the sound back up faster; higher sounds smoother.", scale: 1000, whole: true, inputMode: "numeric" },
  {
    key: "makeupDb",
    label: "Makeup gain",
    unit: "dB",
    hint: "Higher raises the whole sound after compression. At 0 dB, only loud moments are turned down.",
    scale: 1,
    whole: false,
    inputMode: "decimal"
  }
];

/** A Custom value in its field's unit, without a multiplication's rounding error, such as 7.000000000000001 ms. */
function customText(values: CompressorValues, field: CustomField): string {
  return String(Number((values[field.key] * field.scale).toFixed(6)));
}

/** Custom's problem for a field: outside its range, or a fraction of a ms. A ratio's range has no unit. */
function customProblem(text: string, field: CustomField): FieldProblem | null {
  const range = CUSTOM_RANGES[field.key];
  const unit = field.key === "ratio" ? "" : field.unit;
  const problem = field.whole ? wholeNumberProblem : numberProblem;
  return problem(text, range.min * field.scale, range.max * field.scale, unit);
}

const THEME_OPTIONS: readonly Choice<ThemeChoice>[] = [
  { value: "system", title: "System" },
  { value: "dark", title: "Dark" },
  { value: "light", title: "Light" }
];

const AMBIENT_LABELS: Readonly<Record<AmbientSetting, string>> = {
  rate: "Update rate",
  fade: "Fade time",
  blur: "Blur",
  dark: "Strength in the dark theme",
  light: "Strength in the light theme",
  saturation: "Saturation"
};

const POPUP_KIND_CHOICES: readonly Choice<NotificationKind>[] = [
  { value: "actions", title: "Your actions", description: "Such as Added to favorites, Filters applied, and Path copied." },
  { value: "devices", title: "Other devices", description: "Favorites, blacklist, rating, and preset changes made on another device." },
  { value: "refresh", title: "Library refresh", description: "When a refresh finishes or fails." },
  { value: "skips", title: "Skipped files", description: "When playback skips a missing file or one this browser can't play." },
  { value: "connection", title: "Connection", description: "When the connection to the server comes back, or the library can't load more." }
];

const POPUP_POSITION_LABELS: Readonly<Record<PopupPosition, string>> = {
  "bottom-center": "Bottom center",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  "top-center": "Top center",
  "top-left": "Top left",
  "top-right": "Top right"
};

const POPUP_TIME_CHOICES: readonly Choice<string>[] = [
  { value: "3", title: "3 seconds" },
  { value: "5", title: "5 seconds" },
  { value: "10", title: "10 seconds" }
];

const HIDE_CONTROLS_CHOICES: readonly Choice<HideControlsMode>[] = [
  { value: "timeout", title: "Timeout", description: "They hide after a time with no activity." },
  { value: "click", title: "On click/tap", description: "A click or tap on the player shows or hides them." },
  { value: "never", title: "Never" }
];

const AUTO_PAUSE_CHOICES: readonly Choice<AutoPauseMode>[] = [
  { value: "responsive", title: "Responsive", description: "Pauses only while the panel or the admin view covers the player." },
  { value: "always", title: "Always", description: "Pauses whenever the panel opens." },
  { value: "never", title: "Never" }
];

/**
 * The panel's Settings tab. Its own section has the settings kept in the profile, in sections, the keyboard shortcuts,
 * Diagnostics, and the Developer section, for testing. Each setting previews as it changes, until Apply saves it. The
 * shortcuts and Diagnostics show without the profile too, once its settings aren't simply on their way, so nothing moves
 * as they arrive.
 */
export function SettingsTab() {
  const { store, valuesTabs, settings } = useApp();
  const ready = store.profileReady.value;
  const arriving = !ready && !store.pairingRequired.value && !store.reconnecting.value && profileHeldText(store) === null;
  return (
    <ValuesTabPanel tab={valuesTabs.settings} prefix="settings">
        <ProfileContents>
          <Section id="settings-playback" title="Playback" request={settings.playbackSettingsRequest.value}>
            <PlaybackSettings />
          </Section>
          <Section id="settings-audio" title="Audio">
            <AudioSettings />
          </Section>
          <Section id="settings-player-controls" title="Player controls">
            <PlayerControlsSettings />
          </Section>
          <Section id="settings-appearance" title="Appearance">
            <AppearanceSettings />
          </Section>
          <Section id="settings-notifications" title="Notifications">
            <NotificationSettings />
          </Section>
          <Section id="settings-panel" title="Panel">
            <PanelSettings />
          </Section>
          <Section id="settings-touch" title="Touch">
            <TouchSettings />
          </Section>
        </ProfileContents>
        {arriving ? null : (
          <>
            <KeyboardShortcuts />
            <Section id="settings-diagnostics" title="Diagnostics">
              <Diagnostics />
            </Section>
          </>
        )}
        {ready ? (
          <>
            <Section id="settings-developer" title="Developer">
              <DeveloperSettings />
            </Section>
            <p class="setting-hint">Changes show on this page right away. Apply saves them in this profile.</p>
          </>
        ) : null}
    </ValuesTabPanel>
  );
}

type SettingFieldProps = Omit<SettingTextFieldProps, "class" | "shown" | "revision" | "fields" | "onReveal"> & {
  /** Whether what the field is under shows it, such as the choice it belongs to. */
  within?: boolean;
  /** Counts the resets around the field, which put its value back. */
  resets?: number;
};

/** A number field of the Settings tab. */
function SettingField({ within = true, resets = 0, ...field }: SettingFieldProps) {
  const { panel, values, valuesTabs } = useApp();
  const tab = valuesTabs.settings;
  return (
    <SettingTextField
      {...field}
      class="number-field"
      shown={panel.shows("settings") && tab.section.value === "values" && within}
      revision={resets + values.revision.value}
      fields={tab.fields}
      onReveal={() => revealInValues("settings", field.id)}
    />
  );
}

/** Drop oldest files automatically's hint, which names the queue's `limit`. */
export function dropOldestHint(limit: number): string {
  return `${queueHoldsText(limit)} On, the oldest played files make room for new ones once it's full; off, nothing more joins a full queue.`;
}

/**
 * Autoplay mode, Advance after, and Repeat one stops autoplay, which the store keeps and the player follows at once, Pick
 * ahead, which picking ahead follows at once, the seek step, which J and L seek by, Play behavior, which the store keeps
 * for the player's Random button and R and for files played from the library, and Drop oldest files automatically, which
 * the store follows as files join a full queue.
 */
function PlaybackSettings() {
  const { store, settings } = useApp();
  return (
    <>
      <Choices
        id="settings-autoplay-mode"
        label="Autoplay mode"
        choices={AUTOPLAY_MODE_CHOICES}
        value={store.autoplayMode.value}
        onChange={store.setAutoplayMode}
        hint="The player's autoplay button turns it on and off."
      />
      <AdvanceAfter />
      <Checkbox
        id="settings-repeat-one-stops-autoplay"
        label="Repeat one stops autoplay"
        hint="With Autoplay and Repeat one on, the item repeats and nothing advances. Turned off, autoplay goes on, and a video shorter than Advance after repeats until it advances."
        checked={store.repeatOneStopsAutoplay.value}
        onChange={store.setRepeatOneStopsAutoplay}
      />
      <PickAhead />
      <Choices
        id="settings-seek-step"
        label="Seek step"
        choices={SEEK_STEP_CHOICES}
        value={`${settings.seekStep.value}`}
        onChange={(step) => settings.setSeekStep(Number(step) as SeekStep)}
      />
      <Choices
        id="settings-play-behavior"
        label="Play behavior"
        choices={PLAY_BEHAVIOR_CHOICES}
        value={store.playBehavior.value}
        onChange={store.setPlayBehavior}
        hint="For the player's Random button, R, and files played from the library."
      />
      <Checkbox
        id="settings-drop-oldest"
        label="Drop oldest files automatically"
        hint={dropOldestHint(store.queueLimit.value)}
        checked={store.dropOldest.value}
        onChange={store.setDropOldest}
      />
    </>
  );
}

/**
 * The volume step and Enhanced audio, which the audio stage follows at once, and Loudness normalization and
 * Compression, which its gain stage applies.
 */
function AudioSettings() {
  const { audio } = useApp();
  return (
    <>
      <Choices
        id="settings-volume-step"
        label="Volume step"
        choices={VOLUME_STEP_CHOICES}
        value={`${audio.volumeStep.value}`}
        onChange={(step) => audio.setVolumeStep(Number(step) as VolumeStep)}
        hint="Also for the scroll wheel and a two-finger drag over the player."
      />
      <Checkbox
        id="settings-enhanced-audio"
        label="Enhanced audio"
        hint="Processes audio in the app, for loudness normalization and compression."
        checked={audio.enhanced.value}
        onChange={audio.setEnhanced}
      />
      <LoudnessNormalization />
      <CompressionSetting />
    </>
  );
}

/**
 * Compression, off by default, which evens out loudness within a video, and its Compression settings, which start
 * closed: Strength, Medium by default, whose Custom shows its values only while it is chosen. They can be set whether
 * compression is on or off. Everything here is disabled while Enhanced audio is off, since the sound then plays
 * directly. Custom's values start at Medium's and stay while another strength is chosen, and Reset to Medium puts
 * Medium's back and shows them in the fields.
 */
function CompressionSetting() {
  const { audio, compression } = useApp();
  const [resets, setResets] = useState(0);
  const off = !audio.enhanced.value;
  const settings = compression.settings.value;
  const custom = settings.strength === "custom";
  return (
    <div class="setting">
      <div class="choice-row">
        <label>
          <input
            type="checkbox"
            id="settings-compression"
            checked={compression.enabled.value}
            disabled={off}
            onChange={(event) => compression.setEnabled(event.currentTarget.checked)}
          />
          Compression
        </label>
      </div>
      <p class="setting-hint">
        {off ? "Needs Enhanced audio." : "Evens out loudness within a video."}
      </p>
      <details class="setting-more" id="settings-compression-more">
        <summary>
          <span class="material-symbol-icon setting-more-chevron" aria-hidden="true">chevron_right</span>
          Compression settings
        </summary>
        <fieldset class="setting-fields" disabled={off}>
          <OptionList
            id="settings-compression-strength"
            label="Strength"
            type="radio"
            choices={STRENGTH_CHOICES}
            isChecked={(strength) => strength === settings.strength}
            disabled={off}
            onChange={(strength) => compression.setStrength(strength)}
            after={{
              custom: (
                <div class="setting-sub" id="settings-compression-custom" hidden={!custom}>
                  {CUSTOM_FIELDS.map((field) => (
                    <Fragment key={field.key}>
                      <label class="setting-label" for={`settings-compression-${field.key}`}>
                        {field.label}
                      </label>
                      <div class="filter-row">
                        {/* Threshold uses the full keyboard, since the numeric keypads on iOS have no minus key. */}
                        <SettingField
                          id={`settings-compression-${field.key}`}
                          named={field.label}
                          inputMode={field.inputMode}
                          within={custom}
                          resets={resets}
                          inUse={() => customText(compression.settings.peek().custom, field)}
                          problemOf={(text) => customProblem(text, field)}
                          take={(text) => compression.updateCustom({ [field.key]: Number(text.trim()) / field.scale })}
                        />
                        <span>{field.unit}</span>
                      </div>
                      <p class="setting-hint">{field.hint}</p>
                    </Fragment>
                  ))}
                  <button
                    class="btn"
                    type="button"
                    id="settings-compression-reset"
                    disabled={off}
                    onClick={() => {
                      compression.resetCustom();
                      setResets((count) => count + 1);
                    }}
                  >
                    Reset to Medium
                  </button>
                </div>
              )
            }}
          />
        </fieldset>
      </details>
    </div>
  );
}

/**
 * Loudness normalization, on by default, and its Loudness normalization settings, which start closed: Target loudness,
 * the boost limit, and Allow limiting, which can be set whether normalization is on or off. Everything here is disabled
 * while Enhanced audio is off, since the sound then plays directly. Manual's target shows only while Manual is chosen.
 * Reset to defaults puts the settings back, leaving normalization on or off, and the fields show them.
 */
function LoudnessNormalization() {
  const { audio, normalization } = useApp();
  const [resets, setResets] = useState(0);
  const off = !audio.enhanced.value;
  const settings = normalization.settings.value;
  const manual = settings.target === "manual";
  return (
    <div class="setting">
      <div class="choice-row">
        <label>
          <input
            type="checkbox"
            id="settings-loudness"
            checked={normalization.enabled.value}
            disabled={off}
            onChange={(event) => normalization.setEnabled(event.currentTarget.checked)}
          />
          Loudness normalization
        </label>
      </div>
      <p class="setting-hint">
        {off ? "Needs Enhanced audio." : "Evens out loudness between videos."}
      </p>
      <details class="setting-more" id="settings-loudness-more">
        <summary>
          <span class="material-symbol-icon setting-more-chevron" aria-hidden="true">chevron_right</span>
          Loudness normalization settings
        </summary>
        <fieldset class="setting-fields" disabled={off}>
          <OptionList
            id="settings-loudness-target"
            label="Target loudness"
            type="radio"
            choices={targetChoices(normalization.baseline.value)}
            isChecked={(target) => target === settings.target}
            disabled={off}
            onChange={(target) => normalization.updateSettings({ target })}
            after={{
              manual: (
                <div class="setting-sub" id="settings-loudness-manual" hidden={!manual}>
                  <label class="setting-label" for="settings-loudness-manual-target">Target</label>
                  <div class="filter-row">
                    {/* The full keyboard, since the numeric keypads on iOS have no minus key. */}
                    <SettingField
                      id="settings-loudness-manual-target"
                      named="the target"
                      within={manual}
                      resets={resets}
                      inUse={() => String(normalization.settings.peek().manualTarget)}
                      problemOf={manualTargetProblem}
                      take={(text) => normalization.updateSettings({ manualTarget: Number(text.trim()) })}
                    />
                    <span>LUFS</span>
                  </div>
                </div>
              )
            }}
          />
          <label class="setting-label" for="settings-loudness-boost">Boost quiet videos by up to</label>
          <div class="filter-row">
            <SettingField
              id="settings-loudness-boost"
              named="the boost limit"
              inputMode="numeric"
              resets={resets}
              inUse={() => String(normalization.settings.peek().boostLimit)}
              problemOf={boostLimitProblem}
              take={(text) => normalization.updateSettings({ boostLimit: Number(text.trim()) })}
            />
            <span>dB</span>
          </div>
          <div class="choice-stack">
            <label>
              <input
                type="checkbox"
                id="settings-loudness-limiting"
                checked={settings.allowLimiting}
                disabled={off}
                aria-labelledby="settings-loudness-limiting-label"
                onChange={(event) => normalization.updateSettings({ allowLimiting: event.currentTarget.checked })}
              />
              <span>
                <span id="settings-loudness-limiting-label">Allow limiting</span>
                <small>Lets quiet videos with loud moments get louder by limiting those moments.</small>
              </span>
            </label>
          </div>
          <button
            class="btn"
            type="button"
            id="settings-loudness-reset"
            disabled={off}
            onClick={() => {
              normalization.resetSettings();
              setResets((count) => count + 1);
            }}
          >
            Reset to defaults
          </button>
        </fieldset>
      </details>
    </div>
  );
}

/**
 * The timer both autoplay modes use, how long a photo shows, and how long a photo shows before its play counts. A value
 * that is not a whole number from 1 to 3600 is flagged and not taken, and the one in use stays; a valid one is taken as a
 * setting's field takes it.
 */
function AdvanceAfter() {
  const { store } = useApp();
  return (
    <div class="setting">
      <label class="setting-label" for="settings-advance-after">Advance after</label>
      <div class="filter-row">
        <SettingField
          id="settings-advance-after"
          named="Advance after"
          inputMode="numeric"
          inUse={() => String(store.advanceAfterSeconds.peek())}
          problemOf={advanceAfterProblem}
          take={(text) => store.setAdvanceAfter(Number(text.trim()))}
        />
        <span>seconds</span>
      </div>
      <p class="setting-hint">A photo's play counts once it has shown this long, with autoplay on or off.</p>
    </div>
  );
}

/**
 * How many files random picks fill the queue to after the playing one while Autoplay is on, as Pick ahead counts from
 * the playing file says. A value that is not a whole number from 0 to 50 is flagged and not taken, and the one in use
 * stays; a valid one is taken as a setting's field takes it.
 */
function PickAhead() {
  const { store } = useApp();
  return (
    <div class="setting">
      <label class="setting-label" for="settings-pick-ahead">Pick ahead</label>
      <div class="filter-row">
        <SettingField
          id="settings-pick-ahead"
          named="Pick ahead"
          inputMode="numeric"
          inUse={() => String(store.pickAhead.peek())}
          problemOf={pickAheadProblem}
          take={(text) => store.setPickAhead(Number(text.trim()))}
        />
        <span>files</span>
      </div>
      <p class="setting-hint">With autoplay on, random picks fill the queue to this many files after the playing one, so you can remove them before they play. 0 turns it off.</p>
    </div>
  );
}

/**
 * Hide player controls, which the player's controls follow at once. Under Timeout, Hide after, a whole number of seconds
 * from 1 to 30 taken as a setting's field takes it, and Keep visible while paused show; they keep their values while
 * another mode is chosen.
 */
function PlayerControlsSettings() {
  const { playerControls: controls } = useApp();
  const timeout = controls.mode.value === "timeout";
  return (
    <div class="setting">
      <OptionList
        id="settings-hide-controls"
        label="Hide player controls"
        type="radio"
        choices={HIDE_CONTROLS_CHOICES}
        isChecked={(mode) => mode === controls.mode.value}
        onChange={(mode) => controls.setMode(mode)}
        after={{
          timeout: (
            <div class="setting-sub" id="settings-hide-timeout" hidden={!timeout}>
              <label class="setting-label" for="settings-hide-after">Hide after</label>
              <div class="filter-row">
                <SettingField
                  id="settings-hide-after"
                  named="Hide after"
                  inputMode="numeric"
                  within={timeout}
                  inUse={() => String(controls.hideAfterSeconds.peek())}
                  problemOf={hideAfterProblem}
                  take={(text) => controls.setHideAfter(Number(text.trim()))}
                />
                <span>seconds</span>
              </div>
              <div class="choice-row">
                <label>
                  <input
                    type="checkbox"
                    id="settings-keep-while-paused"
                    checked={controls.keepWhilePaused.value}
                    onChange={(event) => controls.setKeepWhilePaused(event.currentTarget.checked)}
                  />
                  Keep visible while paused
                </label>
              </div>
            </div>
          )
        }}
      />
    </div>
  );
}

function AppearanceSettings() {
  const { settings, library } = useApp();
  return (
    <>
      <Choices id="settings-theme" label="Theme" choices={THEME_OPTIONS} value={settings.theme.value} onChange={settings.setTheme} />
      <AmbientMode />
      <Checkbox
        id="settings-tile-names"
        label="Show names on tiles"
        hint="Hovering a tile shows its name either way."
        checked={settings.tileNames.value}
        onChange={settings.setTileNames}
      />
      <Checkbox
        id="settings-movie-posters"
        label="Show movie posters"
        hint="Movie tiles show their TMDB poster in place of a frame of the video."
        checked={library.moviePosters.value}
        onChange={library.setMoviePosters}
      />
      <Checkbox
        id="settings-show-seconds"
        label="Show seconds"
        hint="Adds seconds where times are shown."
        checked={settings.showSeconds.value}
        onChange={settings.setShowSeconds}
      />
    </>
  );
}

/**
 * Ambient mode, and its Ambient mode settings, which start closed. Each setting's slider shows its value and applies as
 * it moves, and can be set whether ambient mode is on or off; Reset to defaults puts them all back. A slider is named by
 * its label alone.
 */
function AmbientMode() {
  const { settings } = useApp();
  const tuning = settings.ambientTuning.value;
  return (
    <div class="setting">
      <div class="choice-row">
        <label>
          <input type="checkbox" id="settings-ambient" checked={settings.ambient.value} onChange={(event) => settings.setAmbient(event.currentTarget.checked)} />
          Ambient mode
        </label>
      </div>
      <p class="setting-hint">
        A soft glow of the picture's colors fills the black space around it.
      </p>
      <details class="setting-more" id="settings-ambient-more">
        <summary>
          <span class="material-symbol-icon setting-more-chevron" aria-hidden="true">chevron_right</span>
          Ambient mode settings
        </summary>
        <div class="setting-sliders">
          {AMBIENT_SETTINGS.map((setting) => {
            const id = `settings-ambient-${setting}`;
            const { min, max, step } = AMBIENT_RANGES[setting];
            const shown = formatAmbientSetting(setting, tuning[setting]);
            return (
              <Fragment key={setting}>
                <label for={id}>
                  <span id={`${id}-label`}>{AMBIENT_LABELS[setting]}</span>
                  <output for={id}>{shown}</output>
                </label>
                <input
                  type="range"
                  id={id}
                  min={min}
                  max={max}
                  step={step}
                  value={tuning[setting]}
                  aria-labelledby={`${id}-label`}
                  onInput={(event) => settings.setAmbientTuning({ [setting]: Number(event.currentTarget.value) })}
                />
              </Fragment>
            );
          })}
          <button class="btn" type="button" id="settings-ambient-reset" onClick={settings.resetAmbientTuning}>
            Reset to defaults
          </button>
        </div>
      </details>
    </div>
  );
}

/**
 * Show popups and its Popup settings: which kinds pop up, where, whether in fullscreen, and for how long, which the
 * notifications service follows at once. Popup settings starts closed, and its controls are disabled while
 * Show popups is off, each one too, besides their fieldset. Changing where or how long shows a sample popup. The bell's
 * list's Notification settings opens Popup settings and scrolls to their section.
 */
function NotificationSettings() {
  const { notifications, settings } = useApp();
  const current = notifications.settings.value;
  const more = useRef<HTMLDetailsElement>(null);
  useSectionRequest(settings.popupSettingsRequest.value, more, () => (more.current!.open = true));

  const off = !current.popups;
  return (
    <div class="setting">
      <div class="choice-row">
        <label>
          <input type="checkbox" id="settings-popups" checked={current.popups} onChange={(event) => notifications.updateSettings({ popups: event.currentTarget.checked })} />
          Show popups
        </label>
      </div>
      <p class="setting-hint">
        Short messages over the player. The bell on the player lists them either way.
      </p>
      <details class="setting-more" id="settings-popups-more" ref={more}>
        <summary>
          <span class="material-symbol-icon setting-more-chevron" aria-hidden="true">chevron_right</span>
          Popup settings
        </summary>
        <fieldset class="setting-fields" disabled={off}>
          <OptionList
            id="settings-popup-kinds"
            label="Show popups for"
            type="checkbox"
            choices={POPUP_KIND_CHOICES}
            isChecked={(kind) => current.kinds[kind]}
            disabled={off}
            onChange={(kind, on) => notifications.updateSettings({ kinds: { [kind]: on } })}
          />
          <label class="setting-label" for="settings-popup-position">Position</label>
          <select
            class="ctl ctl-wide"
            id="settings-popup-position"
            value={current.position}
            disabled={off}
            onChange={(event) => {
              notifications.updateSettings({ position: event.currentTarget.value as PopupPosition });
              notifications.preview();
            }}
          >
            {POPUP_POSITIONS.map((position) => (
              <option key={position} value={position}>
                {POPUP_POSITION_LABELS[position]}
              </option>
            ))}
          </select>
          <div class="choice-row">
            <label>
              <input type="checkbox" id="settings-popup-fullscreen" checked={current.fullscreen} disabled={off} onChange={(event) => notifications.updateSettings({ fullscreen: event.currentTarget.checked })} />
              Show in fullscreen
            </label>
          </div>
          <OptionList
            id="settings-popup-time"
            label="Show for"
            type="radio"
            choices={POPUP_TIME_CHOICES}
            isChecked={(seconds) => Number(seconds) === current.seconds}
            disabled={off}
            onChange={(seconds) => {
              notifications.updateSettings({ seconds: Number(seconds) });
              notifications.preview();
            }}
          />
          <p class="setting-hint">Pointing at a popup keeps it. A warning stays until you close it.</p>
        </fieldset>
      </details>
    </div>
  );
}

function PanelSettings() {
  const { settings } = useApp();
  return (
    <Choices id="settings-auto-pause" label="Auto-Pause" choices={AUTO_PAUSE_CHOICES} value={settings.autoPauseMode.value} onChange={settings.setAutoPauseMode} />
  );
}

/**
 * Drag hold and Menu hold, whole numbers of ms taken as a setting's field takes them, which a finger's or a pen's next
 * press follows. Drag hold is flagged while it's more than Menu hold, as `dragHoldProblem` says, which holds Apply.
 */
function TouchSettings() {
  const { settings } = useApp();
  return (
    <>
      <div class="setting">
        <label class="setting-label" for="settings-drag-hold">Drag hold</label>
        <div class="filter-row">
          <SettingField
            id="settings-drag-hold"
            named="Drag hold"
            inputMode="numeric"
            inUse={() => String(settings.dragHold.peek())}
            problemOf={(text) => dragHoldProblem(text, settings.menuHold.value)}
            take={(text) => settings.setDragHold(Number(text.trim()))}
          />
          <span>ms</span>
        </div>
        <p class="setting-hint">How long a finger rests on a tile before moving it drags the tile, rather than scrolling. Up to Menu hold.</p>
      </div>
      <div class="setting">
        <label class="setting-label" for="settings-menu-hold">Menu hold</label>
        <div class="filter-row">
          <SettingField
            id="settings-menu-hold"
            named="Menu hold"
            inputMode="numeric"
            inUse={() => String(settings.menuHold.peek())}
            problemOf={menuHoldProblem}
            take={(text) => settings.setMenuHold(Number(text.trim()))}
          />
          <span>ms</span>
        </div>
        <p class="setting-hint">How long a finger presses before a menu opens.</p>
      </div>
    </>
  );
}

/**
 * The keyboard shortcuts, a section that opens from its heading and starts closed. H opens it and scrolls to it, as the
 * bell's Notification settings does for Popup settings.
 */
function KeyboardShortcuts() {
  const { settings } = useApp();
  const more = useRef<HTMLDetailsElement>(null);
  useSectionRequest(settings.shortcutsRequest.value, more, () => (more.current!.open = true));

  return (
    <section class="settings-section">
      <details class="setting-more shortcuts-more" id="settings-shortcuts" ref={more}>
        <summary>
          <span class="material-symbol-icon setting-more-chevron" aria-hidden="true">chevron_right</span>
          <h3>Keyboard shortcuts</h3>
        </summary>
        <dl class="shortcut-list">
          {SHORTCUT_LINES.map((line) => (
            <Fragment key={line.text}>
              <dt>
                {line.keys.map((key, index) => (
                  <Fragment key={key}>
                    {index > 0 ? ` ${line.join} ` : null}
                    <kbd>{key}</kbd>
                  </Fragment>
                ))}
              </dt>
              <dd>{line.text}</dd>
            </Fragment>
          ))}
        </dl>
        <p class="setting-hint">Shortcuts do nothing while you type in a text field.</p>
      </details>
    </section>
  );
}

const EVENT_STREAM_STATE_LABELS: Record<EventStreamState, string> = {
  connecting: "Connecting",
  open: "Open",
  reconnecting: "Reconnecting"
};

/**
 * What identifies this page in `last.log`, shown in full, the server's and the app's versions, the server's address,
 * and the event stream's state, last event number, and resyncs since the page loaded. Each value has a menu with Copy.
 */
function Diagnostics() {
  const { store, config, connection } = useApp();
  const { identity } = store;
  const lastEvent = connection.lastEventRevision.value;
  // Each row's term, what its Copy names its value, and the value.
  const rows: [string, string, string][] = [
    ["Client", "client ID", identity.clientId],
    ["Session", "session ID", identity.sessionId],
    ["Client type", "client type", identity.clientType],
    ["Device name", "device name", identity.deviceName],
    ["Server", "server version", store.serverVersion.value || "Unknown"],
    ["Server address", "server address", config.apiBaseUrl],
    ["ReelRoulette", "ReelRoulette version", APP_VERSION],
    ["Event stream", "event stream state", EVENT_STREAM_STATE_LABELS[connection.streamState.value]],
    ["Last event", "last event number", lastEvent === null ? "None" : String(lastEvent)],
    ["Resyncs", "resync count", String(connection.resyncs.value)]
  ];
  return (
    <dl class="diag">
      {rows.map(([term, what, value]) => (
        <Fragment key={term}>
          <dt>{term}</dt>
          <CopiedValue what={what} value={value} />
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * The Developer section, for testing: Don't record plays in this profile, which the store keeps and every play reads,
 * and Show layout measurements, which the stage shows over the page.
 */
function DeveloperSettings() {
  const { store, settings } = useApp();
  return (
    <>
      <Checkbox
        id="settings-dont-record-plays"
        label="Don't record plays in this profile"
        hint="Plays in this profile leave play counts, last played times, and where videos were left as they were. The player shows Counts disabled while this is on."
        checked={store.dontRecordPlays.value}
        onChange={store.setDontRecordPlays}
      />
      <Checkbox
        id="settings-layout-measurements"
        label="Show layout measurements"
        hint="Shows the layout's sizes and details over the page, as they change."
        checked={settings.layoutMeasurements.value}
        onChange={settings.setLayoutMeasurements}
      />
    </>
  );
}

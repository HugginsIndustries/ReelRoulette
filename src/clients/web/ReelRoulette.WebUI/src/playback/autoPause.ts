import { computed, effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { PanelHost } from "../panel/panelHost";
import type { Player } from "./player";

/**
 * When opening a panel pauses playback: never; always, while any panel is open, at any width; or responsive, only
 * while the merged panel covers the player as the full-screen overlay. What shows over the whole page pauses it under
 * always and responsive.
 */
export type AutoPauseMode = "never" | "always" | "responsive";

/** The mode a profile starts with, until the Settings tab changes it. */
export const DEFAULT_AUTO_PAUSE_MODE: AutoPauseMode = "responsive";

export const AUTO_PAUSE_MODES: readonly AutoPauseMode[] = ["responsive", "always", "never"];

export function isAutoPauseMode(value: unknown): value is AutoPauseMode {
  return (AUTO_PAUSE_MODES as readonly unknown[]).includes(value);
}

export interface AutoPauseCover {
  /** Any panel is open. */
  anyPanelOpen: boolean;
  /** The overlay panel covers the player. */
  coversPlayer: boolean;
  /** Something shows over the whole page, covering the player, as Auto Tag does. */
  overPage: boolean;
}

/** Whether Auto-Pause wants playback paused. */
export function autoPauseWants(mode: AutoPauseMode, cover: AutoPauseCover): boolean {
  if (mode === "never") {
    return false;
  }
  if (cover.overPage) {
    return true;
  }
  return mode === "always" ? cover.anyPanelOpen : cover.coversPlayer;
}

export interface AutoPauseOptions {
  mode: ReadonlySignal<AutoPauseMode>;
  /** The page holds its profile's values, which the mode is one of. */
  ready: ReadonlySignal<boolean>;
  panel: Pick<PanelHost, "anyOpen" | "coversPlayer">;
  /** Something shows over the whole page, covering the player, as Auto Tag does. */
  overPage: ReadonlySignal<boolean>;
  player: Pick<Player, "autoPause" | "autoResume">;
}

export interface AutoPause {
  /** Auto-Pause wants playback paused now, by its mode and what covers the player. */
  readonly wants: ReadonlySignal<boolean>;
  stop(): void;
}

/**
 * Pauses playback as a panel opens, or as something comes over the whole page, as the mode says, and resumes it as
 * they close or the overlay panel moves beside the player. It acts only when what it wants changes, so a play or pause the
 * user makes in between stands, and it resumes only what it paused. It starts from what shows once the page first has
 * the mode, so the mode's arrival never pauses the play that was waiting for it.
 */
export function createAutoPause(options: AutoPauseOptions): AutoPause {
  const { mode, ready, panel, overPage, player } = options;
  const wantsNow = computed(() =>
    autoPauseWants(mode.value, { anyPanelOpen: panel.anyOpen.value, coversPlayer: panel.coversPlayer.value, overPage: overPage.value })
  );
  let wanted: boolean | null = null;
  const stop = effect(() => {
    if (wanted === null && !ready.value) {
      return;
    }
    const wants = wantsNow.value;
    const before = wanted;
    wanted = wants;
    if (before === null || wants === before) {
      return;
    }
    // The player's own state doesn't rerun it.
    untracked(() => (wants ? player.autoPause() : player.autoResume()));
  });
  return { wants: wantsNow, stop };
}

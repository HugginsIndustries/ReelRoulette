import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { takesKeys } from "../keyboard/shortcuts";
import type { LoopMark } from "../playback/loopMarks";
import { createMediaGestures } from "../playback/mediaGestures";
import { formatPlaybackTime } from "../playback/nowPlaying";
import type { Player as PlayerModel } from "../playback/player";
import { ratingText } from "../rating/rating";
import type { Repeat } from "../state/appStore";
import type { PanelSide, PanelTab } from "../panel/panelLayout";
import { useApp } from "./appContext";
import { useLightDismiss } from "./LightDismiss";
import type { MenuGroups } from "./menuModel";
import { NotifyButton } from "./Notifications";
import { RatingStars } from "./RatingStars";
import { sliderValueAtPoint, useSliderLabel } from "./sliderLabel";

/** The video's boolean attributes, present and empty as in the page's HTML. */
const VIDEO_FLAGS: Record<string, string> = {
  playsinline: "",
  "webkit-playsinline": "",
  disablepictureinpicture: "",
  disableremoteplayback: ""
};

const OVERLAY_BUTTON = "overlay-btn icon-glyph-base icon-glyph-button";
const OVERLAY_TOGGLE = "overlay-btn icon-glyph-base icon-glyph-toggle overlay-toggle";

/** The controls a mouse or pen pointer over keeps shown: the buttons and the seek row. */
const CONTROL_PARTS = ".overlay-btn, .overlay-seek-row";

/** The indicator while it takes a tap, as it does for the update notice. */
const TAPPABLE_INDICATOR = ".player-indicator.takes-tap";

/** What over the picture opens no menu: the controls, the rating's stars, and the indicator while it takes a tap. */
const NO_MENU_PARTS = `${CONTROL_PARTS}, .rating-popover, ${TAPPABLE_INDICATOR}`;

function lit(className: string, active: boolean): string {
  return active ? `${className} active` : className;
}

/** The volume slider's label: the volume at that point, as the volume indicator over the player reads. */
const volumeText = (volume: number) => `${Math.round(volume)}%`;

/** A control's click, which never reaches the media area behind it. */
function press(action: () => unknown) {
  return (event: Event) => {
    event.stopPropagation();
    void action();
  };
}

function stopPropagation(event: Event): void {
  event.stopPropagation();
}

/** Why the scrub bar's Turn off loop is disabled. */
export const LOOP_OFF_REASON = "Loop is off";

/** The Repeat button's tooltip in each state, naming it. */
const REPEAT_TITLES: Record<Repeat, string> = { off: "Repeat off", all: "Repeat all", one: "Repeat one" };

/**
 * The scrub bar's menu at `seconds`, the time under the pointer: Set loop start and Set loop end there, each turning the
 * loop on, and Turn off loop, disabled while it's off.
 */
function scrubBarGroups(player: PlayerModel, seconds: number): MenuGroups {
  const time = formatPlaybackTime(seconds);
  return [
    [
      { label: `Set loop start at ${time}`, icon: "start", onPick: () => player.setLoopMark("start", seconds) },
      { label: `Set loop end at ${time}`, icon: "keyboard_tab", onPick: () => player.setLoopMark("end", seconds) }
    ],
    [
      {
        label: "Turn off loop",
        icon: "close",
        onPick: () => player.setLoop(false),
        disabledReason: player.loopMarks.peek() === null ? LOOP_OFF_REASON : null
      }
    ]
  ];
}

/**
 * The media area: ambient mode's glow, the video and photo, the empty state, and the controls over them. The player
 * sets the media elements' sources and which of them shows itself, and ambient mode whether its glow shows and its
 * settings, so their `style`, the glow's `hidden`, the seek slider's value and its track's fill, and the stretch behind
 * it are rendered once and never changed here, nor are the sliders' labels, which their own hook shows. The video
 * element is never moved, and is replaced only when the player asks for a new one, once Enhanced audio is off, which
 * then takes over the video. The seek row stays in its place before anything plays and on a photo too, so the controls
 * never move. The player claims its touches (`touch-action: none`), so a two-finger drag changes the volume without the
 * browser scrolling or zooming, and over it the scroll wheel never scrolls the page.
 * Hide player controls decides when the controls show; hidden, they can't be pressed, so a first tap only shows them.
 * A right-click or a long press on the picture, not on the controls, the rating's stars, or the indicator while it takes
 * a tap, opens the playing item's menu, and with nothing playing opens nothing. One on a video's scrub bar opens the
 * scrub bar's menu, at the time under the pointer, and one on a photo's opens nothing.
 */
export function Player() {
  const { store, player, playerControls: controls, audio, ambient, fullscreen, settings, contextMenu, playingMenus } = useApp();
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const ambientLayer = useRef<HTMLDivElement>(null);
  const ambientCanvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const heldFrame = useRef<HTMLCanvasElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const emptyState = useRef<HTMLDivElement>(null);
  const seekWrap = useRef<HTMLSpanElement>(null);
  const seekSlider = useRef<HTMLInputElement>(null);
  const seekLabel = useRef<HTMLSpanElement>(null);
  const seekStretch = useRef<HTMLSpanElement>(null);
  const volumeSlider = useRef<HTMLInputElement>(null);
  const volumeLabel = useRef<HTMLSpanElement>(null);
  // The scrub bar's label shows the time at that point, or the photo timer's, with the light gray fill ahead of the value,
  // and hides as each new item starts, so it never shows a time for the last item's length.
  useSliderLabel(seekSlider, seekLabel, { text: formatPlaybackTime, previews: true, hidesOn: store.playAttemptId });
  useSliderLabel(volumeSlider, volumeLabel, { text: volumeText });
  /** The volume slider is pressed, so its drag is one volume change until it's let go. */
  const sliderPressed = useRef(false);
  const gestures = useMemo(
    () =>
      createMediaGestures({
        previous: player.previous,
        next: player.next,
        seekable: player.seekable,
        seek: (forward) => player.seekBy((forward ? 1 : -1) * settings.seekStep.peek()),
        middleX: () => {
          const box = container.current!.getBoundingClientRect();
          return box.left + box.width / 2;
        },
        tap: controls.tap,
        showControls: controls.show,
        volumeAdjustable: () => audio.volumeShown.peek(),
        beginVolumeChange: audio.beginVolumeChange,
        endVolumeChange: audio.endVolumeChange,
        stepVolume: audio.stepVolume
      }),
    []
  );

  /** A drag of the scrub bar, the volume, or a loop marker keeps the controls shown until it's let go. */
  function pressBar(): void {
    controls.hold("drag", true);
  }

  function pressSlider(): void {
    sliderPressed.current = true;
    audio.beginVolumeChange();
    pressBar();
  }

  function releaseSlider(): void {
    controls.hold("drag", false);
    if (!sliderPressed.current) return;
    sliderPressed.current = false;
    audio.endVolumeChange();
  }

  useLayoutEffect(() => {
    player.attach({
      video: video.current!,
      photo: photo.current!,
      heldFrame: heldFrame.current!,
      emptyState: emptyState.current!,
      seekSlider: seekSlider.current!,
      seekWrap: seekWrap.current!,
      seekStretch: seekStretch.current!
    });
    ambient.attach({ layer: ambientLayer.current!, canvas: ambientCanvas.current!, video: video.current!, photo: photo.current! });
    audio.attach(video.current!);

    // Passive where they never cancel, which JSX cannot set, so the browser never waits for them. A two-finger drag's
    // move and the wheel cancel the browser's own scroll, and Safari's pinch gesture is turned away.
    const area = container.current!;
    // A touch on the indicator while it takes a tap is its own, as one on the controls is, so it is never a swipe.
    const onTouchStart = (event: TouchEvent) => {
      const startsOnControls = !!(event.target as Element | null)?.closest?.(`#overlay-controls, ${TAPPABLE_INDICATOR}`);
      gestures.touchStart(startsOnControls, event.touches ?? []);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (gestures.touchMove(event.touches ?? [])) event.preventDefault();
    };
    const onTouchEnd = (event: TouchEvent) => gestures.touchEnd(event.changedTouches?.[0], event.touches?.length ?? 0);
    // A touch the system cancels, as for an app switch, is neither a swipe nor a tap, and ends a two-finger drag.
    const onTouchCancel = (event: TouchEvent) => gestures.touchEnd(undefined, event.touches?.length ?? 0);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      gestures.wheel(event);
    };
    const onGestureStart = (event: Event) => event.preventDefault();
    area.addEventListener("touchstart", onTouchStart, { passive: true });
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    area.addEventListener("touchend", onTouchEnd, { passive: true });
    area.addEventListener("touchcancel", onTouchCancel, { passive: true });
    area.addEventListener("wheel", onWheel, { passive: false });
    area.addEventListener("gesturestart", onGestureStart);
    // The slider's drag ends where it's let go, which may be off the slider.
    document.addEventListener("pointerup", releaseSlider);
    document.addEventListener("pointercancel", releaseSlider);

    // Moving the mouse over the player, a press on the controls, and a key press outside a field that takes keys are
    // activity. A touch moving over the player isn't, so the controls a tap shows come back only through its click,
    // which then lands on the player. A touch never counts as over a control.
    const controlsLayer = overlay.current!;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!takesKeys(event.target)) controls.activity();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (controlsLayer.contains(event.target as Node | null)) controls.activity();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch") controls.activity();
    };
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      if ((event.target as Element | null)?.closest?.(CONTROL_PARTS)) controls.hold("pointer", true);
    };
    const onPointerOut = (event: PointerEvent) => {
      if ((event.relatedTarget as Element | null)?.closest?.(CONTROL_PARTS)) return;
      controls.hold("pointer", false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    area.addEventListener("pointermove", onPointerMove, { passive: true });
    controlsLayer.addEventListener("pointerover", onPointerOver);
    controlsLayer.addEventListener("pointerout", onPointerOut);

    // The touch that opens the menu with a long press ends as neither a swipe nor a tap.
    const removeMenu = contextMenu.addSurface({
      element: area,
      menuAt: (target) => (store.current.peek()?.itemId && !target.closest(NO_MENU_PARTS) ? true : null),
      open(_on, point) {
        gestures.menuOpened();
        void playingMenus.openPlayerMenu(point);
      }
    });
    // The scrub bar's own menu, inside the media area's, on a video whose length is known.
    const removeScrubBarMenu = contextMenu.addSurface({
      element: seekWrap.current!,
      menuAt: () => (player.seekable() && !player.mediaFailed.peek() ? true : null),
      open(_on, point) {
        playingMenus.showOverPlayer(point, scrubBarGroups(player, sliderValueAtPoint(seekSlider.current!, point.x)));
      }
    });
    return () => {
      removeMenu();
      removeScrubBarMenu();
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      area.removeEventListener("pointermove", onPointerMove);
      controlsLayer.removeEventListener("pointerover", onPointerOver);
      controlsLayer.removeEventListener("pointerout", onPointerOut);
      area.removeEventListener("touchstart", onTouchStart);
      area.removeEventListener("touchmove", onTouchMove);
      area.removeEventListener("touchend", onTouchEnd);
      area.removeEventListener("touchcancel", onTouchCancel);
      area.removeEventListener("wheel", onWheel);
      area.removeEventListener("gesturestart", onGestureStart);
      document.removeEventListener("pointerup", releaseSlider);
      document.removeEventListener("pointercancel", releaseSlider);
      audio.detach();
      ambient.detach();
      player.detach();
    };
  }, []);

  // A new video element, rendered for a new key, takes over the video: its sound plays directly, and the glow copies it.
  const videoKey = player.videoKey.value;
  const firstVideoKey = useRef(videoKey);
  useLayoutEffect(() => {
    if (videoKey === firstVideoKey.current) return;
    const next = video.current!;
    audio.attach(next);
    player.takeOverVideo(next);
    ambient.replaceVideo(next);
  }, [videoKey]);

  function onAreaClick(event: MouseEvent): void {
    if (gestures.takeClick()) {
      return;
    }

    event.stopPropagation();
    // With nothing playing, a tap on Tap to play… does what Play does.
    if (!store.current.peek()) {
      player.playOrPause();
      return;
    }

    controls.tap();
  }

  const muted = audio.muted.value;
  const play = player.playButton.value;
  const repeat = store.repeatInEffect.value;
  // With one file queued, the button steps between off and Repeat one, each showing Repeat one's icon.
  const repeatIcon = repeat === "one" || !store.repeatStates.value.includes("all") ? "repeat_one" : "repeat";
  const seekBar = player.seekBar.value;
  return (
    <div id="media-container" class={controls.shown.value ? "media-container menu-surface controls-visible" : "media-container menu-surface"} ref={container} onClick={onAreaClick}>
      <div id="ambient" class="ambient" ref={ambientLayer}>
        <canvas width="32" height="18" ref={ambientCanvas}></canvas>
      </div>
      <video
        key={videoKey}
        id="video"
        {...VIDEO_FLAGS}
        preload="auto"
        style="display:none"
        ref={video}
        onPlay={player.videoPlayStateChanged}
        onPause={player.videoPlayStateChanged}
        onPlaying={player.videoPlaying}
        onError={player.videoFailed}
        onLoadedMetadata={player.videoMetadataLoaded}
        onWaiting={player.videoLoadingEvent}
        onStalled={player.videoLoadingEvent}
        onSeeking={player.videoLoadingEvent}
        onCanPlay={player.videoLoadingEvent}
        onSeeked={player.videoSeeked}
        onTimeUpdate={player.videoTimeUpdated}
        onEnded={player.videoEnded}
      ></video>
      <canvas id="held-frame" class="held-frame" style="display:none" ref={heldFrame}></canvas>
      <img id="photo" alt="Photo" style="display:none" ref={photo} onLoad={player.photoLoaded} onError={player.photoFailed} />
      <div id="empty-state" class="empty-state" ref={emptyState}>Tap to play, or open the panel to choose a preset or filter.</div>
      <PlayerIndicator />
      <CountsDisabled />
      <VolumeIndicator />
      <SeekIndicator />
      <div id="overlay-controls" class="overlay-controls" ref={overlay} onTouchStart={stopPropagation} onTouchMove={stopPropagation} onTouchEnd={stopPropagation} onClick={stopPropagation}>
        <NotifyButton />
        <PanelButton side="left" />
        <PanelButton side="right" />
        <RatingButton />
        <button id="favorite-btn" class={lit(`${OVERLAY_TOGGLE} overlay-corner-btn`, player.favorite.value)} aria-label="Favorite" title="Favorite" onClick={press(player.toggleFavorite)}><span class="material-symbol-icon">favorite</span></button>
        <button id="blacklist-btn" class={lit(`${OVERLAY_TOGGLE} overlay-corner-btn`, player.blacklisted.value)} aria-label="Blacklist" title="Blacklist" onClick={press(player.toggleBlacklist)}><span class="material-symbol-icon">thumb_down</span></button>
        <div class="overlay-controls-row overlay-controls-transport">
          <button id="prev-btn" class={OVERLAY_BUTTON} aria-label="Previous" title="Previous" onClick={press(player.previous)}><span class="material-symbol-icon">skip_previous</span></button>
          <button id="play-btn" class={`${OVERLAY_BUTTON} overlay-btn-play`} aria-label="Play/Pause" title="Play/Pause" disabled={play.disabled} onClick={press(player.playOrPause)}><span class="material-symbol-icon">{play.showsPause ? "pause" : "play_arrow"}</span></button>
          <button id="next-btn" class={OVERLAY_BUTTON} aria-label="Next" title={player.nextReason.value ?? "Next"} disabled={player.nextReason.value !== null} onClick={press(player.next)}><span class="material-symbol-icon">skip_next</span></button>
          <button id="random-btn" class={OVERLAY_BUTTON} aria-label="Random" title={player.randomReason.value ?? "Random"} disabled={player.randomReason.value !== null} onClick={press(player.pickRandom)}><span class="material-symbol-icon">casino</span></button>
          <button id="repeat-btn" class={lit(OVERLAY_TOGGLE, repeat !== "off")} aria-label="Repeat" title={REPEAT_TITLES[repeat]} onClick={press(player.cycleRepeat)}><span class="material-symbol-icon">{repeatIcon}</span></button>
          <button id="autoplay-btn" class={lit(OVERLAY_TOGGLE, store.autoplay.value)} aria-label="Autoplay" title="Autoplay" onClick={press(player.toggleAutoplay)}><span class="material-symbol-icon">autoplay</span></button>
          <button id="fullscreen-btn" class={OVERLAY_BUTTON} aria-label="Fullscreen" title="Fullscreen" onClick={press(fullscreen.toggle)}><span class="material-symbol-icon">{fullscreen.active.value ? "fullscreen_exit" : "fullscreen"}</span></button>
        </div>
        <div id="seek-row" class="overlay-seek-row">
          <span id="seek-wrap" class="seek-wrap slider-wrap menu-surface" ref={seekWrap}>
            <span class="seek-loop-clip">
              <span id="seek-loop" class="seek-loop" hidden ref={seekStretch}></span>
            </span>
            <span class="slider-track"></span>
            <input type="range" id="seek-slider" class="player-slider" min="0" max="100" step="any" defaultValue="0" aria-label={seekBar.label} disabled={seekBar.disabled} ref={seekSlider} onPointerDown={pressBar} onInput={(event) => player.seek(event.currentTarget.value)} />
            <LoopMarkers timeAt={(clientX) => sliderValueAtPoint(seekSlider.current!, clientX)} onPress={pressBar} />
            <span class="slider-label" hidden ref={seekLabel}></span>
          </span>
          <span id="time-display">{player.timeText}</span>
          <button id="mute-btn" class={lit(OVERLAY_TOGGLE, muted)} aria-label="Mute" title="Mute" onClick={press(audio.toggleMute)}><span class="material-symbol-icon">{muted ? "volume_off" : "volume_up"}</span></button>
          <span id="volume-wrap" class="volume slider-wrap" hidden={!audio.volumeShown.value} style={{ "--fill": String(audio.shownVolume.value / 100) }}>
            <span class="slider-track"></span>
            <input
              type="range"
              id="volume-slider"
              class="player-slider"
              min="0"
              max="100"
              step="1"
              value={String(audio.shownVolume.value)}
              aria-label="Volume"
              ref={volumeSlider}
              onPointerDown={pressSlider}
              onInput={(event) => audio.setVolume(Number(event.currentTarget.value))}
            />
            <span class="slider-label" hidden ref={volumeLabel}></span>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * The loop's markers on the scrub bar, each a line at its place, on top of the bar's track and thumb, shown while the
 * loop is on. A press with the main button, a mouse's or a finger's, drags a marker by the time under the pointer
 * (`timeAt`), moving only the marker, and calls `onPress`, which keeps the controls shown until it's let go. Letting go
 * ends the drag, which may send the video to the start marker.
 */
function LoopMarkers({ timeAt, onPress }: { timeAt: (clientX: number) => number; onPress: () => void }) {
  const { player } = useApp();
  const places = player.loopMarks.value;
  /** The marker being dragged, with its pointer, or null. */
  const drag = useRef<{ which: LoopMark; pointerId: number } | null>(null);
  // A marker that goes while it is dragged, as another item starts or X turns the loop off, takes its pointer capture
  // with it, so its drag ends here, with nothing left for its release to do.
  const shown = places !== null;
  useLayoutEffect(() => {
    if (!shown) drag.current = null;
  }, [shown]);

  function endDrag(event: PointerEvent): void {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    player.endLoopMarkDrag();
  }

  function marker(which: LoopMark, title: string, at: number) {
    return (
      <span
        class="loop-mark"
        title={title}
        style={{ "--at": String(at) }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !player.seekable()) return;
          event.preventDefault();
          drag.current = { which, pointerId: event.pointerId };
          onPress();
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          // A move with no button down belongs to no drag: its release went somewhere else.
          if (event.buttons === 0) {
            drag.current = null;
            return;
          }
          player.dragLoopMark(drag.current.which, timeAt(event.clientX));
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      ></span>
    );
  }

  if (!places) return null;
  return (
    <>
      {marker("start", "Loop start", places.start)}
      {marker("end", "Loop end", places.end)}
    </>
  );
}

/**
 * Counts disabled, while the Settings tab's Don't record plays is on, so plays here aren't taken for counted ones. It
 * sits under the bell and fades with the controls, as the bell does, in fullscreen too.
 */
function CountsDisabled() {
  const { store } = useApp();
  return store.dontRecordPlays.value ? (
    <div id="counts-disabled" class="counts-pill dev-note">
      <span class="material-symbol-icon">play_disabled</span>
      Counts disabled
    </div>
  ) : null;
}

/**
 * The player's indicator: one lasting state at a time, the first active one in the precedence order (Reconnecting…,
 * the update notice, Running without a library, Loading…, then a library refresh), at the
 * player's top center, or below the corner buttons on a narrow player. Nothing shows while the server asks for pairing.
 * It renders only while a state shows. A long state ends in an ellipsis, and a refresh's percentage sits outside the
 * text, so it always shows. A refresh shows only while the player's controls do. It ignores the pointer, except while it
 * shows the update notice, whose tap reloads the page and goes no further, so the player neither shows nor hides its
 * controls nor starts a pick.
 */
function PlayerIndicator() {
  const { indicator, reloadForUpdate } = useApp();
  const state = indicator.value;
  return state ? (
    <div
      id="player-indicator"
      class={["player-indicator", state.warning ? "is-warning" : "", state.followsControls ? "follows-controls" : "", state.reloads ? "takes-tap" : ""]
        .filter(Boolean)
        .join(" ")}
      data-state={state.id}
      onClick={state.reloads ? press(reloadForUpdate) : undefined}
    >
      <span class={state.spins ? "material-symbol-icon spins" : "material-symbol-icon"}>{state.icon}</span>
      <span class="player-indicator-text">{state.title}</span>
      {state.progress ? (
        <>
          {" "}
          <span>{state.progress}</span>
        </>
      ) : null}
    </div>
  ) : null;
}

/**
 * The volume indicator: the volume as a percentage, or Muted while muted, with Mute's icon, centered over the player
 * while the scroll wheel, a two-finger drag, [ and ], or M change it, on a photo too. It sits outside the controls, so
 * it shows while they're hidden.
 */
function VolumeIndicator() {
  const { audio } = useApp();
  return (
    <div id="volume-indicator" class={audio.indicatorShown.value ? "volume-indicator is-shown" : "volume-indicator"}>
      <span class="material-symbol-icon">{audio.muted.value ? "volume_off" : "volume_up"}</span>
      <span id="volume-indicator-text">{audio.muted.value ? "Muted" : `${audio.shownVolume.value}%`}</span>
    </div>
  );
}

/**
 * The seek indicator, for J, L, and double-taps: the seek's total in white with a chevron toward the screen's edge, "+ 5"
 * on the player's right for a forward seek and "− 5" on its left for a back seek. Each side keeps its total as it fades
 * out. It sits outside the controls, so it shows while they're hidden.
 */
function SeekIndicator() {
  const { player } = useApp();
  const back = player.seekIndicator.back.value;
  const forward = player.seekIndicator.forward.value;
  return (
    <>
      <div id="seek-indicator-back" class={back.shown ? "seek-indicator is-back is-shown" : "seek-indicator is-back"}>
        <span class="material-symbol-icon">chevron_left</span>
        <span class="seek-indicator-text">{back.seconds ? `− ${back.seconds}` : ""}</span>
      </div>
      <div id="seek-indicator-forward" class={forward.shown ? "seek-indicator is-forward is-shown" : "seek-indicator is-forward"}>
        <span class="seek-indicator-text">{forward.seconds ? `+ ${forward.seconds}` : ""}</span>
        <span class="material-symbol-icon">chevron_right</span>
      </div>
    </>
  );
}

/**
 * The playing item's rating: the star at the top right, orange with the rating in its badge while the item is rated,
 * and the popover it opens, the Info tab's stars at the player's center. Pressing the star does nothing while nothing
 * plays or while the server asks for pairing. The stars are built anew each time it opens, so no preview is left from
 * the last time. A click, tap, or drag that sets a rating closes it, as does a press elsewhere, which still does what
 * it does. So do another item playing, a volume change, and a panel opening.
 */
function RatingButton() {
  const { playerRating } = useApp();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const open = playerRating.popoverOpen.value;
  const rating = playerRating.shown.value;

  useLightDismiss({
    open: playerRating.popoverOpen,
    keepsOpen: (target) => button.current!.contains(target) || popover.current!.contains(target),
    onPressOutside: playerRating.closePopover
  });

  function onClick(event: Event): void {
    event.stopPropagation();
    if (playerRating.popoverOpen.peek()) {
      playerRating.closePopover();
      return;
    }
    playerRating.openPopover();
  }

  const rated = rating !== null;
  const label = rated ? `Rating, ${ratingText(rating)}` : "Rating";
  return (
    <>
      <button id="rating-btn" type="button" class={lit(`${OVERLAY_TOGGLE} overlay-corner-btn`, rated)} aria-label={label} title={label} ref={button} onClick={onClick}>
        <span class="material-symbol-icon">star</span>
        <span class="count-badge rating-badge" hidden={!rated}>{rated ? String(rating) : ""}</span>
      </button>
      {/* A tap that sets a rating hides the popover as it lifts, so the click a browser sends after a touch would land on
          the video under it; a touch on the stars sends no click. */}
      <div id="rating-popover" class="rating-popover" hidden={!open} ref={popover} onTouchEnd={(event) => event.preventDefault()}>
        {open ? (
          <RatingStars
            rating={rating}
            onSet={(next) => {
              playerRating.set(next, { byKey: false });
              playerRating.closePopover();
            }}
          />
        ) : null}
      </div>
    </>
  );
}

/**
 * A panel's button, on its own side: opens the panel on its last tab, or closes it, and while merged, the one button
 * opens and closes the merged panel. It shows while its side has a panel: tabs while split, or the merged panel. Its
 * icon shows its side and whether its panel is open, and it is orange while the panel is open. While any of its panel's
 * tabs holds unsaved changes, an orange dot marks it and its name says so, so they aren't forgotten while the panel is
 * closed. It names its side while two buttons show.
 */
function PanelButton({ side }: { side: PanelSide }) {
  const { panel, unsaved } = useApp();
  const sides = panel.buttonSides();
  const open = panel.buttonOpen(side);
  const changes: Partial<Record<PanelTab, boolean>> = unsaved.value;
  const held = panel.buttonTabs(side).some((tab) => changes[tab]);
  const name = sides.length > 1 ? `${side} panel` : "panel";
  const label = `${open ? "Close" : "Open"} ${name}${held ? ", unsaved changes" : ""}`;
  return (
    <button id={`${side}-panel-btn`} class={lit(`${OVERLAY_TOGGLE} overlay-corner-btn`, open)} hidden={!sides.includes(side)} aria-label={label} title={label} onClick={press(() => panel.togglePanel(side))}>
      <span class="material-symbol-icon">{`${side}_panel_${open ? "close" : "open"}`}</span>
      <span class="unsaved-dot" hidden={!held}></span>
    </button>
  );
}

import { MENU_TARGET_CLASS } from "../ui/menuModel";
import type { ResumePosition } from "./libraryProjectionModel";

export function buildThumbnailUrl(apiBaseUrl: string, itemId: string, version: string | null = null): string {
  return buildItemImageUrl(apiBaseUrl, "thumbnail", itemId, version);
}

export function buildPosterUrl(apiBaseUrl: string, itemId: string, version: string): string {
  return buildItemImageUrl(apiBaseUrl, "poster", itemId, version);
}

function buildItemImageUrl(apiBaseUrl: string, route: "thumbnail" | "poster", itemId: string, version: string | null): string {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  const encodedId = encodeURIComponent(itemId);
  const url = new URL(`/api/${route}/${encodedId}`, `${normalizedBase}/`);
  // The server lets the browser keep an image requested at its current version until it changes.
  if (version) {
    url.searchParams.set("v", version);
  }
  return url.toString();
}

/** The class that marks the playing item's tile. */
const PLAYING_TILE_CLASS = "is-playing";
/** The class that marks a selected item's tile. */
const SELECTED_TILE_CLASS = "is-selected";
/** The class of a tile's check icon, which selects it. */
export const TILE_CHECK_CLASS = "library-grid-tile-check";

/** What a tile shows. */
export interface GridTileView {
  tileWidth: number;
  tileHeight: number;
  /** The item's title, or else its file's name without the extension, in its name bar and its tooltip. */
  name: string;
  /** The movie's poster's URL while the tile shows it, or else the thumbnail's, or null for an item without one. */
  imageUrl: string | null;
  isFavorite: boolean;
  isBlacklisted: boolean;
  /** How far through the video its saved place is, from 0 to 1, or null for an item without one. */
  resumeShare: number | null;
}

/** How far through the video `position` is, from 0 to 1, or null without a place or a duration to measure it by. */
export function resumeShareOf(position: ResumePosition | null): number | null {
  if (!position || !(position.durationSeconds > 0)) {
    return null;
  }
  return Math.min(1, Math.max(0, position.positionSeconds / position.durationSeconds));
}

/** One item's tile, kept while it stays in view and changed in place. */
export interface GridTile {
  readonly element: HTMLElement;
  /** Changes only what differs from what the tile shows, so an image already showing is never requested again. */
  update(view: GridTileView): void;
  setPlaying(playing: boolean): void;
  setSelected(selected: boolean): void;
  /** Marks the tile as the one its menu acts on alone, which the stylesheet rings in place of the menu's tint. */
  setMenuTarget(target: boolean): void;
}

function block(className: string): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  return element;
}

function filledIcon(name: string, className = "material-symbol-icon is-filled"): HTMLSpanElement {
  const icon = document.createElement("span");
  icon.className = className;
  icon.textContent = name;
  return icon;
}

function tileImage(url: string): HTMLImageElement {
  const image = document.createElement("img");
  image.className = "library-grid-tile-image";
  image.alt = "";
  // A tile's image can't be dragged in any browser, so a long press opens its tile's menu; the stylesheet's
  // `-webkit-user-drag: none` covers Safari's own image drag too.
  image.setAttribute("draggable", "false");
  // Set before the source, so the browser waits to load it until it nears the view.
  image.setAttribute("loading", "lazy");
  image.setAttribute("decoding", "async");
  image.src = url;
  return image;
}

/**
 * Every tile has the playing icon, which the stylesheet shows only on the playing tile, so the grid can move it
 * without changing the tiles. The name is the whole tile's tooltip, and shows in the name bar with the Settings
 * tab's option. The check icon sits beside the image rather than on it, so a selected tile's image is inset
 * and dims on its own while the icon stays put; the stylesheet shows it while selecting or with the pointer over the
 * tile. A video with a saved place has its resume bar along the bottom, a dark gray track with the orange fill as long as
 * its share of the video, on the playing tile too.
 */
export function createGridTile(itemId: string, view: GridTileView, playing: boolean, selected = false): GridTile {
  const element = block("library-grid-tile menu-surface");
  element.dataset.itemId = itemId;
  const media = block("library-grid-tile-media");
  const scrim = block("library-grid-tile-scrim");
  const playingIcon = block("library-grid-tile-playing");
  playingIcon.append(filledIcon("play_circle"));
  const nameBar = block("library-grid-tile-name");
  media.append(scrim, playingIcon, nameBar);
  const check = document.createElement("span");
  check.className = TILE_CHECK_CLASS;
  check.append(filledIcon("check_circle"));
  element.append(media, check);

  let image: HTMLImageElement | null = null;
  let badge: HTMLDivElement | null = null;
  let resumeBar: HTMLDivElement | null = null;
  let shown: GridTileView | null = null;
  let shownSelected: boolean | null = null;

  function showBadge(isFavorite: boolean, isBlacklisted: boolean): void {
    if (!isFavorite && !isBlacklisted) {
      badge?.remove();
      badge = null;
      return;
    }
    const icons: HTMLSpanElement[] = [];
    if (isFavorite) {
      icons.push(filledIcon("favorite", "material-symbol-icon is-filled library-grid-tile-badge-icon"));
    }
    if (isBlacklisted) {
      icons.push(filledIcon("thumb_down", "material-symbol-icon is-filled library-grid-tile-badge-icon"));
    }
    if (badge) {
      badge.replaceChildren(...icons);
      return;
    }
    badge = block("library-grid-tile-badge");
    badge.append(...icons);
    media.insertBefore(badge, playingIcon);
  }

  /** The resume bar: its dark gray track along the bottom, and the orange fill in it up to the saved place. */
  function showResumeBar(share: number | null): void {
    if (share === null) {
      resumeBar?.parentElement?.remove();
      resumeBar = null;
      return;
    }
    if (!resumeBar) {
      const track = block("library-grid-tile-resume-track");
      resumeBar = block("library-grid-tile-resume");
      track.append(resumeBar);
      media.append(track);
    }
    resumeBar.style.width = `${share * 100}%`;
  }

  function showImage(url: string | null): void {
    if (!url) {
      image?.remove();
      image = null;
    } else if (!image) {
      image = tileImage(url);
      scrim.append(image);
    } else {
      image.src = url;
    }
  }

  function update(next: GridTileView): void {
    if (shown?.tileWidth !== next.tileWidth) {
      element.style.width = `${next.tileWidth}px`;
    }
    if (shown?.tileHeight !== next.tileHeight) {
      element.style.height = `${next.tileHeight}px`;
    }
    if (shown?.name !== next.name) {
      element.title = next.name;
      nameBar.textContent = next.name;
    }
    if (shown?.imageUrl !== next.imageUrl) {
      showImage(next.imageUrl);
    }
    if (shown?.isFavorite !== next.isFavorite || shown?.isBlacklisted !== next.isBlacklisted) {
      showBadge(next.isFavorite, next.isBlacklisted);
    }
    if (shown?.resumeShare !== next.resumeShare) {
      showResumeBar(next.resumeShare);
    }
    shown = { ...next };
  }

  function setPlaying(isPlaying: boolean): void {
    element.classList.toggle(PLAYING_TILE_CLASS, isPlaying);
  }

  function setSelected(isSelected: boolean): void {
    if (shownSelected === isSelected) {
      return;
    }
    shownSelected = isSelected;
    element.classList.toggle(SELECTED_TILE_CLASS, isSelected);
    check.title = isSelected ? "Deselect" : "Select";
  }

  function setMenuTarget(target: boolean): void {
    element.classList.toggle(MENU_TARGET_CLASS, target);
  }

  update(view);
  setPlaying(playing);
  setSelected(selected);
  return { element, update, setPlaying, setSelected, setMenuTarget };
}

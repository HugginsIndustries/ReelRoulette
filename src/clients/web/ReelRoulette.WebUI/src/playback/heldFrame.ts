import { HAVE_CURRENT_DATA } from "./videoPicture";

/** The canvas over the video that shows the held picture, laid out as the video is. */
export interface HeldFrameCanvas {
  width: number;
  height: number;
  readonly style: { display: string };
  /** Null where the browser draws nothing on a canvas. */
  getContext(contextId: "2d"): { drawImage(image: object, dx: number, dy: number, dw: number, dh: number): void } | null;
}

/** The video whose picture is held. */
export interface HeldFrameVideo {
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
}

/**
 * Holds the video's picture on screen while the video swaps to a fresh source, which empties its picture until the new
 * source shows one, so the picture doesn't cut to black.
 */
export interface HeldFrame {
  /** Copies the picture the video shows now, at its size, and shows it over the video. A video with no picture holds none. */
  hold(video: HeldFrameVideo): void;
  /** Hides the held picture, once the video shows its own, and lets go of the canvas's pixels. */
  release(): void;
}

export function createHeldFrame(canvas: HeldFrameCanvas): HeldFrame {
  return {
    hold(video) {
      const drawing = video.readyState >= HAVE_CURRENT_DATA && video.videoWidth > 0 ? canvas.getContext("2d") : null;
      if (!drawing) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      drawing.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
      canvas.style.display = "block";
    },
    release() {
      canvas.style.display = "none";
      // A canvas keeps its pixels while it has a size, some 33 MB for a 4K picture.
      canvas.width = 0;
      canvas.height = 0;
    }
  };
}

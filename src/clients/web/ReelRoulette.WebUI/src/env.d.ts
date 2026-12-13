/** The app's version from the repository's `.version` file, without its leading `v`, which the build sets. */
declare const __APP_VERSION__: string;

/**
 * hls.js's light build, which ships no types of its own: it has the full build's API, less what it leaves out, such as
 * subtitles, alternate audio, and DRM.
 */
declare module "hls.js/light" {
  export * from "hls.js";
  export { default } from "hls.js";
}

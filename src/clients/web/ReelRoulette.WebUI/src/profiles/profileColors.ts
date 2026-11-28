/**
 * A profile's color, as lower-case `#rrggbb`: the palette the color picker offers, reading one typed, the letter color
 * its circle uses, a random color clearly different from the others, and the color picker's hue, saturation, and
 * brightness.
 */

/** The color picker's quick picks: red, the brand orange, yellow, green, blue, indigo, and violet. */
export const PROFILE_COLORS: readonly string[] = ["#e5484d", "#ef7f22", "#f5c518", "#30a46c", "#3e7bfa", "#5b5bd6", "#8e4ec6"];

/** The hex field's problem while it is empty or doesn't hold a color. */
export const HEX_COLOR_PROBLEM = "Use a hex color, such as #ef7f22.";

/** A color as `#rrggbb`, from `#rgb` or `#rrggbb`, with or without the `#`, in any case, or null for one that isn't. */
export function readColor(text: string): string | null {
  const hex = text.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return `#${[...hex].map((digit) => digit + digit).join("")}`;
  }
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : null;
}

/** A `#rrggbb` color's red, green, and blue, each from 0 to 1. */
function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** A color's relative luminance, from 0 for black to 1 for white. */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => (value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The letter color of a profile's circle on `hex`: white where white reaches 3:1 contrast on it, as large bold text
 * needs, and dark otherwise, as on the brand orange.
 */
export function letterColor(hex: string): string {
  return 1.05 / (luminance(hex) + 0.05) >= 3 ? "#ffffff" : "#1a1a1a";
}

/** A color in OKLab, where the straight distance between two colors follows how different they look. */
export function oklab(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map((value) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

/** How far apart in OKLab a random color is from every color it avoids, when one of its tries is. */
export const DISTINCT_COLOR = 0.12;

/** How many random colors a pick tries. */
const COLOR_TRIES = 20;

/**
 * Add Profile's first color, and the color picker's random one: any hex value, at least `DISTINCT_COLOR` apart in
 * OKLab from every color in `avoid`, which holds every other profile's color and the color shown. It tries
 * `COLOR_TRIES` random colors from `random`, and takes the one furthest from the nearest of them when none is that far.
 */
export function randomProfileColor(avoid: readonly string[], random: () => number = Math.random): string {
  const avoided = avoid.map(oklab);
  let best: { hex: string; nearest: number } | null = null;
  for (let i = 0; i < COLOR_TRIES; i++) {
    const hex = `#${Math.floor(random() * 0x1000000).toString(16).padStart(6, "0")}`;
    const lab = oklab(hex);
    const nearest = Math.min(Infinity, ...avoided.map((other) => Math.hypot(lab[0] - other[0], lab[1] - other[1], lab[2] - other[2])));
    if (nearest >= DISTINCT_COLOR) {
      return hex;
    }
    if (!best || nearest > best.nearest) {
      best = { hex, nearest };
    }
  }
  return best!.hex;
}

/** Where the color picker stands: hue in degrees from 0 to below 360, and saturation and brightness from 0 to 1. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** A hue, saturation, and brightness as `#rrggbb`. */
export function hsvToHex({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[channel(5), channel(3), channel(1)].map((value) => Math.round(value * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** A `#rrggbb` color's hue, saturation, and brightness. A gray has no hue of its own, so it reads as hue 0. */
export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  const sector = !range ? 0 : max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return { h: sector * 60, s: max ? range / max : 0, v: max };
}

/** Where the color picker stands on `hex`, from where it stood (`from`): a gray, which has no hue, keeps the hue it had. */
export function hsvFollowing(from: Hsv, hex: string): Hsv {
  const next = hexToHsv(hex);
  return { h: next.s && next.v ? next.h : from.h, s: next.s, v: next.v };
}

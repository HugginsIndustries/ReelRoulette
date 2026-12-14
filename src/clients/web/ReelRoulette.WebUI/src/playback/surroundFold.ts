/**
 * The gain stage's fold of 7.1 sound into stereo, at the head of its chain. Web Audio folds only up to six channels by
 * its speaker rules: its compressor takes two channels, and 8 fall back to the discrete fold, which keeps the front
 * pair alone and loses the center, which carries the dialogue, and the surrounds. Six channels or fewer pass on as they
 * are, for Web Audio's own fold.
 */

/** The name the fold's processor registers under, and the stage builds its node by. */
export const SURROUND_FOLD_PROCESSOR = "surround-fold";

/** The center's and each surround's gain into its side: -3 dB, as Web Audio's own fold of 5.1 gives them. */
export const SURROUND_FOLD_GAIN = Math.SQRT1_2;

/** The channel count the fold folds, 7.1's. */
const SURROUND_CHANNELS = 8;

/**
 * Folds one block of sound into `output`, whose channel count follows the input's. 7.1 sound, in Web Audio's order of
 * L, R, C, LFE, and then two surround pairs, each left then right, folds into stereo in channels 0 and 1: the center
 * into both sides and each surround into its own, all at -3 dB, with the LFE dropped, as Web Audio's 5.1 fold drops it,
 * and the other channels silent. Since both pairs run left then right, it doesn't matter which pair is side and which
 * back. Any other channel count passes on as it is.
 */
export function foldSurround(input: readonly Float32Array[], output: readonly Float32Array[]): void {
  if (input.length === SURROUND_CHANNELS && output.length >= 2) {
    const [left, right, center, , firstLeft, firstRight, secondLeft, secondRight] = input as [
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array
    ];
    const outLeft = output[0]!;
    const outRight = output[1]!;
    for (let i = 0; i < outLeft.length; i++) {
      const centerShare = SURROUND_FOLD_GAIN * center[i]!;
      outLeft[i] = left[i]! + centerShare + SURROUND_FOLD_GAIN * (firstLeft[i]! + secondLeft[i]!);
      outRight[i] = right[i]! + centerShare + SURROUND_FOLD_GAIN * (firstRight[i]! + secondRight[i]!);
    }
    for (let channel = 2; channel < output.length; channel++) {
      output[channel]!.fill(0);
    }
    return;
  }
  for (let channel = 0; channel < output.length; channel++) {
    const from = input[channel];
    if (from) {
      output[channel]!.set(from);
    } else {
      output[channel]!.fill(0);
    }
  }
}

import { describe, expect, it } from "vitest";
import { foldSurround, SURROUND_FOLD_GAIN } from "../playback/surroundFold";

const BLOCK = 4;

/** A block whose every channel holds its own steady value, so each channel's share of the output can be read back. */
function block(values: readonly number[]): Float32Array[] {
  return values.map((value) => new Float32Array(BLOCK).fill(value));
}

/** An output block as Web Audio hands one to a worklet: as many channels as the input, holding stale samples. */
function outputFor(input: readonly Float32Array[]): Float32Array[] {
  return input.map(() => new Float32Array(BLOCK).fill(9));
}

const read = (channels: readonly Float32Array[]) => channels.map((channel) => Array.from(channel));

describe("foldSurround", () => {
  it("folds 7.1 into stereo with its center and both surround pairs at -3 dB on their sides, dropping the LFE", () => {
    // L, R, C, LFE, then two surround pairs, each left then right.
    const input = block([1, 2, 4, 100, 8, 16, 32, 64]);
    const output = outputFor(input);
    foldSurround(input, output);

    const k = SURROUND_FOLD_GAIN;
    // Web Audio's own 5.1 fold's gain for the center and surrounds.
    expect(k).toBeCloseTo(0.7071, 4);
    const left = 1 + k * (4 + 8 + 32);
    const right = 2 + k * (4 + 16 + 64);
    const [first, second, ...rest] = read(output);
    first!.forEach((sample) => expect(sample).toBeCloseTo(left, 5));
    second!.forEach((sample) => expect(sample).toBeCloseTo(right, 5));
    // The rest is silent, so the chain's own fold, which keeps the first two of 8 channels, keeps just the fold.
    expect(rest).toEqual(Array.from({ length: 6 }, () => [0, 0, 0, 0]));
  });

  it("passes mono, stereo, and 5.1 on unchanged, for Web Audio's own fold, block by block as one video's sound follows another's", () => {
    for (const values of [[0.5], [0.25, -0.75], [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]]) {
      const input = block(values);
      const output = outputFor(input);
      foldSurround(input, output);
      expect(read(output), `${values.length} channels`).toEqual(read(input));
    }

    // A 7.1 block after them still folds.
    const surround = block([1, 1, 1, 1, 1, 1, 1, 1]);
    const folded = outputFor(surround);
    foldSurround(surround, folded);
    expect(folded[0]![0]).toBeCloseTo(1 + 3 * SURROUND_FOLD_GAIN, 5);
  });
});

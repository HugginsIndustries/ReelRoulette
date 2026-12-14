/**
 * The fold's `AudioWorklet` module, which Vite bundles on its own for `audioWorklet.addModule`: it runs in the audio
 * thread's worklet scope, not the page's, so it holds nothing but the processor.
 */
import { foldSurround, SURROUND_FOLD_PROCESSOR } from "./surroundFold";

// The worklet scope's own globals, which TypeScript's DOM library doesn't declare.
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/**
 * Folds each block into its output, which, with one input, one output, and no output channel count given, takes the
 * input's channel count block by block, in the Web Audio spec and in Gecko, Blink, and WebKit.
 */
class SurroundFoldProcessor extends AudioWorkletProcessor {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    foldSurround(inputs[0] ?? [], outputs[0] ?? []);
    return true;
  }
}

registerProcessor(SURROUND_FOLD_PROCESSOR, SurroundFoldProcessor);

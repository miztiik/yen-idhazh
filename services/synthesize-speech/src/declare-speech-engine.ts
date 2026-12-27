/** What does every speech engine do, whatever graphs its model ships? */
import type { SpeechChunk } from "./encode-phonemes";

export type SpeechEngine = {
  synthesize(input: { voice: string; chunk: SpeechChunk; speed: number; seed: number }): Promise<Float32Array>;
  release(): Promise<void>;
};

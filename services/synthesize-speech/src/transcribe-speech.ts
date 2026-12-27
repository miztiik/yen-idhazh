/** Which words does a speech recogniser hear in 16 kHz audio? */
import { env, pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { cutAtPauses } from "./cut-at-pauses";

// Whisper reads 16 kHz audio in 30 s windows; parts are cut inside pauses, so no window's edge splits a word.
const SAMPLE_RATE = 16000;
const PART_SECONDS = 28;
const PAUSE_SEARCH_SECONDS = 8;

export type Transcriber = { transcribe(samples: Float32Array): Promise<string>; release(): Promise<void> };

export async function loadTranscriber(input: {
  model: string; revision: string; dtype: "fp32" | "q8"; cacheDir: string;
}): Promise<Transcriber> {
  env.cacheDir = input.cacheDir;
  const recognise = await pipeline("automatic-speech-recognition", input.model, {
    revision: input.revision, dtype: input.dtype, device: "cpu",
  }) as AutomaticSpeechRecognitionPipeline;
  return {
    async transcribe(samples) {
      const heard: string[] = [];
      for (const part of cutAtPauses(samples, SAMPLE_RATE, PART_SECONDS, PAUSE_SEARCH_SECONDS)) {
        const result = await recognise(part);
        heard.push((Array.isArray(result) ? result.map(entry => entry.text).join(" ") : result.text).trim());
      }
      return heard.filter(Boolean).join(" ");
    },
    release: async () => {
      await recognise.dispose();
    },
  };
}

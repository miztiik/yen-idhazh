/** Which words does a speech recogniser hear in 16 kHz audio? */
import { env, pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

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
      // Recordings longer than the model's 30 s window are read in overlapping windows.
      const result = await recognise(samples, { chunk_length_s: 30, stride_length_s: 5 });
      return (Array.isArray(result) ? result.map(part => part.text).join(" ") : result.text).trim();
    },
    release: async () => {
      await recognise.dispose();
    },
  };
}

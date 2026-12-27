/** How natural does a trained judge predict 16 kHz speech sounds, on a 1 to 5 scale? */
import { InferenceSession, Tensor } from "onnxruntime-node";

// The UTMOS graph reads 16 kHz mono and has no resampler of its own.
export const NATURALNESS_SAMPLE_RATE = 16000;

export type NaturalnessRater = { rate(samples: Float32Array): Promise<number>; release(): Promise<void> };

export async function loadNaturalnessRater(input: {
  path: string; maxSeconds: number; options: InferenceSession.SessionOptions;
}): Promise<NaturalnessRater> {
  const session = await InferenceSession.create(input.path, input.options);
  return {
    async rate(samples) {
      const clip = samples.slice(0, input.maxSeconds * NATURALNESS_SAMPLE_RATE);
      const { mos } = await session.run({ wave: new Tensor("float32", clip, [1, clip.length]) });
      return (mos!.data as Float32Array)[0]!;
    },
    release: () => session.release(),
  };
}

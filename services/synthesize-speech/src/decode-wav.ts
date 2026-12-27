/** Which mono float samples does a WAV file hold, at the rate the reader needs? */
import { WaveFile } from "wavefile";

export function decodeWav(bytes: Uint8Array, sampleRate?: number): { samples: Float32Array; sampleRate: number } {
  const wav = new WaveFile(bytes);
  const format = wav.fmt as { numChannels: number; sampleRate: number };
  if (format.numChannels !== 1) throw new Error("Only mono audio can be assessed");
  wav.toBitDepth("32f");
  if (sampleRate && sampleRate !== format.sampleRate) wav.toSampleRate(sampleRate);
  return {
    samples: Float32Array.from(wav.getSamples(false, Float32Array)),
    sampleRate: (wav.fmt as { sampleRate: number }).sampleRate,
  };
}

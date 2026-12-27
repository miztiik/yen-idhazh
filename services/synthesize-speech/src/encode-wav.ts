/** How is a waveform written as 16-bit mono WAV? */
import { WaveFile } from "wavefile";

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const pcm = Int16Array.from(samples, value => Math.round(Math.max(-1, Math.min(1, value)) * 32767));
  const wav = new WaveFile();
  wav.fromScratch(1, sampleRate, "16", pcm);
  return wav.toBuffer();
}

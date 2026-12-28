/** How do the clips become one listening file, and where does each one start in it? */
import { decodeWav } from "@idhazh/synthesize-speech/decode-wav";
import { encodeWav } from "@idhazh/synthesize-speech/encode-wav";

export function joinClips(recordings: Uint8Array[], gapSeconds: number): { wav: Uint8Array; starts: number[] } {
  if (!recordings.length) throw new Error("No clip to join");
  const rate = decodeWav(recordings[0]!).sampleRate;
  const gap = new Float32Array(Math.round(gapSeconds * rate));
  const parts: Float32Array[] = [];
  const starts: number[] = [];
  let length = 0;
  for (const recording of recordings) {
    if (parts.length) {
      parts.push(gap);
      length += gap.length;
    }
    starts.push(length / rate);
    const { samples } = decodeWav(recording, rate);
    parts.push(samples);
    length += samples.length;
  }
  const joined = new Float32Array(length);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return { wav: encodeWav(joined, rate), starts };
}

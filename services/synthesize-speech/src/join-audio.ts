/** How do sentence clips become one recording at the voice's level? */
import type { SentenceJoin } from "./declare-model-registry";

// The mesm-tts authors' joining rule: 10 ms frames, speech is any frame within 35 dB of the loudest one.
const FRAME_S = 0.01;
const SPEECH_RANGE_DB = 35;
const KNEE = 0.9;

function findSpeech(samples: Float32Array, frame: number): [number, number] {
  const count = Math.floor(samples.length / frame);
  if (count === 0) return [0, samples.length];
  const levels = Array.from({ length: count }, (_, i) => {
    let square = 0;
    for (let j = i * frame; j < (i + 1) * frame; j++) square += samples[j]! ** 2;
    return 10 * Math.log10(square / frame + 1e-12);
  });
  const floor = Math.max(...levels) - SPEECH_RANGE_DB;
  const first = levels.findIndex(level => level > floor);
  let last = count - 1;
  while (last > first && levels[last]! <= floor) last--;
  return [first * frame, (last + 1) * frame];
}

function fade(samples: Float32Array, from: number, length: number, rising: boolean) {
  for (let i = 0; i < length && from + i < samples.length; i++) {
    const share = length > 1 ? i / (length - 1) : 1;
    samples[from + i]! *= rising ? share : 1 - share;
  }
}

function concatenate(parts: Float32Array[]): Float32Array {
  const joined = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** Sentences after the first keep a short lead-in; all but the last keep only part of their trailing silence. */
export function joinSentences(parts: Float32Array[], sampleRate: number, join?: SentenceJoin): Float32Array {
  if (!join || join.gap_scale === 1) return concatenate(parts);
  const frame = Math.round(sampleRate * FRAME_S);
  const lead = Math.round(join.lead_keep_s * sampleRate);
  return concatenate(parts.map((part, i) => {
    let samples = part.slice();
    const [start] = findSpeech(samples, frame);
    if (i > 0 && start > lead) {
      samples = samples.slice(start - lead);
      fade(samples, 0, frame, true);
    }
    const [, end] = findSpeech(samples, frame);
    const keep = Math.floor((samples.length - end) * join.gap_scale);
    if (i < parts.length - 1 && keep < samples.length - end) {
      samples = samples.slice(0, end + keep);
      fade(samples, Math.max(0, samples.length - frame), frame, false);
    }
    return samples;
  }));
}

/** The voice's gain, then a soft knee above 0.9 so a loud peak never clips. */
export function applyGain(samples: Float32Array, gainDb: number): Float32Array {
  const gain = 10 ** (gainDb / 20);
  return samples.map(value => {
    const scaled = value * gain;
    const size = Math.abs(scaled);
    return size <= KNEE ? scaled : Math.sign(scaled) * (KNEE + (1 - KNEE) * Math.tanh((size - KNEE) / (1 - KNEE)));
  });
}

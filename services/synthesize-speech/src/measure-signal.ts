/** What can the waveform alone say about a recording: its length, level, clipping and pauses? */

export type SignalMetrics = {
  duration_s: number;
  peak_dbfs: number;
  rms_dbfs: number;
  clipped_share: number;
  silence_share: number;
  longest_pause_s: number;
};

const FRAME_S = 0.01;
const FULL_SCALE = 0.999;
// Digital silence has no decibel value, so it reads as this floor.
const FLOOR_DBFS = -120;

const decibels = (amplitude: number) => Math.max(FLOOR_DBFS, 20 * Math.log10(amplitude || 0));

export function measureSignal(samples: Float32Array, sampleRate: number, silenceDbfs: number): SignalMetrics {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_S));
  let peak = 0;
  let square = 0;
  let clipped = 0;
  const silent: boolean[] = [];
  let frameSquare = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i]!;
    if (!Number.isFinite(value)) throw new Error("The model produced a non-finite sample");
    const size = Math.abs(value);
    peak = Math.max(peak, size);
    square += value * value;
    frameSquare += value * value;
    if (size >= FULL_SCALE) clipped++;
    if ((i + 1) % frame === 0 || i === samples.length - 1) {
      silent.push(decibels(Math.sqrt(frameSquare / (i % frame + 1))) < silenceDbfs);
      frameSquare = 0;
    }
  }
  // Pauses count only between the first and the last sound.
  const first = silent.indexOf(false);
  const last = silent.lastIndexOf(false);
  let longest = 0;
  let run = 0;
  for (let i = first; i >= 0 && i <= last; i++) {
    run = silent[i] ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return {
    duration_s: samples.length / sampleRate,
    peak_dbfs: decibels(peak),
    rms_dbfs: decibels(Math.sqrt(square / Math.max(1, samples.length))),
    clipped_share: clipped / Math.max(1, samples.length),
    silence_share: silent.filter(Boolean).length / Math.max(1, silent.length),
    longest_pause_s: (longest * frame) / sampleRate,
  };
}

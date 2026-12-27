/** Do joining, levelling and measuring treat a waveform the way the report says? */
import { expect, test } from "bun:test";
import { applyGain, joinSentences } from "../src/join-audio";
import { measureSignal } from "../src/measure-signal";

const RATE = 1000;
const tone = (seconds: number) => Float32Array.from({ length: seconds * RATE }, (_, i) => 0.5 * Math.sin(i));
const silence = (seconds: number) => new Float32Array(seconds * RATE);
const concat = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap(part => [...part]));

test("a loud voice gain never passes full scale", () => {
  const levelled = applyGain(Float32Array.of(0.1, -0.9, 1), 12);
  expect(Math.max(...levelled.map(Math.abs))).toBeLessThanOrEqual(1);
  expect(applyGain(Float32Array.of(0.1), 0)[0]).toBeCloseTo(0.1);
});

test("joining keeps half of the silence between sentences and all of the last one's", () => {
  const sentence = concat(tone(1), silence(1));
  const joined = joinSentences([sentence, sentence], RATE, { gap_scale: 0.5, lead_keep_s: 0.02 });
  expect(joined.length).toBe(sentence.length * 2 - RATE / 2);
});

test("measuring finds the pause, the clipping and a broken sample", () => {
  const signal = measureSignal(concat(tone(1), silence(1), new Float32Array(RATE).fill(1)), RATE, -50);
  expect(signal.longest_pause_s).toBeCloseTo(1, 1);
  expect(signal.clipped_share).toBeCloseTo(1 / 3, 2);
  expect(signal.peak_dbfs).toBeCloseTo(0, 5);
  expect(() => measureSignal(Float32Array.of(Number.NaN), RATE, -50)).toThrow("non-finite");
});

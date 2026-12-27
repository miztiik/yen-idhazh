/** Are words compared by their sound, and does the verdict name each limit a recording breaks? */
import { beforeAll, expect, test } from "bun:test";
import { compareSounds, containsSounds, listSounds } from "../src/compare-transcript";
import { cutAtPauses } from "../src/cut-at-pauses";
import { judgeSpeech } from "../src/judge-speech-quality";
import { loadSpeechConfig } from "../src/load-speech-config";
import { loadPhonemizer } from "../src/phonemize-text";
import type { Phonemizer } from "../src/phonemize-text";

let phonemize: Phonemizer;
beforeAll(async () => {
  phonemize = await loadPhonemizer("gb");
});
const sounds = (text: string) => listSounds(phonemize, text);
const compare = (text: string, heard: string) => compareSounds(sounds(text), sounds(heard));

test("number style and spelling are not errors, and a dropped word is", () => {
  expect(compare("Shares fell 80% in 2025.", "shares fell eighty percent in twenty twenty five").word_error_rate).toBe(0);
  expect(compare("The colour changed.", "the color changed").word_error_rate).toBe(0);
  const dropped = compare("Pethokoukis disagreed.", "disagreed");
  expect(dropped.word_error_rate).toBeGreaterThan(0);
  expect(dropped.misheard_words).toEqual(["Pethokoukis"]);
});

test("a spoken form is found however the recogniser writes it, and a wrong reading is not", () => {
  const written = sounds("The fund raised EUR 12.5bn.");
  expect(containsSounds(written, sounds("twelve point five billion euros"))).toBe(true);
  const misread = sounds("The settlement was 8.75 bps.");
  expect(containsSounds(misread, sounds("eight point seven five million pounds"))).toBe(false);
  const spelled = (text: string) => listSounds(phonemize, text, { spellInitialisms: true });
  expect(containsSounds(spelled("Guidance for Q3 FY26."), spelled("Q three F Y twenty six"))).toBe(true);
});

test("a long recording is cut inside its pause, so no part passes the recogniser's window", () => {
  const rate = 1000;
  const audio = Float32Array.from({ length: 50 * rate }, (_, i) => (i >= 24 * rate && i < 25 * rate ? 0 : Math.sin(i)));
  const [first, second, ...rest] = cutAtPauses(audio, rate, 28, 8);
  expect(rest).toHaveLength(0);
  expect(first!.length / rate).toBeGreaterThanOrEqual(24);
  expect(first!.length / rate).toBeLessThan(25);
  expect(first!.length + second!.length).toBe(audio.length);
});

test("a recording past a limit is sent for review with the reason", async () => {
  const { settings } = await loadSpeechConfig();
  const clean = { word_error_rate: 0, naturalness: 4.4, words_per_minute: 160, clipped_share: 0, longest_pause_s: 0.5 };
  expect(judgeSpeech(settings.assessment.thresholds, clean).verdict).toBe("pass");
  const rushed = judgeSpeech(settings.assessment.thresholds, { ...clean, words_per_minute: 300 });
  expect(rushed).toEqual({ verdict: "review", reasons: [expect.stringContaining("300 words a minute")] });
});

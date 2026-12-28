/** How many of the text's words did a recogniser hear, compared by how they sound? */
import { diffArrays } from "diff";
import { distance } from "fastest-levenshtein";
import type { Phonemizer } from "./phonemize-text";

export type Sound = { sound: string; word: string };

// Stress and length marks and punctuation never change which word was said.
const IGNORED = /[\u02c8\u02cc\u02d0;:,.!?\u2014\u2026"()\u201c\u201d]/g;
// Codes a recogniser writes for words a newsreader says, fixed by ISO 4217 and newsroom shorthand.
const SPOKEN_CODES: Record<string, string> = { usd: "dollars", gbp: "pounds", eur: "euros", bn: "billion", tn: "trillion" };
const CODE = /(?<![a-z])(usd|gbp|eur|bn|tn)(?![a-z])/gi;
const INITIALISM = /\b[A-Z0-9]*[A-Z][A-Z0-9]*\b/g;

/** The text as the sounds a reader would make, each with the word it came from. */
export function listSounds(phonemize: Phonemizer, text: string, { spellInitialisms = false } = {}): Sound[] {
  let written = text.replace(CODE, code => ` ${SPOKEN_CODES[code.toLowerCase()]!} `);
  // Spelled letter by letter, "FY26" and "F Y twenty six" make the same sounds.
  if (spellInitialisms) written = written.replace(INITIALISM, word => word.replace(/[A-Z]/g, " $& ").replace(/\s+/g, " ").trim());
  return phonemize(written).tokens.flatMap(token => token.phonemes.replace(IGNORED, "").split(/\s+/)
    // The article "a" and the letter A are the same sound said weakly or strongly.
    .filter(Boolean).map(sound => ({ sound: sound === "\u0250" ? "A" : sound, word: token.text })));
}

// Each distinct sound becomes one private-use character, so a character edit distance counts words.
function countEdits(reference: string[], heard: string[]): number {
  const codes = new Map<string, string>();
  const encode = (sounds: string[]) => sounds.map(sound => {
    let code = codes.get(sound);
    if (!code) codes.set(sound, code = String.fromCharCode(0xe000 + codes.size));
    return code;
  }).join("");
  return distance(encode(reference), encode(heard));
}

export function compareSounds(reference: Sound[], heard: Sound[]) {
  const expected = reference.map(entry => entry.sound);
  const found = heard.map(entry => entry.sound);
  const misheard: string[] = [];
  let at = 0;
  for (const part of diffArrays(expected, found)) {
    if (part.added) continue;
    if (part.removed) misheard.push(...reference.slice(at, at + part.value.length).map(entry => entry.word));
    at += part.value.length;
  }
  return { word_error_rate: countEdits(expected, found) / Math.max(1, expected.length), misheard_words: [...new Set(misheard)] };
}

/** Whether every expected sound was heard. Order is free: a recogniser writes "EUR 12" for "twelve euros". */
export function containsSounds(heard: Sound[], expected: Sound[]): boolean {
  const remaining = heard.map(entry => entry.sound);
  return expected.every(({ sound }) => {
    const at = remaining.indexOf(sound);
    if (at >= 0) remaining.splice(at, 1);
    return at >= 0;
  });
}

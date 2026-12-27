/** What makes one article's text not worth putting in front of a classifier? */
import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { ReferenceQualityFlag } from "./declare-reference-rows";
import { foldCase, splitLines, splitWords, trimText } from "./split-article-text";

export type TextLimits = Readonly<{
  words_min: number; short_line_words: number; link_dump_ratio: number; promo_hits: number;
  sentence_words_min: number; fragment_ratio_min: number; near_duplicate_jaccard: number;
}>;

// Phrases a newsletter platform serves when the post sells something; one hit is weak, several are not.
const PROMOTIONS = [
  "subscribe now", "upgrade to paid", "paid subscriber", "become a paid", "free trial", "enroll now", "buy now",
  "discount code", "limited time offer", "sign up for our", "start your free", "cancel anytime", "best price",
  "early bird",
];
// A post whose article is in a player. Matched on the opening only, so a passing mention is not a blurb.
const PLAYER = /(?<![\p{L}\p{N}_])(?:in this (?:video|episode)|watch the (?:video|full)|subscribe to (?:my|our) channel|link in (?:the )?(?:bio|description)|listen to (?:this|the) episode|full episode on)(?![\p{L}\p{N}_])/iu;
const SKETCH_WIDTH = 64;
const SHINGLE_WORDS = 5;

export function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{Nl}\p{No}]+/gu) ?? [];
}

/** The smallest hashes of every five-word phrase: a minhash sketch of the text. */
export function sketchText(text: string): ReadonlySet<string> {
  const words = wordsOf(text);
  const hashes = new Set<string>();
  const encoder = new TextEncoder();
  for (let index = 0; index + SHINGLE_WORDS <= words.length; index += 1) {
    const phrase = words.slice(index, index + SHINGLE_WORDS).join(" ");
    hashes.add(bytesToHex(blake2b(encoder.encode(phrase), { dkLen: 8 })));
  }
  return new Set([...hashes].sort().slice(0, SKETCH_WIDTH));
}

/** Every text that shares most of its phrases with another, found through an inverted index. */
export function nearDuplicates(sketches: ReadonlyMap<string, ReadonlySet<string>>, jaccardMin: number): Set<string> {
  const buckets = new Map<string, string[]>();
  for (const [key, sketch] of sketches) {
    for (const value of sketch) buckets.set(value, [...buckets.get(value) ?? [], key]);
  }
  const compared = new Set<string>();
  const found = new Set<string>();
  for (const holders of buckets.values()) {
    if (holders.length < 2 || holders.length > 50) continue;
    holders.forEach((left, index) => {
      for (const right of holders.slice(index + 1)) {
        const pair = left < right ? `${left} ${right}` : `${right} ${left}`;
        if (compared.has(pair)) continue;
        compared.add(pair);
        const first = sketches.get(left)!;
        const second = sketches.get(right)!;
        const shared = [...first].filter(value => second.has(value)).length;
        if (first.size && second.size && shared / (first.size + second.size - shared) >= jaccardMin) {
          found.add(left);
          found.add(right);
        }
      }
    });
  }
  return found;
}

export function flagsOf(text: string, limits: TextLimits): ReferenceQualityFlag[] {
  const raised = new Set<ReferenceQualityFlag>();
  const lines = splitLines(text).map(trimText).filter(line => line !== "");
  if (wordsOf(text).length < limits.words_min) raised.add("short");
  const short = lines.filter(line => splitWords(line).length < limits.short_line_words).length;
  if (lines.length >= 5 && short / lines.length >= limits.link_dump_ratio) raised.add("fragmented");
  const folded = foldCase(text);
  if (PROMOTIONS.filter(phrase => folded.includes(phrase)).length >= limits.promo_hits) raised.add("promotional");
  if (PLAYER.test([...text].slice(0, 800).join(""))) raised.add("video_or_podcast");
  const prose = lines.filter(line => splitWords(line).length >= limits.sentence_words_min).length;
  if (prose === 0) raised.add("no_sentence");
  else if (lines.length >= 8 && prose / lines.length < limits.fragment_ratio_min) raised.add("fragmented");
  return [...raised].sort();
}

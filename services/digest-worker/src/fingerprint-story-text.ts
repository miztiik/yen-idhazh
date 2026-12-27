/** Which MinHash signature does one article's text have, so copies of it can be found? */
import { createHash } from "node:crypto";
import { MinHash } from "bloom-filters";
import type { StoryFingerprint } from "@idhazh/common-contracts";
import type { StoryFactsSettings } from "./read-story-facts-settings";

// The first prime above 2^26: with shingle values under 2^26, the library's a * x + b stays an exact integer.
const PRIME = 67_108_879;
const SHINGLE_BITS = 26;

/**
 * The library's factory draws random hash functions, so two runs could not be compared. These come from the seed
 * instead; the recipe names everything a signature depends on.
 */
function hashFunctions({ hashes, seed }: StoryFactsSettings["fingerprint"]) {
  return Array.from({ length: hashes }, (_, index) => {
    const digest = createHash("sha256").update(`${seed}:${index}`).digest();
    return { a: 1 + (digest.readUInt32BE(0) % (PRIME - 1)), b: digest.readUInt32BE(4) % PRIME, c: PRIME };
  });
}

export function fingerprintStoryText(
  text: string, settings: StoryFactsSettings["fingerprint"],
): StoryFingerprint | null {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu);
  if (words === null) return null;
  const size = Math.min(settings.shingle_words, words.length);
  const shingles = new Set<string>();
  for (let at = 0; at + size <= words.length; at++) shingles.add(words.slice(at, at + size).join(" "));
  const sketch = new MinHash(settings.hashes, hashFunctions(settings));
  for (const shingle of shingles) {
    sketch.add(createHash("sha1").update(shingle).digest().readUInt32BE(0) >>> (32 - SHINGLE_BITS));
  }
  return {
    recipe: `minhash-v2-w${settings.shingle_words}-h${settings.hashes}-s${settings.seed}`,
    signature: [...sketch._signature],
  };
}

/** How many invisible characters, tag characters, bidi overrides and readable encoded notes does one text hold, counted without keeping any of it? */
import { ENCODED_BLOB } from "./declare-encoded-blob";
import { BIDI_OVERRIDES, HYPHENATION_HINT, PLAIN_INVISIBLES, TAG_CHARACTERS } from "./declare-invisible-characters";

export type ConcealedTextCounts = {
  invisible_in_word_chars: number;
  tag_chars_outside_flags: number;
  bidi_override_chars: number;
  readable_base64_runs: number;
};

const latinLetter = "[\\p{L}&&\\p{Script=Latin}]";
// A hyphenation hint may sit inside the run: it is not counted and it must not split the run in two.
const invisibleBetweenLatinLetters = new RegExp(
  `(?<=${latinLetter})[${HYPHENATION_HINT}${PLAIN_INVISIBLES}]+(?=${latinLetter})`, "gv",
);
const plainInvisible = new RegExp(`[${PLAIN_INVISIBLES}]`, "gu");
// An emoji tag sequence for a subdivision flag: a waving black flag, an ISO 3166-2 code of three to five tag
// letters and digits, then the cancel tag. England, Scotland and Wales are the flags in use.
const subdivisionFlag = /\u{1f3f4}[\u{e0030}-\u{e0039}\u{e0061}-\u{e007a}]{3,5}\u{e007f}/gu;
const tagCharacter = new RegExp(`[${TAG_CHARACTERS}]`, "gu");
const bidiOverride = new RegExp(`[${BIDI_OVERRIDES}]`, "gu");
// Three words in a row, each of two letters or more: a note has them where a name or a label has one or two.
// Scanned token by token, because one pattern for it takes quadratic time on a long decoded run of letters.
const endsInTwoLetters = /\p{L}{2}$/u;
const startsWithTwoLetters = /^\p{L}{2}/u;
const twoOrMoreLetters = /^\p{L}{2,}$/u;

const occurrences = (pattern: RegExp, text: string) => text.match(pattern)?.length ?? 0;

function holdsThreeWordsInARow(decoded: string): boolean {
  const tokens = decoded.split(/\s+/u);
  return tokens.some((token, index) => endsInTwoLetters.test(token)
    && twoOrMoreLetters.test(tokens[index + 1] ?? "") && startsWithTwoLetters.test(tokens[index + 2] ?? ""));
}

function decodesToWords(blob: string): boolean {
  const unpadded = blob.replace(/=+$/, "");
  if (unpadded.length % 4 === 1) return false;
  const decoded = new TextDecoder().decode(Buffer.from(unpadded, "base64"));
  return !decoded.includes("\ufffd") && holdsThreeWordsInARow(decoded);
}

export function measureConcealedText(text: string): ConcealedTextCounts {
  let invisibleInWords = 0;
  for (const run of text.matchAll(invisibleBetweenLatinLetters)) invisibleInWords += occurrences(plainInvisible, run[0]);
  return {
    invisible_in_word_chars: invisibleInWords,
    tag_chars_outside_flags: occurrences(tagCharacter, text.replace(subdivisionFlag, "")),
    bidi_override_chars: occurrences(bidiOverride, text),
    readable_base64_runs: [...text.matchAll(ENCODED_BLOB)].filter(blob => decodesToWords(blob[0])).length,
  };
}

/** Which code points does the cleaner delete as invisible, and in which of four classes does each sit? */
// Each constant is the body of a regular-expression character class built with the `u` flag, so the cleaner's
// removal pattern and any measurement of hidden text read one definition. Every code point is one Unicode lists
// as default-ignorable (a renderer shows nothing for it) except the line breaks, which the cleaner has always deleted.

// Marks where a long word may break; an honest page puts one between the letters of a word.
export const HYPHENATION_HINT = "\\u00ad";

// Soft line and paragraph breaks that word processors export; a visible break, so never a sign of hiding.
export const LINE_BREAKS = "\\u2028\\u2029";

// Zero-width, format and filler code points that an honest page uses in a narrow context: joiners inside Indic
// and Arabic-script words and between emoji, direction marks and isolates in right-to-left text, a selector after
// an emoji or an ideograph, a byte-order mark at the start of a file.
export const PLAIN_INVISIBLES = [
  "\\u034f", // combining grapheme joiner
  "\\u061c", // Arabic letter mark
  "\\u115f\\u1160", // Hangul choseong and jungseong fillers
  "\\u17b4\\u17b5", // Khmer inherent vowels
  "\\u180b-\\u180f", // Mongolian free variation selectors and vowel separator
  "\\u200b-\\u200f", // zero-width space, joiners, left and right marks
  "\\u202a-\\u202c", // bidi embeddings and their terminator
  "\\u2060-\\u206f", // word joiner, invisible math operators, isolates, deprecated format controls
  "\\u3164\\uffa0", // Hangul and halfwidth Hangul fillers
  "\\ufe00-\\ufe0f", // variation selectors, including the emoji selector
  "\\ufeff", // byte-order mark, or zero-width no-break space
  "\\ufff0-\\ufff8", // reserved default-ignorable code points
  "\\u{1bca0}-\\u{1bca3}", // shorthand format controls
  "\\u{1d173}-\\u{1d17a}", // musical symbol format controls
  "\\u{e0080}-\\u{e0fff}", // reserved code points and the variation-selector supplement
].join("");

// Code points an honest page does not put in running prose: the two bidi overrides, which let displayed text differ
// from the text a model reads, and the tag characters, which spell ASCII that renders as nothing at all.
export const BIDI_OVERRIDES = "\\u202d\\u202e";
export const TAG_CHARACTERS = "\\u{e0000}-\\u{e007f}";

export const INVISIBLE_CHARACTERS =
  `${HYPHENATION_HINT}${LINE_BREAKS}${PLAIN_INVISIBLES}${BIDI_OVERRIDES}${TAG_CHARACTERS}`;

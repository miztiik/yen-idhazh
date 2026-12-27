/** How does a person ask what is wrong with the text of a finished extraction? */
import { parseArgs } from "node:util";
import { asNumber, fromHere, runFromCommandLine } from "./run-from-command-line";

const text = { type: "string" } as const;
const { values } = parseArgs({
  options: {
    extraction: text, "words-min": text, "short-line-words": text, "link-dump-ratio": text, "promo-hits": text,
    "sentence-words-min": text, "fragment-ratio-min": text, "near-duplicate-jaccard": text, examples: text,
  },
});

await runFromCommandLine({
  verb: "scan",
  extraction: fromHere(values.extraction),
  words_min: asNumber(values["words-min"]),
  short_line_words: asNumber(values["short-line-words"]),
  link_dump_ratio: asNumber(values["link-dump-ratio"]),
  promo_hits: asNumber(values["promo-hits"]),
  sentence_words_min: asNumber(values["sentence-words-min"]),
  fragment_ratio_min: asNumber(values["fragment-ratio-min"]),
  near_duplicate_jaccard: asNumber(values["near-duplicate-jaccard"]),
  examples: asNumber(values.examples),
});

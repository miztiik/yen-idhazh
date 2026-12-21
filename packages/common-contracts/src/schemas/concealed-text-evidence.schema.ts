/** Which bounded counts describe the hidden-text marks of a title and a body without retaining any of their text? */
import { z } from "zod";
import { CountSchema } from "./primitives";

export const ConcealedTextCountsSchema = z.strictObject({
  invisible_in_word_chars: CountSchema.describe("Invisible characters between two Latin letters, hyphenation hints excluded."),
  tag_chars_outside_flags: CountSchema.describe("Unicode tag characters outside the flag emoji of England, Scotland and Wales."),
  bidi_override_chars: CountSchema.describe("Bidirectional override characters."),
  readable_base64_runs: CountSchema.describe("Encoded runs of forty or more characters that decode to three words in a row."),
});
export type ConcealedTextCounts = z.infer<typeof ConcealedTextCountsSchema>;

export const ArticleConcealedTextEvidenceSchema = z.strictObject({
  title: ConcealedTextCountsSchema.describe("The title the worker receives: the feed's own when it has one, else the page's."),
  body: ConcealedTextCountsSchema.describe("The page's text outside scripts and styles, and the text the extractor takes from attributes."),
});
export type ArticleConcealedTextEvidence = z.infer<typeof ArticleConcealedTextEvidenceSchema>;

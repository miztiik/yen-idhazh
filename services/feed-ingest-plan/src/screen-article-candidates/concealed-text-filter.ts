/** Does this measured article hide text from readers in a way the configured limits refuse? */
import type {
  ArticleConcealedTextEvidence, CandidateRejectionRecord, ConcealedTextCounts, FeedIngestConfig, RejectionDetails,
} from "@idhazh/common-contracts";

export function excludeConcealedText(
  evidence: ArticleConcealedTextEvidence | undefined, config: FeedIngestConfig["concealed_text"],
): (Pick<CandidateRejectionRecord, "drop_reason"> & { details: Partial<RejectionDetails> }) | null {
  if (evidence === undefined || !config.enabled) return null;
  const refused = (counts: ConcealedTextCounts) =>
    counts.invisible_in_word_chars >= config.refuse_at_invisible_in_word_chars
    || counts.tag_chars_outside_flags >= config.refuse_at_tag_chars_outside_flags
    || counts.bidi_override_chars >= config.refuse_at_bidi_override_chars
    || counts.readable_base64_runs >= config.refuse_at_readable_base64_runs;
  return refused(evidence.title) || refused(evidence.body)
    ? { drop_reason: "CONCEALED_TEXT", details: { concealed_text_evidence: evidence } }
    : null;
}

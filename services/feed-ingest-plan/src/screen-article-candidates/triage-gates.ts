/** Which harvested candidates pass the configured evidence-backed screening gates? */
import { CandidateRejectionRecordSchema, ScreenedCandidateSchema } from "@idhazh/common-contracts";
import type { CandidateRejectionRecord, ScreenedCandidate, RejectionDetails } from "@idhazh/common-contracts";
import { resolvePolicy } from "../config/resolve-policy";
import { findBlockedCategory } from "./category-guard";
import { calculateFreshness } from "./freshness-decay";
import { matchUrlExclusion, urlExclusionMarker } from "../harvest-feeds/url-exclusions";
import { validateScreeningInput } from "./screening-input";
import type { ScreeningInput } from "./screening-input";
import { indexDiscoveredEvidence } from "./discovered-evidence";
import { matchMediaArticle } from "../harvest-feeds/media-filter";
import { excludeArticleContent } from "./content-filters";
import { excludeConcealedText } from "./concealed-text-filter";
import { rejectArticleAge } from "../article-freshness-policy";
import { createSubstanceScorer } from "./score-article-substance";

export type { ScreenedCandidate } from "@idhazh/common-contracts";
export type ScreeningResult = {
  admitted: ScreenedCandidate[];
  rejections: CandidateRejectionRecord[];
};
export type { ScreeningInput, HarvestObservation } from "./screening-input";
export type { FreshnessEvidence } from "./freshness-decay";

export async function screenArticleCandidates(
  input: ScreeningInput,
): Promise<ScreeningResult> {
  const { candidates, observations, discovered, planning, run, exclusions, maxFutureHours } = validateScreeningInput(input);
  const discoveredByUrl = indexDiscoveredEvidence(discovered);
  const admitted: ScreenedCandidate[] = [];
  const rejections: CandidateRejectionRecord[] = [];
  const policy = resolvePolicy(planning);
  const scoreSubstance = createSubstanceScorer(planning.config.curate_articles.substance);
  for (const candidate of candidates) {
    const observation = observations[candidate.candidate_id] ?? null;
    const freshness = calculateFreshness(candidate, discoveredByUrl.get(candidate.url_key), run.now, maxFutureHours, policy);
    const required = policy.triage.min_words;
    const blockedStatus = observation?.http_status != null &&
      planning.config.triage.blocked_http_statuses.includes(observation.http_status);
    let rejection: Pick<CandidateRejectionRecord, "drop_reason"> & { details: Partial<RejectionDetails> } | null = null;
    const blockedUrl = matchUrlExclusion(candidate.canonical_url, planning.config.harvest.url_exclusions);
    const publishedOn = exclusions?.published_on[candidate.url_key];
    const failureCode = exclusions?.settled_failure_codes[candidate.url_key];
    const media = matchMediaArticle(candidate.canonical_url, candidate.canonical_url, [], planning.config);
    const content = excludeArticleContent(observation?.content_evidence, candidate.word_count, planning.config.content_filters);
    const concealed = excludeConcealedText(observation?.concealed_text_evidence, planning.config.concealed_text);
    if (blockedUrl !== undefined) {
      rejection = { drop_reason: "BLOCKED_URL_MARKER", details: {
        matched_url_key: candidate.url_key, matched_url_marker: urlExclusionMarker(blockedUrl),
      } };
    } else if (publishedOn !== undefined) {
      rejection = { drop_reason: "ALREADY_PUBLISHED", details: {
        matched_url_key: exclusions?.matched_published_keys?.[candidate.url_key] ?? candidate.url_key,
        published_on: publishedOn, history_window_days: exclusions!.published_window_days,
      } };
    } else if (failureCode !== undefined) {
      rejection = { drop_reason: "SETTLED_FAILURE", details: {
        matched_url_key: exclusions?.matched_failure_keys?.[candidate.url_key] ?? candidate.url_key, failure_code: failureCode,
      } };
    } else if (exclusions?.selected_by_another_run?.has(candidate.url_key)) {
      rejection = { drop_reason: "SELECTED_BY_ANOTHER_RUN", details: { matched_url_key: candidate.url_key } };
    } else if (observation?.paywall === true || blockedStatus) {
      rejection = { drop_reason: "PAYWALL_OR_BLOCKED", details: { http_status: observation?.http_status ?? null } };
    } else if (findBlockedCategory(candidate.categories, planning.config.harvest.blocked_categories) !== null) {
      rejection = { drop_reason: "CATEGORY_EXCLUDED", details: {} };
    } else if (media !== null) {
      rejection = { drop_reason: "MEDIA_CONTENT", details: media };
    } else if (content !== null) {
      rejection = content;
    } else if (concealed !== null) {
      rejection = concealed;
    } else if (candidate.word_count < required) {
      rejection = { drop_reason: "REJECTED_SCREENING_MIN_WORDS", details: { words_found: candidate.word_count, words_required: required } };
    } else {
      rejection = rejectArticleAge(planning.config, freshness.age_hours);
    }
    if (rejection === null) {
      const { substance_word_count, substance_score } = scoreSubstance(candidate.title, candidate.article_text);
      admitted.push(ScreenedCandidateSchema.parse({
        candidate, policy, freshness: { ...freshness, substance_word_count, substance_score },
        observation, discovered_availability: discovered.availability,
      }));
    } else {
      rejections.push(CandidateRejectionRecordSchema.parse({
        date: run.now.slice(0, 10), traceId: candidate.traceId,
        feed_id: candidate.feed_id, feed_url: candidate.source.feed_url, subject: "article",
        candidate_id: candidate.candidate_id, url_key: candidate.url_key, canonical_url: candidate.canonical_url,
        title: candidate.title, categories: candidate.categories, stage: "screen-article-candidates",
        ...rejection, details: { ...rejection.details, diagnostics: observation?.diagnostics ?? null },
        rejected_at: run.now,
      }));
    }
  }
  return { admitted, rejections };
}

/** Execute bounded bidirectional sequence-pair event verification without silent truncation. */
import {
  BoundedEvidenceQuoteSchema,
  isExactSanitizedSubstring,
  type StoryEventReasonCode,
  type StoryEventRelation,
} from "@idhazh/common-contracts";
import type { EncoderSettings } from "./declare-encoder-contracts";
import {
  VERIFY_STORY_PAIRS_VERSION,
  VerifyStoryPairsResultSchema,
  type VerifiedPairResult,
  type VerifierPreset,
  type VerifierWork,
  type VerifyPairInput,
  type VerifyStoryPairsResult,
} from "./declare-verifier-contracts";
import type { VerifierDirectionScores, VerifierModel } from "./load-verifier-model";

export function emptyVerifierWork(): VerifierWork {
  return { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: 0 };
}

export class VerificationFailure extends Error {
  constructor(readonly work: VerifierWork, cause: unknown) {
    super("Verifier could not complete its admitted work", { cause });
  }
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "from", "this", "said", "were", "have",
  "after", "over", "into", "under", "amid", "their", "its", "are", "was", "has",
  "will", "would", "could", "also", "more", "than", "new", "per",
]);

const EDITION_PATTERN = /\b(?:Q[1-4]|H[12]|FY\s?\d{2,4}|20\d{2}|Round\s+\d+|Part\s+\d+|Phase\s+\d+)\b/gi;
const EXPLICIT_DATE_PATTERN = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+\d{1,2}(?:,\s*20\d{2})?|\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\b|\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi;
const QUANTITY_PATTERN = /\b(?:US\$|EUR|GBP|INR|JPY|AUD|CAD|Rs\.?|\$)\s?\d+(?:\.\d+)?(?:\s*(?:million|billion|trillion|m|bn|k))?|\b\d+(?:\.\d+)?\s*(?:%|percent|MW|GW|kWh|basis\s+points|bps)\b/gi;
const PLACE_HINT_PATTERN = /\b(?:in|at|near|across)\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\b/g;
const PROPER_ACTOR_PATTERN = /\b[A-Z][A-Za-z0-9&.-]{2,}(?:\s+[A-Z][A-Za-z0-9&.-]{1,}){0,3}\b/g;
const ACTION_VERB_PATTERN = /\b(announc\w*|report\w*|releas\w*|earn\w*|sued|sues|suing|lawsuit\w*|fil\w*|arrest\w*|acquir\w*|merg\w*|launch\w*|halt\w*|suspend\w*|rais\w*|cut\w*|hold\w*|held|award\w*|seiz\w*|retir\w*|invest\w*|approv\w*|reject\w*)\b/gi;

function normalizeCleanText(raw: string): string {
  return raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function isBlank(text: string): boolean {
  return /^[\p{White_Space}\u001c-\u001f]*$/u.test(text);
}

function contentTokens(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[a-z0-9]{3,}/g)) {
    const token = match[0]!;
    if (!STOPWORDS.has(token)) found.add(token);
  }
  return found;
}

function extractMatches(text: string, pattern: RegExp): Set<string> {
  const out = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const value = (match[1] ?? match[0])!.trim().toLowerCase().replace(/\s+/g, " ");
    if (value.length >= 2) out.add(value);
  }
  return out;
}

function hasIntersection(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  for (const item of left) {
    if (right.has(item)) return true;
  }
  return false;
}

const NON_SPECIFIC_PROPER_WORDS = new Set([
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december", "jan", "feb", "mar", "apr",
  "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "city", "state", "municipal", "federal", "national", "regional", "european",
  "asian", "global", "local", "officials", "authorities", "delegates", "regulators",
  "company", "firm", "agency", "ministry", "government", "president", "minister",
]);
const MULTI_WORD_PROPER_PATTERN = /\b[A-Z][A-Za-z0-9&.-]{1,}(?:\s+[A-Z][A-Za-z0-9&.-]{1,})+\b/g;
const MID_SENTENCE_PROPER_PATTERN = /(?<=[a-z0-9,;:]\s+)[A-Z][A-Za-z0-9&.-]{2,}\b/g;
const ACRONYM_ACTOR_PATTERN = /\b[A-Z][A-Z0-9]{1,7}\b/g;
const GENERIC_ACRONYMS = new Set(["AM", "PM", "UTC", "GMT", "EST", "PST", "CEO", "CFO", "AI", "IT", "US", "UK", "EU"]);

function hasSpecificSideEvidence(text: string): boolean {
  let hasNamedEntity = false;
  for (const match of text.matchAll(MULTI_WORD_PROPER_PATTERN)) {
    const words = match[0]!.toLowerCase().split(/\s+/);
    if (words.some(word => !NON_SPECIFIC_PROPER_WORDS.has(word))) {
      hasNamedEntity = true;
      break;
    }
  }
  if (!hasNamedEntity) {
    for (const match of text.matchAll(ACRONYM_ACTOR_PATTERN)) {
      if (!GENERIC_ACRONYMS.has(match[0]!)) {
        hasNamedEntity = true;
        break;
      }
    }
  }
  if (!hasNamedEntity) {
    for (const match of text.matchAll(MID_SENTENCE_PROPER_PATTERN)) {
      if (!NON_SPECIFIC_PROPER_WORDS.has(match[0]!.toLowerCase())) {
        hasNamedEntity = true;
        break;
      }
    }
  }
  return (
    hasNamedEntity
    || extractMatches(text, QUANTITY_PATTERN).size > 0
    || extractMatches(text, EDITION_PATTERN).size > 0
  );
}

function bothSidesSpecific(leftText: string, rightText: string): boolean {
  return hasSpecificSideEvidence(leftText) && hasSpecificSideEvidence(rightText);
}

export function classifyPairScores(
  forward: VerifierDirectionScores,
  swapped: VerifierDirectionScores,
  thresholds: VerifierPreset["thresholds"],
  specific: boolean,
): { relation: StoryEventRelation; confidence: number } {
  if (forward.kind === "nli_3way" && swapped.kind === "nli_3way") {
    const entailMean = 0.5 * (forward.entailment + swapped.entailment);
    const entailMin = Math.min(forward.entailment, swapped.entailment);
    const entailMax = Math.max(forward.entailment, swapped.entailment);
    const contraMax = Math.max(forward.contradiction, swapped.contradiction);
    const contraMean = 0.5 * (forward.contradiction + swapped.contradiction);

    if (
      entailMin >= thresholds.min_directional_entail_for_same
      && contraMax <= thresholds.max_contra_for_same
      && (entailMean >= thresholds.mean_entail_min || (entailMax >= thresholds.directional_entail_min && contraMax <= 0.15))
    ) {
      return { relation: "same_event", confidence: Math.min(1, Math.max(entailMean, entailMax)) };
    }
    if (contraMax >= thresholds.contra_different_min) {
      return { relation: "different_event", confidence: Math.min(1, Math.max(contraMean, contraMax)) };
    }
    if (entailMax <= thresholds.mutual_non_entail_max && specific) {
      return { relation: "different_event", confidence: Math.min(1, Math.max(0, 1 - entailMax)) };
    }
    return {
      relation: "insufficient_evidence",
      confidence: Math.min(1, 0.5 * (forward.neutral + swapped.neutral)),
    };
  }

  if (forward.kind === "binary" && swapped.kind === "binary") {
    const sameMean = 0.5 * (forward.sameProbability + swapped.sameProbability);
    const sameMin = Math.min(forward.sameProbability, swapped.sameProbability);
    if (
      sameMean >= thresholds.binary_same_min
      && sameMin >= thresholds.min_directional_binary_for_same
    ) {
      return { relation: "same_event", confidence: sameMean };
    }
    if (sameMean <= thresholds.binary_different_max && specific) {
      return { relation: "different_event", confidence: 1 - sameMean };
    }
    return {
      relation: "insufficient_evidence",
      confidence: Math.max(0, 1 - 2 * Math.abs(sameMean - 0.5)),
    };
  }

  throw new Error("Mismatched verifier score kinds across directions");
}

export function inferDifferentReasonCode(leftText: string, rightText: string): StoryEventReasonCode {
  const leftDates = extractMatches(leftText, EXPLICIT_DATE_PATTERN);
  const rightDates = extractMatches(rightText, EXPLICIT_DATE_PATTERN);
  if (leftDates.size > 0 && rightDates.size > 0 && !hasIntersection(leftDates, rightDates)) {
    return "different_time";
  }

  const leftEditions = extractMatches(leftText, EDITION_PATTERN);
  const rightEditions = extractMatches(rightText, EDITION_PATTERN);
  if (leftEditions.size > 0 && rightEditions.size > 0 && !hasIntersection(leftEditions, rightEditions)) {
    return "different_edition";
  }

  const leftPlaces = extractMatches(leftText, PLACE_HINT_PATTERN);
  const rightPlaces = extractMatches(rightText, PLACE_HINT_PATTERN);
  if (leftPlaces.size > 0 && rightPlaces.size > 0 && !hasIntersection(leftPlaces, rightPlaces)) {
    return "different_place";
  }

  const leftActors = extractMatches(leftText, PROPER_ACTOR_PATTERN);
  const rightActors = extractMatches(rightText, PROPER_ACTOR_PATTERN);
  if (leftActors.size > 0 && rightActors.size > 0 && !hasIntersection(leftActors, rightActors)) {
    return "different_actor";
  }

  const leftActions = extractMatches(leftText, ACTION_VERB_PATTERN);
  const rightActions = extractMatches(rightText, ACTION_VERB_PATTERN);
  if (leftActions.size > 0 && rightActions.size > 0 && !hasIntersection(leftActions, rightActions)) {
    return "different_action";
  }

  const leftQuantities = extractMatches(leftText, QUANTITY_PATTERN);
  const rightQuantities = extractMatches(rightText, QUANTITY_PATTERN);
  if (leftQuantities.size > 0 && rightQuantities.size > 0 && !hasIntersection(leftQuantities, rightQuantities)) {
    return "different_object";
  }

  return "different_action";
}

function candidateQuotesFromSource(cleanSource: string): string[] {
  const normalized = normalizeCleanText(cleanSource);
  const candidates: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    for (const sentence of trimmed.split(/(?<=[.!?])\s+/)) {
      const candidate = sentence.trim().slice(0, 240).trim();
      if (
        candidate.length > 0
        && BoundedEvidenceQuoteSchema.safeParse(candidate).success
        && isExactSanitizedSubstring(candidate, normalized)
      ) {
        candidates.push(candidate);
      }
      if (candidates.length >= 4) break;
    }
    if (candidates.length >= 4) break;
  }
  return candidates;
}

export function selectGroundedEvidenceQuotes(
  leftSource: string,
  rightSource: string,
  relation: StoryEventRelation,
): { leftQuotes: string[]; rightQuotes: string[] } {
  const leftCandidates = candidateQuotesFromSource(leftSource);
  const rightCandidates = candidateQuotesFromSource(rightSource);
  if (leftCandidates.length === 0 || rightCandidates.length === 0) {
    return {
      leftQuotes: leftCandidates.slice(0, 1),
      rightQuotes: rightCandidates.slice(0, 1),
    };
  }
  if (relation === "same_event") {
    let bestLeft = leftCandidates[0]!;
    let bestRight = rightCandidates[0]!;
    let bestOverlap = -1;
    for (const lQuote of leftCandidates) {
      const lTokens = contentTokens(lQuote);
      for (const rQuote of rightCandidates) {
        const rTokens = contentTokens(rQuote);
        let overlap = 0;
        for (const token of lTokens) {
          if (rTokens.has(token)) overlap++;
        }
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestLeft = lQuote;
          bestRight = rQuote;
        }
      }
    }
    return { leftQuotes: [bestLeft], rightQuotes: [bestRight] };
  }
  return {
    leftQuotes: [leftCandidates[0]!],
    rightQuotes: [rightCandidates[0]!],
  };
}

export async function verifyStoryPairs(input: {
  pairs: readonly VerifyPairInput[];
  maxVerifiedPairs?: number;
  maxVerifyMs?: number;
  settings: EncoderSettings;
  verifierModel: VerifierModel | null;
  started: number;
}): Promise<VerifyStoryPairsResult> {
  const { pairs, settings, verifierModel, started } = input;
  const work = emptyVerifierWork();

  if (verifierModel === null) {
    work.skips = pairs.length;
    work.elapsed_ms = Math.max(0, performance.now() - started);
    return VerifyStoryPairsResultSchema.parse({
      version: VERIFY_STORY_PAIRS_VERSION,
      status: "unavailable",
      verifier: null,
      results: pairs.map(() => ({ status: "unavailable" as const, tokens_in: 0 })),
      work,
    });
  }

  const maxPairs = Math.min(pairs.length, input.maxVerifiedPairs ?? settings.max_verify_pairs);
  const deadline = started + Math.min(settings.request_timeout_ms, input.maxVerifyMs ?? settings.request_timeout_ms);
  const results: VerifiedPairResult[] = [];

  try {
    for (let index = 0; index < pairs.length; index++) {
      const pair = pairs[index]!;
      if (work.successful_texts >= maxPairs || performance.now() >= deadline) {
        results.push({ status: "budget_exhausted", tokens_in: 0 });
        work.skips++;
        continue;
      }

      const leftText = normalizeCleanText(
        pair.left_title.trim() ? `${pair.left_title}\n${pair.left_summary}` : pair.left_summary,
      );
      const rightText = normalizeCleanText(
        pair.right_title.trim() ? `${pair.right_title}\n${pair.right_summary}` : pair.right_summary,
      );

      if (isBlank(leftText) || isBlank(rightText)) {
        results.push({ status: "invalid_output", tokens_in: 0 });
        work.skips++;
        continue;
      }
      if (
        [...leftText].length + [...rightText].length > settings.max_verify_pair_chars
      ) {
        results.push({ status: "context_exceeded", tokens_in: 0 });
        work.skips++;
        continue;
      }

      const forwardPrepared = verifierModel.scorePair(leftText, rightText);
      const swappedPrepared = verifierModel.scorePair(rightText, leftText);
      const pairTokens = forwardPrepared.tokens + swappedPrepared.tokens;

      if (
        forwardPrepared.tokens > verifierModel.preset.max_tokens
        || swappedPrepared.tokens > verifierModel.preset.max_tokens
      ) {
        results.push({ status: "context_exceeded", tokens_in: pairTokens });
        work.skips++;
        continue;
      }
      if (work.tokens_in + pairTokens > settings.max_verify_work_tokens) {
        results.push({ status: "budget_exhausted", tokens_in: pairTokens });
        work.skips++;
        continue;
      }

      const began = performance.now();
      work.forwards += 2;
      let forwardScores: VerifierDirectionScores;
      let swappedScores: VerifierDirectionScores;
      try {
        forwardScores = await forwardPrepared.forward();
        swappedScores = await swappedPrepared.forward();
      } finally {
        work.model_seconds += Math.max(0, (performance.now() - began) / 1000);
      }

      const specific = bothSidesSpecific(leftText, rightText);
      const { relation, confidence } = classifyPairScores(
        forwardScores,
        swappedScores,
        verifierModel.preset.thresholds,
        specific,
      );
      const reasonCode: StoryEventReasonCode =
        relation === "same_event"
          ? "same_occurrence"
          : relation === "insufficient_evidence"
            ? "insufficient_evidence"
            : inferDifferentReasonCode(leftText, rightText);
      const { leftQuotes, rightQuotes } = selectGroundedEvidenceQuotes(leftText, rightText, relation);

      results.push({
        status: "completed",
        event_relation: relation,
        reason_code: reasonCode,
        confidence,
        left_quotes: leftQuotes,
        right_quotes: rightQuotes,
        tokens_in: pairTokens,
      });
      work.successful_texts++;
      work.tokens_in += pairTokens;
    }

    work.elapsed_ms = Math.max(0, performance.now() - started);
    return VerifyStoryPairsResultSchema.parse({
      version: VERIFY_STORY_PAIRS_VERSION,
      status: "ready",
      verifier: verifierModel.identity,
      results,
      work,
    });
  } catch (error) {
    work.elapsed_ms = Math.max(0, performance.now() - started);
    throw new VerificationFailure(work, error);
  }
}

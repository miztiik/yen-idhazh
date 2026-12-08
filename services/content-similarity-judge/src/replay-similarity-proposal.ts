/** Recover frozen discovery and confirmations by exact writer attempt and prove their digest. */
import { boundAt, confirmBound, restoreDiscovery, type BoundAdvice } from "./advise-similarity-bounds";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import type { Interval } from "./cut-advice-intervals";
import { readDiagnostic } from "./declare-similarity-diagnostics";
import { FEEDBACK_VERSION, type BoundFeedback, type UpperFitMeaning } from "./declare-similarity-history";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import { compareText, DrawAttemptSchema, DrawSamplingSchema, sameAttempt, type DrawAttempt, type DrawSampling } from "./declare-similarity-preparation";
import type { SimilaritySettlementReader } from "./declare-similarity-settlement";
import type { SimilarityThresholdRow } from "./declare-similarity-threshold-row";
import { indexPairs } from "./match-similarity-returns";
import { attemptKey, readExactPairAttempts, readExactThresholdAttempt } from "./read-similarity-review-history";
import type { ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import { adviceInputs, type AdviceReview } from "./select-advice-evidence";
import { shaText } from "./similarity-digests";

export type VerdictBatch = { key: DrawAttempt; rows: readonly SimilarityPairRow[] };
export type ProposalEvidence = {
  discovery: readonly VerdictBatch[]; confirmations: readonly VerdictBatch[]; sampling: DrawSampling; pull: number;
};
export class EvidenceUnavailable extends Error {}

export function verdictBatch(key: DrawAttempt, rows: readonly SimilarityPairRow[]): VerdictBatch {
  const parsed = DrawAttemptSchema.parse({ date: key.date, run_id: key.run_id, attempt: key.attempt });
  const indexed = indexPairs(rows, parsed.date, parsed.run_id, "feedback");
  return { key: parsed, rows: [...indexed.values()].sort((a, b) => compareText(a.pair_key, b.pair_key)) };
}
export function adviceReview(sampling: DrawSampling, current: VerdictBatch, prior: readonly VerdictBatch[]): AdviceReview {
  return { date: current.key.date, lower: sampling.lower_threshold, upper: sampling.merge_floor,
    returned: current.rows, prior: prior.flatMap(batch => batch.rows) };
}

export const jsonMeaning = (stamp: UpperFitMeaning) => ({ ...stamp, cosine_weight: jsonFloat(stamp.cosine_weight) });
function projection(batch: VerdictBatch) {
  return { attempt: batch.key, rows: batch.rows.map(row => ({
    date: row.date, run_id: row.run_id, work_part_index: row.work_part_index, pair_key: row.pair_key,
    left_url_key: row.left_url_key, right_url_key: row.right_url_key, similarity_score: jsonFloat(row.similarity_score),
    headline: row.headline, verdict: row.verdict, verdict_swapped: row.verdict_swapped, readings_agree: row.readings_agree,
    judge_model: row.judge_model, prompt_digest: row.prompt_digest, grammar_digest: row.grammar_digest,
    scorer_model: row.scorer_model, cosine_weight: jsonFloat(row.cosine_weight), judge_policy_version: row.judge_policy_version,
    judge_temperature: row.judge_temperature === null ? null : jsonFloat(row.judge_temperature),
  })) };
}

export function proposalDigest(evidence: ProposalEvidence, bound: BoundAdvice, intervals: readonly Interval[],
  stamp: UpperFitMeaning, temperature: number, config: ReviewJudgeKnobs) {
  const { thresholds: t, draw } = config;
  // The recipe excludes the starts and minimum fit count: discovery advice uses neither.
  const thresholds = {
    lower_share_level: jsonFloat(t.lower_share_level), upper_share_level: jsonFloat(t.upper_share_level),
    window_nights: t.window_nights, max_window_nights: t.max_window_nights, near_threshold_width: jsonFloat(t.near_threshold_width),
    ignore_range: jsonFloat(t.ignore_range), nights_running_required: t.nights_running_required,
    widening_step: jsonFloat(t.widening_step), narrowing_step: jsonFloat(t.narrowing_step),
    far_gap: jsonFloat(t.far_gap), far_gap_step: jsonFloat(t.far_gap_step),
    lowest_lower_threshold: jsonFloat(t.lowest_lower_threshold), highest_upper_threshold: jsonFloat(t.highest_upper_threshold),
    smallest_gap: jsonFloat(t.smallest_gap), pull_start_steepness: jsonFloat(t.pull_start_steepness), pull_spread: jsonFloat(t.pull_spread),
    pull_window_nights: t.pull_window_nights, pull_minimum_nights: t.pull_minimum_nights,
  };
  return shaText(canonicalSimilarityJson({
    version: FEEDBACK_VERSION, bound: bound.side, reference: jsonFloat(bound.reference), target_yes_share: jsonFloat(bound.target),
    candidate: jsonFloat(bound.candidate!), affected_intervals: intervals.map(one => one.map(jsonFloat)),
    meaning_stamp: jsonMeaning(stamp), judge_temperature: jsonFloat(temperature),
    references: [jsonFloat(evidence.sampling.lower_threshold), jsonFloat(evidence.sampling.merge_floor)],
    fit_pull: jsonFloat(evidence.pull), thresholds, slice_width: jsonFloat(draw.slice_width),
    thin_band_half_width: jsonFloat(draw.thin_band_half_width), discovery: evidence.discovery.map(projection),
    confirmations: evidence.confirmations.map(projection),
  }, true));
}

type FrozenFeedback = Exclude<BoundFeedback, { status: "hold" }>;
const unavailable = () => new EvidenceUnavailable("confirmation_evidence_unavailable");
const changed = () => new EvidenceUnavailable("confirmation_evidence_changed");

export async function verifyProposal(input: {
  reader: SimilaritySettlementReader; saved: FrozenFeedback; days: readonly string[]; current: VerdictBatch;
  row: SimilarityThresholdRow; sampling: DrawSampling; bound: BoundAdvice; stamp: UpperFitMeaning; temperature: number;
  config: ReviewJudgeKnobs;
}) {
  const { reader, saved, days, current, bound, stamp, temperature, config } = input;
  const proposal = saved.proposal, refs = [...proposal.discovery_attempts, ...proposal.confirmation_attempts];
  if (refs.some(ref => !days.includes(ref.date))) throw new EvidenceUnavailable("confirmation_evidence_outside_window");
  const wanted = refs.filter(ref => !sameAttempt(ref, current.key));
  const same = sameAttempt(proposal.proposal_attempt, current.key);
  const [pairs, threshold] = await Promise.all([
    wanted.length ? readExactPairAttempts(reader, wanted, stamp.scorer_model) : { rows: [], complete: true },
    same ? { rows: [], complete: true } : readExactThresholdAttempt(reader, proposal.proposal_attempt, stamp.scorer_model),
  ]);
  if (!pairs.complete || !threshold.complete) throw unavailable();
  const grouped = new Map<string, SimilarityPairRow[]>();
  const asked = new Set(wanted.map(attemptKey));
  for (const { key, row } of pairs.rows) {
    const name = attemptKey(key);
    if (!asked.has(name)) continue;
    const rows = grouped.get(name) ?? [];
    rows.push(row);
    grouped.set(name, rows);
  }
  const named = new Map([[attemptKey(current.key), current]]);
  try {
    for (const ref of wanted) {
      const name = attemptKey(ref);
      named.set(name, verdictBatch(ref, grouped.get(name) ?? []));
    }
  } catch { throw unavailable(); }
  if (refs.some(ref => !named.get(attemptKey(ref))?.rows.length)) throw unavailable();

  let { row, sampling } = input;
  if (!same) {
    const matches = threshold.rows.filter(one => sameAttempt(one.key, proposal.proposal_attempt));
    if (matches.length !== 1 || matches[0]!.row.draw_sampling === null) throw unavailable();
    row = matches[0]!.row;
    sampling = readDiagnostic(row.draw_sampling!, DrawSamplingSchema);
    if (row.pairs_returned !== named.get(attemptKey(proposal.proposal_attempt))!.rows.length) throw changed();
  }
  if (!sameAttempt(sampling, proposal.proposal_attempt)) throw changed();
  if (sampling.lower_threshold !== input.sampling.lower_threshold || sampling.merge_floor !== input.sampling.merge_floor) {
    throw new EvidenceUnavailable("confirmation_reference_changed");
  }
  const evidence: ProposalEvidence = {
    discovery: proposal.discovery_attempts.map(ref => named.get(attemptKey(ref))!),
    confirmations: proposal.confirmation_attempts.map(ref => named.get(attemptKey(ref))!),
    sampling, pull: row[`${bound.side}_pull_centre`],
  };
  const advice = { ...bound, candidate: proposal.candidate };
  const intervals = proposal.affected_intervals.map(({ low, high }) => [low, high] as const);
  if (proposalDigest(evidence, advice, intervals, stamp, temperature, config) !== proposal.evidence_sha256) throw changed();
  const prior = evidence.discovery.slice(0, -1), source = evidence.discovery.at(-1)!;
  const discoveryInputs = adviceInputs(adviceReview(sampling, source, prior), config);
  let restored = restoreDiscovery(advice, proposal.candidate < bound.reference ? [...intervals].reverse() : intervals,
    discoveryInputs, config);
  if (restored === null) throw changed();
  prior.push(source);
  for (const batch of evidence.confirmations) {
    const inputs = adviceInputs(adviceReview(sampling, batch, prior), config);
    const check = confirmBound(restored, boundAt(bound.side, inputs.review, config), inputs, config);
    if (check.frozen === undefined) throw changed();
    restored = check.frozen;
    prior.push(batch);
  }
  if ((restored.advice.supportedDates.length >= config.thresholds.nights_running_required) !== (saved.status === "recommend")) throw changed();
  return { evidence, restored };
}

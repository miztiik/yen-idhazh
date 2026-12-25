/** Save only advice justified by this attempt's exact returns and replayable prior batches. */
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { boundAt, compatibleBounds, confirmBound, discoverBound, type BoundDecision } from "./advise-similarity-bounds";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { gapInDraw } from "./cut-advice-intervals";
import { readDiagnostic } from "./declare-similarity-diagnostics";
import { compareInvocations, evidenceThrough, FEEDBACK_VERSION, JudgeFeedback, UpperFitMeaning, type BoundFeedback } from "./declare-similarity-history";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import type { DrawSampling } from "./declare-similarity-preparation";
import type { SimilaritySettlementReader } from "./declare-similarity-settlement";
import type { SimilarityThresholdRow, ThresholdSide } from "./declare-similarity-threshold-row";
import { attemptKey, type ReviewHistory } from "./read-similarity-review-history";
import type { ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import { adviceReview, EvidenceUnavailable, jsonMeaning, proposalDigest, verdictBatch, verifyProposal,
  type ProposalEvidence, type VerdictBatch } from "./replay-similarity-proposal";
import { adviceInputs, sameReading } from "./select-advice-evidence";
import { evidenceDays } from "./select-threshold-evidence";

type Checked = { decision: BoundDecision; batches: readonly VerdictBatch[]; evidence?: ProposalEvidence };

function priorBatches(pairRows: ReviewHistory["pairRows"]) {
  const groups = new Map<string, { key: VerdictBatch["key"]; rows: SimilarityPairRow[] }>();
  for (const { key, row } of pairRows) {
    const name = attemptKey(key), batch = groups.get(name) ?? { key, rows: [] };
    batch.rows.push(row);
    groups.set(name, batch);
  }
  return [...groups.values()].map(batch => verdictBatch(batch.key, batch.rows));
}

function jsonBound(bound: BoundFeedback) {
  const gap = bound.unresolved_interval;
  const references = {
    ...bound, reference: jsonFloat(bound.reference), target_yes_share: jsonFloat(bound.target_yes_share),
    unresolved_interval: gap === null ? gap : { ...gap, low: jsonFloat(gap.low), high: jsonFloat(gap.high) },
  };
  if (bound.status === "hold") return references;
  return { ...references, proposal: { ...bound.proposal, candidate: jsonFloat(bound.proposal.candidate),
    affected_intervals: bound.proposal.affected_intervals.map(one => ({ low: jsonFloat(one.low), high: jsonFloat(one.high) })) } };
}

export async function settleSimilarityFeedback(reader: SimilaritySettlementReader, history: ReviewHistory, sampling: DrawSampling,
  row: SimilarityThresholdRow, filed: readonly SimilarityPairRow[] | null, config: ReviewJudgeKnobs) {
  const current = verdictBatch(sampling, filed ?? []);
  const latest = history.saved.at(-1);
  let reason = filed === null ? "exact_returns_unavailable" : !history.complete ? "feedback_window_unavailable" : null;
  let previous: JudgeFeedback | null = null, sameDigest = false;
  if (latest !== undefined && reason === null) {
    if (compareInvocations(latest.key, current.key) > 0) reason = "feedback_source_future";
    else if (latest.row.judge_feedback !== null) {
      previous = readDiagnostic(latest.row.judge_feedback, JudgeFeedback);
      sameDigest = latest.key.date === sampling.date;
    }
  }
  let prior: VerdictBatch[] = [];
  if (reason === null) {
    try { prior = priorBatches(history.pairRows); }
    catch { reason = "feedback_evidence_unavailable"; }
  }
  const inputs = adviceInputs(adviceReview(sampling, current, prior), config);
  const stamp = UpperFitMeaning.safeParse(inputs.reading?.[0]).data ?? null;
  const temperature = stamp === null ? null : inputs.reading![1];
  const hold = (side: ThresholdSide, holdReason: string): Checked => ({
    decision: { advice: { ...boundAt(side, inputs.review, config), reason: holdReason } }, batches: [current],
  });

  async function check(side: ThresholdSide): Promise<Checked> {
    if (reason !== null) return hold(side, reason);
    const saved = previous?.[side];
    if (previous !== null && saved && saved.status !== "hold" && (saved.status === "checking" || sameDigest)) {
      const bound = boundAt(side, inputs.review, config);
      if (saved.reference !== bound.reference) return hold(side, "confirmation_reference_changed");
      if (saved.target_yes_share !== bound.target) return hold(side, "confirmation_target_changed");
      if (stamp === null || temperature === null || previous.meaning_stamp === null || previous.judge_temperature === null
        || !sameReading([stamp, temperature], [previous.meaning_stamp, previous.judge_temperature])) {
        return hold(side, "confirmation_reading_changed");
      }
      try {
        const { evidence, restored } = await verifyProposal({
          reader, saved, days: history.days, current, row, sampling, bound, stamp, temperature, config,
        });
        const batches = [...evidence.discovery, ...evidence.confirmations];
        if (current.key.date === restored.advice.supportedDates.at(-1)) {
          return { decision: { advice: { ...restored.advice, status: saved.status }, frozen: restored }, batches, evidence };
        }
        const comparing = adviceInputs(adviceReview(sampling, current, batches), config);
        const decision = confirmBound(restored, bound, comparing, config);
        if (decision.frozen === undefined) {
          if (decision.advice.reason !== "confirmation_unsupported_slice") decision.advice.gap = null;
          return { decision, batches: [...batches, current] };
        }
        return { decision, batches: [...batches, current], evidence: { ...evidence, confirmations: [...evidence.confirmations, current] } };
      } catch (error) {
        if (!(error instanceof EvidenceUnavailable)) throw error;
        return hold(side, error.message);
      }
    }
    if (stamp === null) return hold(side, inputs.reading === null ? inputs.missing : "incomplete_reading_identity");
    const pull = row[`${side}_pull_centre`], decision = discoverBound(side, inputs, config, pull);
    const first = evidenceDays(current.key.date, decision.advice.window!)[0]!;
    const batches = [...prior.filter(batch => batch.key.date >= first), current];
    if (batches.some(({ key }, i) => i > 0 && (batches[i - 1]!.key.date > key.date
      || compareInvocations(batches[i - 1]!.key, key) > 0))) return hold(side, "feedback_attempt_order_unavailable");
    return { decision, batches, evidence: { discovery: batches, confirmations: [], sampling, pull } };
  }

  const [lower, upper] = await Promise.all([check("lower"), check("upper")]);
  const checked = compatibleBounds(inputs.review, lower.decision, upper.decision, config);
  function receipt(source: Checked, decision: BoundDecision): BoundFeedback {
    const { advice, frozen } = decision;
    const identity = { reference: advice.reference, target_yes_share: advice.target, unresolved_interval: gapInDraw(advice.gap, sampling) };
    if (frozen === undefined) return { ...identity, status: "hold", reason: advice.reason!, evidence_attempts: source.batches.map(batch => batch.key) };
    const evidence = source.evidence!;
    const intervals = [...frozen.intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return {
      ...identity, status: advice.status === "recommend" ? "recommend" : "checking",
      proposal: {
        candidate: advice.candidate!, affected_intervals: intervals.map(([low, high]) => ({ low, high })),
        discovery_attempts: evidence.discovery.map(batch => batch.key), proposal_attempt: evidence.discovery.at(-1)!.key,
        confirmation_attempts: evidence.confirmations.map(batch => batch.key),
        evidence_sha256: proposalDigest(evidence, advice, intervals, stamp!, temperature!, config),
      },
    };
  }
  const feedback = JudgeFeedback.parse({
    version: FEEDBACK_VERSION, meaning_stamp: stamp, judge_temperature: temperature,
    lower: receipt(lower, checked.lower), upper: receipt(upper, checked.upper),
  });
  if (!evidenceThrough(feedback, current.key)) throw new Error("Similarity feedback names future evidence");
  process.stdout.write(`${recordEventLine({ stage: "review-thresholds-feedback", ...current.key,
    lower: feedback.lower.status === "hold" ? feedback.lower.reason : feedback.lower.status,
    upper: feedback.upper.status === "hold" ? feedback.upper.reason : feedback.upper.status })}\n`);
  return canonicalSimilarityJson({
    ...feedback, meaning_stamp: stamp === null ? null : jsonMeaning(stamp),
    judge_temperature: temperature === null ? null : jsonFloat(temperature),
    lower: jsonBound(feedback.lower), upper: jsonBound(feedback.upper),
  }, false);
}

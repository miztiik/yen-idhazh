/** Admit historical judge evidence without weakening new writes or rewriting JSON text. */
import { expect, test } from "bun:test";
import { z } from "zod";
import { admitSimilarityJudgeRow, type SimilarityJudgeAdmissionContext } from "../src/similarity-judge/admit-row";
import { canonicalSimilarityJson } from "../src/similarity-judge/canonical-json";
import { shaText } from "../src/similarity-judge/digests";
import { SimilarityPairRowSchema } from "../src/similarity-judge/pair-row";
import {
  SimilarityThresholdRowSchema, SimilarityThresholdStoredRowSchema,
} from "../src/similarity-judge/threshold-row";

const context: SimilarityJudgeAdmissionContext = {
  mode: "stored", date: "2026-12-21", run_id: "2026-12-21-9", attempt: 2,
};
const writeContext = { ...context, mode: "write" } as const;
const pair = () => ({
  version: "2026-12-21", date: context.date, run_id: context.run_id, work_part_index: 0,
  pair_key: shaText("a".repeat(64) + "b".repeat(64)), left_url_key: "a".repeat(64), right_url_key: "b".repeat(64),
  similarity_score: 0.8, cosine: 0.8, headline: false, scorer_model: "encoder", cosine_weight: 1,
  bucket: "middle_coarse", slice_low: 0.7, slice_high: 0.9, slice_pairs_available: 2, slice_pairs_judged: 1,
  lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.9, config_versions: '{"judges/similarity.json":"2026-12-21"}',
});
const judgedPair = (policy: string) => ({
  ...pair(), verdict: "NO", verdict_swapped: "NO", readings_agree: true,
  judge_model: "judge", prompt_digest: "c".repeat(64), grammar_digest: "d".repeat(64),
  grammar_applied: true, judge_policy_version: policy,
});
const threshold = () => ({
  version: "2026-12-21", date: context.date, run_id: context.run_id,
  scorer_model: "encoder", cosine_weight: 1, config_versions: '{"judges/similarity.json":"2026-12-21"}',
  lower_threshold_before: 0.7, lower_share_level: 0.25, lower_nights_used: 0, lower_usable_pairs_used: 0,
  lower_pull_centre: 1, lower_nights_beyond_ignore_range: 0,
  lower_move_limited_by: "none", lower_held_because: "not_enough_evidence", lower_threshold_after: 0.7,
  upper_threshold_before: 0.9, upper_share_level: 0.9, upper_nights_used: 0, upper_usable_pairs_used: 0,
  upper_pull_centre: 1, upper_nights_beyond_ignore_range: 0,
  upper_move_limited_by: "none", upper_held_because: "not_enough_evidence", upper_threshold_after: 0.9,
  runners_expected: 1, runners_reported: 0, pairs_dealt: 0, pairs_valid: 0, pairs_agreed: 0,
  pairs_unreadable: 0, pairs_refused: 0, pairs_abandoned: 0,
});
const feedback = (attempt = context.attempt) => canonicalSimilarityJson({
  version: "2026-11-29", meaning_stamp: null, judge_temperature: null,
  lower: {
    status: "hold", reason: "thin_evidence", reference: 0.7, target_yes_share: 0.25,
    unresolved_interval: null, evidence_attempts: [{ date: context.date, run_id: context.run_id, attempt }],
  },
  upper: {
    status: "hold", reason: "thin_evidence", reference: 0.9, target_yes_share: 0.9,
    unresolved_interval: null, evidence_attempts: [],
  },
}, false);
const draw = () => canonicalSimilarityJson({
  version: "2026-11-29", date: context.date, run_id: context.run_id, attempt: context.attempt,
  merge_floor: 0.9, lower_anchor: 0.7, lower_threshold: 0.7, half_width: 0.05, pair_budget: 10,
  slices: [
    { bucket: "fully_dissimilar", low: -1, high: 0.65 },
    { bucket: "lower_thin", low: 0.65, high: 0.75 },
    { bucket: "middle_coarse", low: 0.75, high: 0.85 },
    { bucket: "upper_thin", low: 0.85, high: 0.95 },
    { bucket: "fully_similar", low: 0.95, high: 1 },
  ],
}, false);

test("stored admission alone removes the explicit retired threshold columns", () => {
  const populated = {
    above_upper_pairs_available: 412, above_upper_pairs_usable: 9, above_upper_same_story_estimated: 366.2222,
    below_lower_pairs_available: 1530, below_lower_pairs_usable: 5, below_lower_different_story_estimated: 1530,
    lower_move: 0, upper_move: 0, lower_pull_spread: 8, upper_pull_spread: 8, pairs_timed_out: 0,
    decode_seconds_total: 1503.4, decode_seconds_slowest_runner: 341.9,
    merge_floor_support: '{"first_date":null,"nights_used":0,"usable_at_or_above":0,"usable_below":0,"width":0.03}',
  };
  for (const retired of [{}, Object.fromEntries(Object.keys(populated).map(key => [key, null])), populated]) {
    const raw = { ...threshold(), ...retired };
    const original = structuredClone(raw);
    expect(admitSimilarityJudgeRow("threshold-history", raw, context))
      .toEqual(admitSimilarityJudgeRow("threshold-history", threshold(), context));
    expect(raw).toEqual(original);
    expect(SimilarityThresholdRowSchema.safeParse(raw).success).toBe(true);
    if (Object.keys(retired).length) {
      expect(() => admitSimilarityJudgeRow("threshold-history", raw, writeContext)).toThrow();
      expect(SimilarityThresholdStoredRowSchema.safeParse(raw).success).toBe(false);
    }
  }
  for (const mode of ["stored", "write"] as const) {
    expect(() => admitSimilarityJudgeRow("threshold-history", { ...threshold(), lower_pull_spred: null }, { ...context, mode }))
      .toThrow();
    expect(() => admitSimilarityJudgeRow("pair-verdicts", { ...pair(), unknown: null }, { ...context, mode })).toThrow();
  }
});

test("future feedback digest, proposal run and confirmation attempt are refused on write and ignored on stored reads", async () => {
  const frozen = await Bun.file(new URL(
    "../../../tests/fixtures/contracts/story-similarity-judge-feedback/frozen-upper-proposal.json", import.meta.url,
  )).json();
  const original = { mode: "stored", date: "2026-11-27", run_id: "2026-11-29-9", attempt: 2 } as const;
  const variants = ["hold_digest", "proposal_run", "confirmation_attempt"].map(kind => {
    const payload = structuredClone(frozen);
    const proposal = payload.upper.proposal;
    if (kind === "hold_digest") {
      payload.lower.evidence_attempts = [{ date: "2026-11-28", run_id: original.run_id, attempt: original.attempt }];
    } else if (kind === "proposal_run") {
      const later = { date: original.date, run_id: "2026-11-29-10", attempt: 1 };
      proposal.proposal_attempt = later;
      proposal.discovery_attempts[proposal.discovery_attempts.length - 1] = later;
    } else {
      proposal.discovery_attempts = proposal.discovery_attempts.slice(0, 1);
      proposal.proposal_attempt = proposal.discovery_attempts[0];
      proposal.confirmation_attempts = [{ date: original.date, run_id: original.run_id, attempt: 3 }];
      payload.upper.status = "recommend";
    }
    return canonicalSimilarityJson(payload, false);
  });
  const row = { ...threshold(), date: original.date, run_id: original.run_id };
  for (const judge_feedback of variants) {
    expect(() => admitSimilarityJudgeRow("threshold-history", { ...row, judge_feedback }, { ...original, mode: "write" }))
      .toThrow();
  }
  const source = `
    import { admitSimilarityJudgeRow } from "../src/similarity-judge/admit-row.ts";
    for (const judge_feedback of ${JSON.stringify(variants)}) {
      console.log(JSON.stringify(admitSimilarityJudgeRow("threshold-history",
        { ...${JSON.stringify(row)}, judge_feedback }, ${JSON.stringify(original)})));
    }
  `;
  const child = Bun.spawnSync([process.execPath, "--eval", source], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" });
  expect(child.exitCode).toBe(0);
  const rows = new TextDecoder().decode(child.stdout).trim().split(/\r?\n/).map(line => JSON.parse(line));
  expect(rows).toHaveLength(variants.length);
  expect(rows.every(stored => stored.judge_feedback === null && stored.run_id === original.run_id)).toBe(true);
  const warnings = new TextDecoder().decode(child.stderr).trim().split(/\r?\n/).map(line => JSON.parse(line));
  expect(warnings).toEqual(variants.map(() => ({
    stage: "review-thresholds", reason: "invalid_stored_judge_feedback",
    date: original.date, run_id: original.run_id, attempt: original.attempt,
  })));
});

test("same-day layouts and older rows default absent optional cells and reasons to null", () => {
  for (const version of ["2026-11-18", "2026-12-21"]) {
    const admittedPair = admitSimilarityJudgeRow("pair-verdicts", { ...pair(), version }, context);
    expect(admittedPair.verdict_reason).toBeNull();
    expect(admittedPair.verdict_swapped_reason).toBeNull();
    expect(admittedPair.rescaled_score).toBeNull();
    expect(admittedPair.tokens_in).toBeNull();
    expect(admittedPair.decision_stratum).toBeNull();
    const admittedThreshold = admitSimilarityJudgeRow("threshold-history", { ...threshold(), version }, context);
    expect(admittedThreshold.canary_reasons).toBeNull();
    expect(admittedThreshold.judge_feedback).toBeNull();
    expect(admittedThreshold.lower_estimate).toBeNull();
  }
  expect(admitSimilarityJudgeRow("pair-verdicts", { ...judgedPair("2026-12-21"), verdict_reason: "Different event." }, context)
    .verdict_reason).toBe("Different event.");
  for (const [ledger, raw] of [["pair-verdicts", pair()], ["threshold-history", threshold()]] as const) {
    expect(() => admitSimilarityJudgeRow(ledger, { ...raw, version: "2026-12-29" }, context)).toThrow();
  }
  expect(SimilarityPairRowSchema).toBeInstanceOf(z.ZodObject);
  expect(SimilarityThresholdStoredRowSchema).toBeInstanceOf(z.ZodObject);
});

test("native admission refuses chat-only diagnostics without changing the service pair schema", () => {
  for (const mode of ["stored", "write"] as const) {
    for (const policy of ["2026-12-10", "2026-12-21"]) {
      for (const diagnostics of [{ first_token_margin: 0.25 }, { first_token_probabilities: '{"YES":0.25}' }]) {
        const raw = { ...judgedPair(policy), ...diagnostics };
        expect(SimilarityPairRowSchema.safeParse(raw).success).toBe(true);
        expect(() => admitSimilarityJudgeRow("pair-verdicts", raw, { ...context, mode })).toThrow();
      }
      expect(admitSimilarityJudgeRow("pair-verdicts", judgedPair(policy), { ...context, mode }).first_token_margin).toBeNull();
    }
    for (const policy of ["2026-11-05", "2026-11-30", "2026-12-11"]) {
      const raw = { ...judgedPair(policy), first_token_margin: 0.25, first_token_probabilities: '{"YES":0.25}' };
      expect(admitSimilarityJudgeRow("pair-verdicts", raw, { ...context, mode }).first_token_margin).toBe(0.25);
    }
  }
});

test("diagnostic JSON text remains byte-for-byte unchanged after admission", () => {
  const judge_feedback = feedback();
  const draw_sampling = draw();
  for (const admission of [context, writeContext]) {
    const raw = { ...threshold(), judge_feedback, draw_sampling, canary_answers: '{"known":["NO","NO",null,null,0,0]}',
      canary_reasons: '{"known":["Different event.",null]}' };
    const row = admitSimilarityJudgeRow("threshold-history", raw, admission);
    expect(row.judge_feedback).toBe(judge_feedback);
    expect(row.draw_sampling).toBe(draw_sampling);
    expect(row.canary_answers).toBe(raw.canary_answers);
    expect(row.canary_reasons).toBe(raw.canary_reasons);
    expect(row.config_versions).toBe(raw.config_versions);
  }
});

test("stored draw declarations match the exact original date, run and attempt", () => {
  const raw = { ...threshold(), draw_sampling: draw() };
  expect(admitSimilarityJudgeRow("threshold-history", raw, context).draw_sampling).toBe(raw.draw_sampling);
  for (const changed of [{ attempt: 3 }, { date: "2026-12-20" }, { run_id: "2026-12-21-10" }]) {
    expect(() => admitSimilarityJudgeRow("threshold-history", raw, { ...context, ...changed })).toThrow();
  }
  expect(() => admitSimilarityJudgeRow("threshold-history", { ...raw, date: "2026-12-20" }, context)).toThrow();
  // A new writer has no stored draw identity; the row still checks the draw's date and run.
  expect(admitSimilarityJudgeRow("threshold-history", raw, { ...writeContext, attempt: 3 }).draw_sampling).toBe(raw.draw_sampling);
  // No diagnostic means no extra date/run binding beyond the row's own declared cells.
  expect(admitSimilarityJudgeRow("threshold-history", threshold(), { ...context, date: "2026-12-20" }).date).toBe(context.date);
});

test("new feedback refuses malformed or future evidence and wrong writer runs", () => {
  for (const judge_feedback of ["not-json", feedback(3), 7]) {
    expect(() => admitSimilarityJudgeRow("threshold-history", { ...threshold(), judge_feedback }, writeContext)).toThrow();
  }
  expect(() => admitSimilarityJudgeRow("threshold-history", { ...threshold(), judge_feedback: feedback() },
    { ...writeContext, run_id: "2026-12-21-10" })).toThrow();
  expect(admitSimilarityJudgeRow("threshold-history", { ...threshold(), judge_feedback: feedback() },
    { ...writeContext, date: "2026-12-20" }).judge_feedback).toBe(feedback());
});

test("invalid stored feedback warns without echoing its contents and preserves the row", () => {
  const values = ["PRIVATE_DIAGNOSTIC_CONTENT", feedback(3), 7, feedback()];
  const source = `
    import { admitSimilarityJudgeRow } from "../src/similarity-judge/admit-row.ts";
    const row = ${JSON.stringify(threshold())};
    const context = ${JSON.stringify(context)};
    const values = ${JSON.stringify(values)};
    for (const [i, judge_feedback] of values.entries()) {
      const key = i === values.length - 1 ? { ...context, date: "2026-12-20" } : context;
      console.log(JSON.stringify(admitSimilarityJudgeRow("threshold-history", { ...row, judge_feedback }, key)));
    }
  `;
  const child = Bun.spawnSync([process.execPath, "--eval", source], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" });
  expect(child.exitCode).toBe(0);
  const rows = new TextDecoder().decode(child.stdout).trim().split("\n").map(line => JSON.parse(line));
  expect(rows.every(row => row.judge_feedback === null && row.date === context.date)).toBe(true);
  const warnings = new TextDecoder().decode(child.stderr).trim().split(/\r?\n/).map(line => JSON.parse(line));
  expect(warnings).toHaveLength(values.length);
  expect(warnings.every(event => event.reason === "invalid_stored_judge_feedback")).toBe(true);
  expect(new TextDecoder().decode(child.stderr)).not.toContain("PRIVATE_DIAGNOSTIC_CONTENT");
  expect(new TextDecoder().decode(child.stderr)).not.toContain("evidence_attempts");
});

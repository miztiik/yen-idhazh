/** What a returned runner can report about its pairs, clocks and known answers. */
import { CHAT_JUDGE_POLICY_VERSION, EXPLANATION_JUDGE_POLICY_VERSION, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { CanaryAnswers, DiagnosticText, readDiagnostic } from "./declare-similarity-diagnostics";
import { Count, Nonnegative, RowIdentity, Share, numberCell } from "./declare-similarity-pair-row";
import { UtcDay } from "./declare-similarity-preparation";
import { decodeUtf8 } from "./read-similarity-config";
import { CanaryReasonsText, canaryReasonsMatchAnswers } from "./declare-similarity-reasons";

const isChatJudgePolicy = (version: string | null) =>
  version === CHAT_JUDGE_POLICY_VERSION || version === EXPLANATION_JUDGE_POLICY_VERSION;

export const RUNNER_VERSION = "2026-12-21";
export const SimilarityRunnerRowSchema = z.strictObject({
  version: UtcDay.default(RUNNER_VERSION),
  judge_model: SlugSchema.nullable().default(null),
  judge_temperature: Nonnegative.nullable().default(null),
  thinking_spans: Count.nullable().default(null),
  prompt_digest: Sha256Schema.nullable().default(null),
  grammar_digest: Sha256Schema.nullable().default(null),
  date: RowIdentity.date,
  run_id: RowIdentity.run_id,
  work_part_index: Count,
  pairs_dealt: Count, pairs_valid: Count, pairs_agreed: Count, pairs_unreadable: Count,
  pairs_refused: Count, pairs_abandoned: Count, pairs_timed_out: Count.nullable().default(null),
  disagreement_rate: Share.nullable().default(null),
  unclear_rate: Share.nullable().default(null),
  first_token_margin_median: Share.nullable().default(null),
  decode_seconds_total: Nonnegative.nullable().default(null),
  decode_seconds_max: Nonnegative.nullable().default(null),
  judge_policy_version: UtcDay.nullable().default(null),
  canary_answers: DiagnosticText(CanaryAnswers).nullable().default(null),
  canary_reasons: CanaryReasonsText.nullable().default(null),
}).refine(row => row.pairs_dealt === row.pairs_valid + row.pairs_refused + row.pairs_unreadable + row.pairs_abandoned
  && (row.pairs_timed_out ?? 0) <= row.pairs_abandoned && row.pairs_agreed <= row.pairs_valid)
  .refine(row => {
    if (!isChatJudgePolicy(row.judge_policy_version)
      && !["2026-11-05", "2026-11-30", "2026-12-11"].includes(row.judge_policy_version ?? "")) return true;
    const expected = row.pairs_valid ? (row.pairs_valid - row.pairs_agreed) / row.pairs_valid : null;
    return (row.unclear_rate === null) === (row.pairs_agreed === 0)
      && (expected === null ? row.disagreement_rate === null
        : row.disagreement_rate !== null && Math.abs(row.disagreement_rate - expected)
          <= 1e-9 * Math.max(row.disagreement_rate, expected));
  })
  .refine(row => !isChatJudgePolicy(row.judge_policy_version) || row.first_token_margin_median === null,
    "Chat runner reports do not carry native token diagnostics")
  .refine(row => canaryReasonsMatchAnswers(row.canary_reasons, row.canary_answers),
    "Canary reasons need matching NO or UNCLEAR readings")
  .refine(row => row.canary_answers === null || Object.values(readDiagnostic(row.canary_answers, CanaryAnswers))
    .every(answer => answer[5] === row.work_part_index)).meta({
      $id: "story-similarity-runner-report.schema.json",
      version: RUNNER_VERSION,
      changelog: [
        { version: "2026-12-21", change: "Accept nullable canary reasons without changing six-cell answers." },
        { version: "2026-12-10", change: "Validate chat-policy rates while leaving native token diagnostics absent." },
        { version: "2026-11-30", change: "Include timeouts in abandoned counts and clocks, and report their count." },
        { version: "2026-11-19", change: "Initial shape: one runner's counts, rates, clocks and known-answer pairs." },
      ],
    });
export type SimilarityRunnerRow = z.infer<typeof SimilarityRunnerRowSchema>;
export const RUNNER_COLUMNS = Object.keys(SimilarityRunnerRowSchema.shape);
export const SimilarityRunnerRowContract = { schemaVersion: RUNNER_VERSION, schema: SimilarityRunnerRowSchema };
const numeric = new Set([
  "judge_temperature", "thinking_spans", "work_part_index", "pairs_dealt", "pairs_valid", "pairs_agreed",
  "pairs_unreadable", "pairs_refused", "pairs_abandoned", "pairs_timed_out", "disagreement_rate", "unclear_rate",
  "first_token_margin_median", "decode_seconds_total", "decode_seconds_max",
]);
const required = new Set(["version", "date", "run_id", "work_part_index", "pairs_dealt", "pairs_valid",
  "pairs_agreed", "pairs_unreadable", "pairs_refused", "pairs_abandoned"]);

export function readSimilarityRunner(bytes: Buffer): SimilarityRunnerRow {
  const records = z.tuple([z.record(z.string(), z.string())]).parse(parse(decodeUtf8(bytes), {
    columns(names: string[]) {
      if (!names.every(name => RUNNER_COLUMNS.includes(name)) || new Set(names).size !== names.length
        || [...required].some(name => !names.includes(name))) throw new Error("Similarity runner columns differ");
      return names;
    },
  }));
  return SimilarityRunnerRowSchema.parse(Object.fromEntries(Object.entries(records[0]).map(([key, cell]) => [
    key, numeric.has(key) ? numberCell(cell) : cell === "" ? null : cell,
  ])));
}

/** Verify the exact named results before they are admitted to the existing collector. */
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { readDeclaredCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import type { SimilarityResult, SimilarityStartup } from "./declare-similarity-shard";
import { DRAW_COLUMNS, readPairCsv, readPreparedPairs, VERDICT_COLUMNS } from "./read-prepared-pairs";
import { decodeUtf8, VerdictSchema } from "./read-similarity-config";

export const RUNNER_COLUMNS = [
  "version", "judge_model", "judge_temperature", "thinking_spans", "prompt_digest", "grammar_digest",
  "date", "run_id", "work_part_index", "pairs_dealt", "pairs_valid", "pairs_agreed", "pairs_unreadable",
  "pairs_refused", "pairs_abandoned", "pairs_timed_out", "disagreement_rate", "unclear_rate",
  "first_token_margin_median", "decode_seconds_total", "decode_seconds_max", "judge_policy_version", "canary_answers",
] as const;

const RunnerRows = z.tuple([z.record(z.enum(RUNNER_COLUMNS), z.string())]);
const Count = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(z.int().nonnegative());

export async function verifySimilarityOutput(root: string, startup: SimilarityStartup, result: SimilarityResult,
  checked?: Awaited<ReturnType<typeof readPreparedPairs>>) {
  const { identity, trial } = startup;
  const { slots, invocation, rows } = checked ?? await readPreparedPairs(root, identity, trial, identity.preparation_sha256);
  const files = [
    { path: slots.verdict, ...result.verdict_file }, { path: slots.runner, ...result.runner_file },
  ];
  const bytes = await Promise.all(files.map(file => readDeclaredCouncilFile(root, invocation, file)));
  const got = readPairCsv(bytes[0]!);
  const [report] = RunnerRows.parse(parse(decodeUtf8(bytes[1]!), { columns: true }));
  let offset = 0;
  let valid = 0, agreed = 0;
  const immutable = DRAW_COLUMNS.filter(column => !VERDICT_COLUMNS.includes(column));
  for (const row of got) {
    const at = rows.findIndex((source, index) => index >= offset && source.pair_key === row.pair_key);
    if (at === -1 || immutable.some(column => row[column] !== rows[at]![column])
      || row.judge_model !== startup.model.model_id || (row.verdict !== "" && !VerdictSchema.safeParse(row.verdict).success)
      || (row.verdict_swapped !== "" && !VerdictSchema.safeParse(row.verdict_swapped).success)) {
      throw new Error("Returned verdict changes the admitted pair or judge identity");
    }
    offset = at + 1;
    const both = row.verdict !== "" && row.verdict_swapped !== "";
    const same = both && row.verdict === row.verdict_swapped;
    if (row.grammar_applied !== (both ? "True" : "False") || row.readings_agree !== (same ? "True" : "False")) {
      throw new Error("Returned verdict disagrees with its two readings");
    }
    if (both) valid++;
    if (same) agreed++;
  }
  const dealt = Count.parse(report.pairs_dealt);
  const abandoned = Count.parse(report.pairs_abandoned);
  const timeouts = Count.parse(report.pairs_timed_out);
  if (report.date !== identity.date || report.run_id !== identity.run_id || Number(report.work_part_index) !== identity.shard
    || dealt !== rows.length || Count.parse(report.pairs_valid) !== valid || Count.parse(report.pairs_agreed) !== agreed
    || Count.parse(report.pairs_refused) !== got.length - valid
    || abandoned + Count.parse(report.pairs_unreadable) + got.length !== dealt || timeouts > abandoned
    || (result.outcome === "nothing_to_do") !== (dealt === 0)
    || result.outcome === "completed" && abandoned !== timeouts) {
    throw new Error("Runner report does not account for the admitted work");
  }
  return {
    files: files.map((file, index) => ({ file, bytes: bytes[index]! })),
    completedCount: got.length,
  };
}

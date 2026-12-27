/** Verify the exact named results before they are admitted to the existing collector. */
import { readDeclaredCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import type { SimilarityResult, SimilarityStartup } from "./declare-similarity-shard";
import { TreeShardFileSchema, type PreparedTreeCase } from "./declare-tree-judge-files";
import { DRAW_COLUMNS, readPairCsv, readPreparedPairs, VERDICT_COLUMNS } from "./read-prepared-pairs";
import { decodeUtf8, VerdictSchema } from "./read-similarity-config";
import { isTreeAnswer } from "./render-tree-question";
import { readSimilarityRunner } from "./declare-similarity-runner-row";
import { ReasonText } from "./declare-similarity-reasons";
export { RUNNER_COLUMNS } from "./declare-similarity-runner-row";

/** Every tree reading answers one of this shard's cases, once, in a spelling that case can have. */
function verifyTreeFile(bytes: Buffer, startup: SimilarityStartup, cases: readonly PreparedTreeCase[]) {
  const { identity } = startup;
  const file = TreeShardFileSchema.parse(JSON.parse(decodeUtf8(bytes)));
  if (file.date !== identity.date || file.run_id !== identity.run_id || file.attempt !== identity.attempt
    || file.work_part_index !== identity.shard || file.judge_model !== startup.model.model_id) {
    throw new Error("Returned tree answers belong to another shard or judge");
  }
  const asked = new Map(cases.map(held => [held.case_id, held]));
  for (const reading of file.readings) {
    const held = asked.get(reading.case_id);
    asked.delete(reading.case_id);
    const keys = held?.subjects.map(subject => subject.story_key) ?? [];
    if (held === undefined || [reading.answer, reading.answer_swapped].some(
      answer => answer !== null && !isTreeAnswer(held.task, answer, keys))
      || reading.readings_agree !== (reading.answer !== null && reading.answer === reading.answer_swapped)) {
      throw new Error("Returned tree answer does not fit its case");
    }
  }
}

export async function verifySimilarityOutput(root: string, startup: SimilarityStartup, result: SimilarityResult,
  checked?: Awaited<ReturnType<typeof readPreparedPairs>>) {
  const { identity, trial } = startup;
  const { slots, invocation, rows, treeCases } = checked
    ?? await readPreparedPairs(root, identity, trial, identity.preparation_sha256);
  const files = [
    { path: slots.verdict, ...result.verdict_file }, { path: slots.runner, ...result.runner_file },
    ...(result.tree_file === null ? [] : [{ path: slots.tree_verdict, ...result.tree_file }]),
  ];
  const bytes = await Promise.all(files.map(file => readDeclaredCouncilFile(root, invocation, file)));
  const got = readPairCsv(bytes[0]!);
  const report = readSimilarityRunner(bytes[1]!);
  if (bytes[2] !== undefined) verifyTreeFile(bytes[2], startup, treeCases);
  let offset = 0;
  let valid = 0, agreed = 0;
  const immutable = DRAW_COLUMNS.filter(column => !VERDICT_COLUMNS.includes(column));
  for (const row of got) {
    for (const [verdict, reason] of [[row.verdict, row.verdict_reason], [row.verdict_swapped, row.verdict_swapped_reason]]) {
      if (reason !== "" && (!ReasonText.safeParse(reason).success || verdict !== "NO" && verdict !== "UNCLEAR")) {
        throw new Error("Returned reason needs bounded printable ASCII and a NO or UNCLEAR reading");
      }
    }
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
  const dealt = report.pairs_dealt;
  const abandoned = report.pairs_abandoned;
  const timeouts = report.pairs_timed_out ?? 0;
  if (report.date !== identity.date || report.run_id !== identity.run_id || Number(report.work_part_index) !== identity.shard
    || dealt !== rows.length || report.pairs_valid !== valid || report.pairs_agreed !== agreed
    || report.pairs_refused !== got.length - valid
    || abandoned + report.pairs_unreadable + got.length !== dealt || timeouts > abandoned
    || (result.outcome === "nothing_to_do") !== (dealt === 0 && result.tree_file === null)
    || result.outcome === "completed" && abandoned !== timeouts) {
    throw new Error("Runner report does not account for the admitted work");
  }
  return {
    files: files.map((file, index) => ({ file, bytes: bytes[index]! })),
    completedCount: got.length,
  };
}

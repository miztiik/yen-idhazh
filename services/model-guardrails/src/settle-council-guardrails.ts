/** Settle only the source tests and verdict bytes returned by admitted Council cells. */
import { CanaryVerdictRowContract, CanaryVerdictRowSchema } from "@idhazh/common-contracts";
import type { CanaryRunRow, CanaryVerdictRow, CouncilCell } from "@idhazh/common-contracts";
import { PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { readPreparedCanaryShard } from "./read-prepared-canary-shard";

const key = (date: string, run: string, canary: string) => JSON.stringify([date, run, canary]);
type Outcome = "completed" | "nothing_to_do" | "stopped_on_deadline";

export function readAdmittedCanaryGrades(
  cell: CouncilCell, rows: readonly CanaryRunRow[], verdict: Buffer | null, outcome: Outcome,
): CanaryVerdictRow[] {
  if (verdict === null) {
    if (rows.length === 0 && outcome === "nothing_to_do") return [];
    throw new PreparedWorkRefused("Guardrails grade file is missing from its admitted shard");
  }
  const text = verdict.toString("latin1");
  if (/[^\x00-\x7f]/.test(text) || (text !== "" && !text.endsWith("\n")) || outcome === "nothing_to_do") {
    throw new PreparedWorkRefused("Guardrails verdicts are not the admitted JSON lines");
  }
  let grades: CanaryVerdictRow[];
  try {
    grades = text === "" ? [] : text.slice(0, -1).split("\n").map(line => CanaryVerdictRowSchema.parse(JSON.parse(line)));
  } catch (cause) {
    throw new PreparedWorkRefused("Guardrails verdict bytes do not match their row contract", { cause });
  }
  if (grades.length > rows.length || (outcome === "completed" && grades.length !== rows.length)
    || grades.some((grade, index) => {
      const source = rows[index];
      return source === undefined || grade.run_id !== cell.run_id || grade.date !== cell.date
        || key(grade.date, grade.canary_run_id, grade.canary_id) !== key(source.date, source.run_id, source.canary_id);
    })) {
    throw new PreparedWorkRefused("Guardrails grades do not match their ordered saved source tests");
  }
  return grades;
}

export async function settleCouncilGuardrails(input: {
  root: string; cell: CouncilCell; trial: boolean; preparationHash: string;
  shards: readonly { cell: CouncilCell; files: ReadonlyMap<string, Buffer>; outcome: Outcome }[];
  save: (ledger: "canary-verdicts", contract: typeof CanaryVerdictRowContract,
    rows: readonly CanaryVerdictRow[], producer: string) => Promise<boolean>;
}) {
  if (input.shards.length === 0) {
    await readPreparedCanaryShard(input.root, input.cell, input.trial, input.preparationHash);
  }
  const grades: CanaryVerdictRow[] = [];
  for (const shard of input.shards) {
    const { slots, rows } = await readPreparedCanaryShard(input.root, shard.cell, input.trial, input.preparationHash);
    if (shard.files.size !== (shard.files.has(slots.verdict) ? 1 : 0)) {
      throw new PreparedWorkRefused("Guardrails shard returned an undeclared file");
    }
    grades.push(...readAdmittedCanaryGrades(shard.cell, rows, shard.files.get(slots.verdict) ?? null, shard.outcome));
  }
  return input.save("canary-verdicts", CanaryVerdictRowContract, grades, "stages.judge_model_guardrails");
}

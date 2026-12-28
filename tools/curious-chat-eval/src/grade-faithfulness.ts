/** How faithful is each answer to the stories it read, by the job's faithfulness scorer? */
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  BINDING_ENV, Binding, GROUP, LEASE_HEADER, SCORE_PATH, ScoreRequest, ScoreResult,
} from "../../../services/faithfulness-scorer/src/declare-faithfulness-api";
import { AnswerRunSchema, EVAL_RECORDS_VERSION, FaithfulnessFileSchema } from "./declare-eval-records";
import { ANSWERS_FILE, FAITHFULNESS_FILE, insideWorkspace, readRecords, writeRecords } from "./keep-run-files";
import { gradedAnswer, isAnswered } from "./score-chat-answers";

const MAX_RESPONSE_BYTES = 65_536;

/** Runs inside `run-faithfulness-task`, which owns the scorer and hands this process its lease. */
async function main(root: string, args: string[]) {
  const { values } = parseArgs({ args, options: { out: { type: "string" } } });
  const out = insideWorkspace(root, values.out ?? "");
  const run = await readRecords(root, out, ANSWERS_FILE, AnswerRunSchema);
  const bound = process.env[BINDING_ENV];
  if (bound === undefined) throw new Error("run this inside services/faithfulness-scorer's run-faithfulness-task");
  const binding = Binding.parse(JSON.parse(bound));
  const url = new URL(SCORE_PATH, apiOrigin(await loadHonoSettings(root, GROUP)));

  const grades: { case_id: string; score: number }[] = [];
  for (const record of run.records.filter(one => one.expect === "answer" && isAnswered(one))) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", [LEASE_HEADER]: binding.lease },
      body: JSON.stringify(ScoreRequest.parse({ source_text: record.premise, summary_text: gradedAnswer(record) })),
      redirect: "error",
      signal: AbortSignal.timeout(binding.request_timeout_ms),
    });
    if (response.status !== 200) throw new Error(`the scorer answered ${response.status} for ${record.case_id}`);
    const { score } = ScoreResult.parse(await readOwnedResponse(response, MAX_RESPONSE_BYTES));
    grades.push({ case_id: record.case_id, score });
    writeLogLine(JSON.stringify({ event: "curious-chat-eval.case.scored", case_id: record.case_id, score }));
  }
  await writeRecords(root, out, FAITHFULNESS_FILE,
    FaithfulnessFileSchema.parse({ version: EVAL_RECORDS_VERSION, grades }));
}

if (import.meta.main) await main(process.cwd(), process.argv.slice(2));

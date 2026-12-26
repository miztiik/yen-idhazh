/** Does each answer respond to its question, by the judge model this job serves? */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { z } from "zod";
import {
  AnswerRunSchema, EVAL_RECORDS_VERSION, RELEVANCE_VERDICTS, RelevanceFileSchema, type AnswerRecord,
  type RelevanceFile,
} from "./declare-eval-records";
import { ANSWERS_FILE, readRecords, RELEVANCE_FILE, insideWorkspace, writeRecords } from "./keep-run-files";
import { isAnswered, writeClaims } from "./score-chat-answers";

const PROMPT_PATH = "config/prompts/judge-digest-answer.txt";
const Verdict = z.strictObject({ reason: z.string(), verdict: z.enum(RELEVANCE_VERDICTS) });
const VERDICT_SCHEMA = {
  type: "object",
  properties: { reason: { type: "string", maxLength: 300 }, verdict: { type: "string", enum: [...RELEVANCE_VERDICTS] } },
  required: ["reason", "verdict"],
  additionalProperties: false,
};

function judgeTurn(record: AnswerRecord): string {
  const earlier = record.earlier_questions.map(question => `"${question}"`).join(", then ");
  return [
    earlier ? `Earlier questions: ${earlier}.` : "",
    `Question: ${record.question}`,
    `Answer:\n${untrustedBlock(writeClaims(record))}`,
  ].filter(Boolean).join("\n\n");
}

async function main(root: string, args: string[]) {
  const { values } = parseArgs({ args, options: { out: { type: "string" } } });
  const out = insideWorkspace(root, values.out ?? "");
  const run = await readRecords(root, out, ANSWERS_FILE, AnswerRunSchema);
  const system = (await Bun.file(join(root, PROMPT_PATH)).text()).trim();
  const { binding, client } = createBoundServingClient({ root });
  const model = binding.model_observation.model_id;

  const verdicts: RelevanceFile["verdicts"] = [];
  const keep = () => writeRecords(root, out, RELEVANCE_FILE,
    RelevanceFileSchema.parse({ version: EVAL_RECORDS_VERSION, judge_model: model, verdicts }));
  for (const record of run.records.filter(one => one.expect === "answer" && isAnswered(one))) {
    const reply = await client.complete({
      model,
      messages: [{ role: "system", content: system }, { role: "user", content: judgeTurn(record) }],
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0,
      max_tokens: 200,
      cache_prompt: true,
      response_format: { type: "json_schema", json_schema: { name: "relevance", strict: true, schema: VERDICT_SCHEMA } },
    });
    let judged: z.infer<typeof Verdict> | null = null;
    try {
      judged = Verdict.parse(JSON.parse(reply.choices[0]?.message.content ?? ""));
    } catch {
      judged = null;
    }
    verdicts.push({ case_id: record.case_id, verdict: judged?.verdict ?? null, reason: judged?.reason ?? "" });
    writeLogLine(JSON.stringify({
      event: "curious-chat-eval.case.judged", case_id: record.case_id, verdict: judged?.verdict ?? null,
    }));
    await keep();
  }
  await keep();
}

if (import.meta.main) await main(process.cwd(), process.argv.slice(2));

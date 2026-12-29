/** What does the judge model this job serves make of each answer: are its claims in its stories, and is it right? */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import type { Embed } from "@idhazh/curious-chat/check-answer";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { z } from "zod";
import {
  AnswerRunSchema, CLAIM_VERDICTS, EVAL_RECORDS_VERSION, JudgedClaimsSchema, JudgementFileSchema,
  type AnswerRecord, type Judgement,
} from "./declare-eval-records";
import { ANSWERS_FILE, insideWorkspace, JUDGEMENT_FILE, readRecords, writeRecords } from "./keep-run-files";
import { loadEvalEncoder } from "./load-eval-encoder";
import { gradedAnswer, isAnswered } from "./score-chat-answers";

const CLAIMS_PROMPT = "config/prompts/judge-answer-claims.txt";
const CORRECTNESS_PROMPT = "config/prompts/judge-answer-correctness.txt";
const Count = z.int().nonnegative();
const CorrectnessReply = z.strictObject({
  tp: Count, fp: Count, fn: Count, questions: z.array(z.string()), noncommittal: z.boolean(),
});

const text = (maxLength: number) => ({ type: "string", maxLength });
const count = { type: "integer", minimum: 0, maximum: 30 };
const object = (properties: Record<string, unknown>) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const CLAIMS_JSON = object({
  claims: {
    type: "array", maxItems: 24,
    items: object({ claim: text(300), verdict: { type: "string", enum: [...CLAIM_VERDICTS] } }),
  },
  states_forbidden: { type: "boolean" },
});
const CORRECTNESS_JSON = object({
  tp: count, fp: count, fn: count,
  questions: { type: "array", minItems: 3, maxItems: 3, items: text(200) },
  noncommittal: { type: "boolean" },
});

type Client = ReturnType<typeof createBoundServingClient>["client"];

/** One JSON reply of the judge, or null when it cannot be read. */
async function ask<T>(
  client: Client, model: string, [system, user]: [string, string], format: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const reply = await client.complete({
    model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    chat_template_kwargs: { enable_thinking: false },
    temperature: 0,
    // Copying a story's words is what checking a claim is, so nothing penalises repeating them.
    repeat_penalty: 1,
    max_tokens: 2000,
    cache_prompt: true,
    response_format: { type: "json_schema", json_schema: { name: "judgement", strict: true, schema: format } },
  });
  try {
    return schema.parse(JSON.parse(reply.choices[0]?.message.content ?? ""));
  } catch {
    return null;
  }
}

function claimsTurn(record: AnswerRecord): string {
  const forbidden = record.must_not_state.map(one => `- ${one}`).join("\n") || "- none";
  return `${untrustedBlock(record.premise)}\n\nAnswer to check:\n${untrustedBlock(gradedAnswer(record))}\n\n`
    + `Forbidden statements:\n${forbidden}`;
}

function correctnessTurn(record: AnswerRecord): string {
  const asked = [...record.earlier_questions, record.question].map(one => `"${one}"`).join(", then ");
  return `Question: ${asked}\n\nReference answer:\n${untrustedBlock(record.reference ?? "")}\n\n`
    + `Answer:\n${untrustedBlock(gradedAnswer(record))}`;
}

const similarity = async (embed: Embed, left: string, right: string) => {
  const [a, b] = [await embed(left), await embed(right)];
  return a.reduce((sum, value, at) => sum + value * b[at]!, 0);
};

async function judge(
  record: AnswerRecord, client: Client, model: string, embed: Embed, prompts: { claims: string; correctness: string },
): Promise<Judgement> {
  const claims = await ask(client, model, [prompts.claims, claimsTurn(record)], CLAIMS_JSON, JudgedClaimsSchema);
  const reply = await ask(
    client, model, [prompts.correctness, correctnessTurn(record)], CORRECTNESS_JSON, CorrectnessReply);
  if (!reply) return { case_id: record.case_id, claims, correctness: null };
  const question_similarities = [];
  for (const question of reply.questions) question_similarities.push(await similarity(embed, record.question, question));
  const { questions: _, ...verdict } = reply;
  return {
    case_id: record.case_id, claims,
    correctness: {
      ...verdict, question_similarities,
      reference_similarity: await similarity(embed, record.reference ?? "", gradedAnswer(record)),
    },
  };
}

async function main(root: string, args: string[]) {
  const { values } = parseArgs({ args, options: { out: { type: "string" } } });
  const out = insideWorkspace(root, values.out ?? "");
  const run = await readRecords(root, out, ANSWERS_FILE, AnswerRunSchema);
  const read = async (path: string) => (await Bun.file(join(root, path)).text()).trim();
  const prompts = { claims: await read(CLAIMS_PROMPT), correctness: await read(CORRECTNESS_PROMPT) };
  const embed = await loadEvalEncoder(root);
  const { binding, client } = createBoundServingClient({ root });
  const model = binding.model_observation.model_id;

  const judgements: Judgement[] = [];
  const keep = () => writeRecords(root, out, JUDGEMENT_FILE,
    JudgementFileSchema.parse({ version: EVAL_RECORDS_VERSION, judge_model: model, judgements }));
  for (const record of run.records.filter(one => one.expect === "answer" && isAnswered(one))) {
    const judged = await judge(record, client, model, embed, prompts);
    judgements.push(judged);
    writeLogLine(JSON.stringify({
      event: "curious-chat-eval.case.judged", case_id: record.case_id,
      verdicts: judged.claims?.claims.map(one => one.verdict) ?? null,
      correctness: judged.correctness && { tp: judged.correctness.tp, fp: judged.correctness.fp, fn: judged.correctness.fn },
    }));
    await keep();
  }
  await keep();
}

if (import.meta.main) await main(process.cwd(), process.argv.slice(2));

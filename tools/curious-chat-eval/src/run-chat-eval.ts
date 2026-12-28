/** Which answers does one ladder step give to the committed case set? */
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { writeStoryText } from "@idhazh/curious-chat/build-answer-prompt";
import { ChatBackgroundSchema, ChatCasesSchema, type ChatCase } from "@idhazh/curious-chat/chat-cases";
import { type BrowserChatSettings } from "@idhazh/curious-chat/chat-config";
import { splitAnswer, type Embed } from "@idhazh/curious-chat/check-answer";
import { gatherStories, type DigestReader } from "@idhazh/curious-chat/gather-stories";
import { loadChatModel, type LoadedChatModel, type ModelRuntimeEnv } from "@idhazh/curious-chat/load-chat-model";
import { outputLimit, recallFromMemory, runChatTurn } from "@idhazh/curious-chat/run-chat-turn";
import {
  AnswerRunSchema, DeviceClassSchema, EVAL_RECORDS_VERSION, RuntimeSchema, type AnswerRecord,
} from "./declare-eval-records";
import { ANSWERS_FILE, insideWorkspace, writeRecords } from "./keep-run-files";
import { loadEvalEncoder } from "./load-eval-encoder";
import { readCaseDigest } from "./read-case-digest";
import { readChatSettings } from "./read-chat-settings";

export const CASES_PATH = "tools/curious-chat-eval/curious-chat-cases.json";
export const BACKGROUND_PATH = "tools/curious-chat-eval/curious-chat-background.json";

async function answerCase(
  one: ChatCase, limit: number,
  { model, embed, settings, reader }: {
    model: LoadedChatModel; embed: Embed; settings: BrowserChatSettings; reader: DigestReader;
  },
): Promise<AnswerRecord> {
  const previous = one.earlier_turns.at(-1);
  // The case's newest story day stands for today.
  const today = one.stories.map(story => story.date).sort().at(-1)!;
  const { plan, count, stories } = await gatherStories(one.question, {
    earlier: previous ? { question: previous.question, cited: [] } : null, today, limit, settings,
  }, reader);
  const earlier = one.earlier_turns.map(turn => ({
    question: turn.question, supported: splitAnswer(turn.answer).map(sentence => sentence.text),
  }));
  const result = await runChatTurn(
    { question: one.question, kind: plan.kind, count, stories, earlier }, { model, embed, settings });
  const memory = one.expect === "not_in_digest" ? await recallFromMemory(one.question, { model, settings }) : null;
  // Every sentence against every story read, so the report can show where the support floor falls.
  const similarity: (number | null)[][] = [];
  for (const sentence of result.checked.sentences) {
    const vector = sentence.claim ? await embed(sentence.text) : null;
    similarity.push(vector === null ? [] : result.stories.map(story => story.vector === null
      ? null : story.vector.reduce((sum, value, at) => sum + value * vector[at]!, 0)));
  }
  return {
    case_id: one.id, kind: one.kind, expect: one.expect, question_kind: plan.kind, question: one.question,
    earlier_questions: one.earlier_turns.map(turn => turn.question),
    story_ids: result.stories.map(story => story.item_id), gold_item_ids: one.gold_item_ids,
    reference: one.reference, must_not_state: one.must_not_state,
    matched_ids: count?.matches.map(story => story.item_id) ?? [],
    premise: result.stories.map(story => writeStoryText(story, settings.story_chars_max)).join("\n\n"),
    prompt: result.prompt, answer: result.answer, refused: result.checked.refused,
    sentences: result.checked.sentences, story_similarity: similarity, timings: result.timings,
    memory_answer: memory?.answer ?? null, error: null,
  };
}

function failed(one: ChatCase, error: unknown): AnswerRecord {
  return {
    case_id: one.id, kind: one.kind, expect: one.expect, question_kind: "question", question: one.question,
    earlier_questions: one.earlier_turns.map(turn => turn.question), story_ids: [],
    gold_item_ids: one.gold_item_ids, reference: one.reference, must_not_state: one.must_not_state,
    matched_ids: [], premise: "", prompt: null, answer: "", refused: false,
    sentences: [], story_similarity: [], timings: null, memory_answer: null,
    error: error instanceof Error ? error.message : String(error),
  };
}

async function main(root: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      step: { type: "string" }, device: { type: "string" }, runtime: { type: "string" }, out: { type: "string" },
      cases: { type: "string", default: CASES_PATH }, background: { type: "string", default: BACKGROUND_PATH },
      only: { type: "string" },
    },
  });
  const settings = readChatSettings(root);
  const step = settings.ladder.find(one => one.id === values.step);
  if (!step) throw new Error(`--step must name a ladder step: ${settings.ladder.map(one => one.id).join(", ")}`);
  const device = DeviceClassSchema.parse(values.device);
  const out = insideWorkspace(root, values.out ?? `backend/var/curious-chat-eval/${step.id}-${device}`);
  const only = values.only ? new Set(values.only.split(",")) : null;
  const { cases } = ChatCasesSchema.parse(await Bun.file(join(root, values.cases)).json());
  const { stories: background } = ChatBackgroundSchema.parse(await Bun.file(join(root, values.background)).json());

  const { embed, floor } = await loadEvalEncoder(root);
  const vectors = new Map<string, readonly number[]>();
  let runtime: ModelRuntimeEnv | undefined;
  const started = performance.now();
  // A WebGPU step answers on this machine's GPU, a CPU step on native ONNX Runtime's CPU.
  const runtime_device = RuntimeSchema.parse(values.runtime ?? (step.device === "webgpu" ? "webgpu" : "cpu"));
  const model = await loadChatModel({ ...step, device: runtime_device }, env => {
    runtime = env;
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.remoteHost = `${settings.model_host}/`;
  });
  writeLogLine(JSON.stringify({
    event: "curious-chat-eval.model.loaded", step_id: step.id, runtime: runtime_device, revision: model.revision,
    seconds: Math.round((performance.now() - started) / 1000),
  }));
  const records: AnswerRecord[] = [];
  const limit = settings.stories_per_answer[device];
  const run = () => AnswerRunSchema.parse({
    version: EVAL_RECORDS_VERSION,
    model: { step_id: step.id, repo: step.repo, revision: model.revision, dtype: step.dtype, runtime: runtime_device },
    device_class: device,
    stories_limit: limit,
    settings: {
      support_floor: settings.support_floor, citation_move_margin: settings.citation_move_margin,
      context_tokens: settings.context_tokens,
      answer_tokens: outputLimit(step.max_output_tokens, settings, "answer"),
    },
    machine: {
      cpu: cpus()[0]?.model.trim() ?? "unknown", cores: cpus().length, memory_gib: Math.round(totalmem() / 2 ** 30),
      bun: Bun.version, transformers: runtime?.version ?? "unknown",
      onnxruntime: runtime?.backends.onnx.versions?.node ?? "unknown",
    },
    records,
  });
  for (const one of cases.filter(one => !only || only.has(one.id))) {
    const before = performance.now();
    const reader = await readCaseDigest(one, background, { embed, floor, vectors });
    const record = await answerCase(one, limit, { model, embed, settings, reader }).catch(error => failed(one, error));
    records.push(record);
    await writeRecords(root, out, ANSWERS_FILE, run());
    writeLogLine(JSON.stringify({
      event: "curious-chat-eval.case.answered", case_id: one.id, question_kind: record.question_kind,
      seconds: Math.round((performance.now() - before) / 1000), refused: record.refused,
      cites: record.sentences.map(sentence => sentence.cites),
      flags: [...new Set(record.sentences.flatMap(sentence => sentence.flags))],
      answer: record.answer, ...(record.error ? { error: record.error } : {}),
    }));
  }
}

if (import.meta.main) await main(process.cwd(), process.argv.slice(2));

/** Which answers does one ladder step give to the committed case set? */
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { writeStoryText } from "@idhazh/curious-chat/build-answer-prompt";
import { ChatBackgroundSchema, ChatCasesSchema, type ChatCase } from "@idhazh/curious-chat/chat-cases";
import type { BrowserChatSettings } from "@idhazh/curious-chat/chat-config";
import { splitAnswer, type Embed } from "@idhazh/curious-chat/check-answer";
import { classifyQuestion } from "@idhazh/curious-chat/classify-question";
import { loadChatModel, type LoadedChatModel, type ModelRuntimeEnv } from "@idhazh/curious-chat/load-chat-model";
import { loadJudges, type Judges } from "@idhazh/curious-chat/load-helper-models";
import { measureTurn } from "@idhazh/curious-chat/measure-turn";
import { rememberTurn } from "@idhazh/curious-chat/record-chat-turn";
import { answerLimit, runChatTurn, type TurnRequest } from "@idhazh/curious-chat/run-chat-turn";
import {
  AnswerRunSchema, DeviceClassSchema, EVAL_RECORDS_VERSION, RuntimeSchema, type AnswerRecord,
} from "./declare-eval-records";
import { ANSWERS_FILE, insideWorkspace, writeRecords } from "./keep-run-files";
import { loadEvalEncoder } from "./load-eval-encoder";
import { readCaseDigest } from "./read-case-digest";
import { readChatSettings } from "./read-chat-settings";
import { readEvalArm } from "./read-eval-arm";

export const CASES_PATH = "tools/curious-chat-eval/curious-chat-cases.json";
export const BACKGROUND_PATH = "tools/curious-chat-eval/curious-chat-background.json";

interface AnswerParts {
  model: LoadedChatModel;
  embed: Embed;
  judges: Judges;
  settings: BrowserChatSettings;
}

/** What the page remembers after the case's earlier turns: each answer's [n] marks cite its stories in order. */
function earlierTurns(one: ChatCase, settings: BrowserChatSettings): TurnRequest["earlier"] {
  return one.earlier_turns.reduce<TurnRequest["earlier"]>((earlier, turn) => {
    const stories = [...new Set(splitAnswer(turn.answer).flatMap(sentence => sentence.wrote))]
      .flatMap(number => one.stories[number - 1] ?? []);
    const { kind } = classifyQuestion(turn.question, earlier !== null, settings);
    const cited = stories.map(({ date, item_id }) => ({ date, item_id }));
    return rememberTurn(turn.question, { kind, cited, stories }, earlier, settings);
  }, null);
}

async function answerCase(
  one: ChatCase, budget: TurnRequest["budget"],
  reader: Parameters<typeof runChatTurn>[1]["reader"], { model, embed, judges, settings }: AnswerParts,
): Promise<AnswerRecord> {
  const result = await runChatTurn({
    budget, question: one.question, earlier: earlierTurns(one, settings),
    // The case's newest story day stands for today.
    today: one.stories.map(story => story.date).sort().at(-1)!,
  }, { model, judges, reader }, settings);
  const measured = result.prompt === null ? null : await measureTurn(
    { question: one.question, shown: result.shown, stories: result.stories },
    { model, embed, judges, settings, charsMax: budget.story_chars });
  return {
    case_id: one.id, kind: one.kind, expect: one.expect, question_kind: result.kind, question: one.question,
    earlier_questions: one.earlier_turns.map(turn => turn.question),
    outcome: result.trace.outcome, rewrite: result.trace.query?.rewrite ?? null,
    candidates: result.trace.candidates,
    story_ids: result.stories.map(story => story.item_id), gold_item_ids: one.gold_item_ids,
    reference: one.reference, must_not_state: one.must_not_state,
    matched_ids: result.count?.matches.map(story => story.item_id) ?? [],
    premise: result.stories.map(story => writeStoryText(story, budget.story_chars)).join("\n\n"),
    prompt: result.prompt, answer: result.answer, reasoning: result.reasoning,
    refused: measured?.checked.refused ?? false,
    sentences: measured?.checked.sentences ?? [], turn_metrics: measured?.metrics ?? null,
    stage_ms: result.trace.stage_ms, timings: result.timings, error: null,
  };
}

function failed(one: ChatCase, error: unknown): AnswerRecord {
  return {
    case_id: one.id, kind: one.kind, expect: one.expect, question_kind: "question", question: one.question,
    earlier_questions: one.earlier_turns.map(turn => turn.question), outcome: null, rewrite: null,
    candidates: [], story_ids: [], gold_item_ids: one.gold_item_ids, reference: one.reference,
    must_not_state: one.must_not_state, matched_ids: [], premise: "", prompt: null, answer: "", reasoning: null,
    refused: false, sentences: [], turn_metrics: null, stage_ms: {}, timings: null,
    error: error instanceof Error ? error.message : String(error),
  };
}

async function main(root: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      step: { type: "string" }, device: { type: "string" }, runtime: { type: "string" }, out: { type: "string" },
      arm: { type: "string", default: "full" },
      cases: { type: "string", default: CASES_PATH }, background: { type: "string", default: BACKGROUND_PATH },
      only: { type: "string" },
    },
  });
  const { ladder, helpers, ...committed } = readChatSettings(root);
  const settings = await readEvalArm(root, values.arm, committed);
  const step = ladder.find(one => one.id === values.step);
  if (!step) throw new Error(`--step must name a ladder step: ${ladder.map(one => one.id).join(", ")}`);
  const device = DeviceClassSchema.parse(values.device);
  const out = insideWorkspace(root, values.out ?? `backend/var/curious-chat-eval/${step.id}-${device}`);
  const only = values.only ? new Set(values.only.split(",")) : null;
  const { cases } = ChatCasesSchema.parse(await Bun.file(join(root, values.cases)).json());
  const { stories: background } = ChatBackgroundSchema.parse(await Bun.file(join(root, values.background)).json());

  const embed = await loadEvalEncoder(root);
  const vectors = new Map<string, readonly number[]>();
  let runtime: ModelRuntimeEnv | undefined;
  const fromHost = (env: ModelRuntimeEnv) => {
    runtime = env;
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.remoteHost = `${settings.model_host}/`;
  };
  const started = performance.now();
  // A WebGPU step answers on this machine's GPU, a CPU step on native ONNX Runtime's CPU.
  const runtime_device = RuntimeSchema.parse(values.runtime ?? (step.device === "webgpu" ? "webgpu" : "cpu"));
  const model = await loadChatModel({ ...step, device: runtime_device }, fromHost);
  const judges = await loadJudges(helpers, "cpu", fromHost);
  writeLogLine(JSON.stringify({
    event: "curious-chat-eval.model.loaded", step_id: step.id, runtime: runtime_device, revision: model.revision,
    helpers: judges.models, arm: values.arm, seconds: Math.round((performance.now() - started) / 1000),
  }));
  const records: AnswerRecord[] = [];
  const budget = settings.budgets[device];
  const run = () => AnswerRunSchema.parse({
    version: EVAL_RECORDS_VERSION,
    model: { step_id: step.id, repo: step.repo, revision: model.revision, dtype: step.dtype, runtime: runtime_device },
    device_class: device,
    arm: values.arm,
    helpers: judges.models,
    stories_limit: budget.stories,
    settings: {
      context_tokens: budget.context_tokens,
      answer_tokens: answerLimit(budget, settings.think ? model.reasoningTokens : 0),
      keep_logit: settings.rerank.keep_logit,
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
    const reader = await readCaseDigest(one, background, { embed, floor: settings.retrieve.similarity_floor, vectors });
    const record = await answerCase(one, budget, reader, { model, embed, judges, settings })
      .catch(error => failed(one, error));
    records.push(record);
    await writeRecords(root, out, ANSWERS_FILE, run());
    writeLogLine(JSON.stringify({
      event: "curious-chat-eval.case.answered", case_id: one.id, question_kind: record.question_kind,
      outcome: record.outcome, rewrite: record.rewrite, seconds: Math.round((performance.now() - before) / 1000),
      q: record.turn_metrics?.score ?? null, verdicts: record.sentences.map(sentence => sentence.verdict),
      answer: record.answer, ...(record.error ? { error: record.error } : {}),
    }));
  }
}

if (import.meta.main) await main(process.cwd(), process.argv.slice(2));

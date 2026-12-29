/** How does one shard answer its topic-tree questions, both ways round, before its deadline? */
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { TreeCaseKnobs } from "@idhazh/common-contracts/similarity-judge/settings";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { PlantedTreeCase, TreeJudgeTask } from "@idhazh/common-contracts";
import type { GenerateModelCompletionRequest, GenerateModelCompletionResponse } from "@idhazh/llama-serving/contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import {
  councilDestination, measureBytes, PreparedWorkRefused, readCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { TREE_FILE_VERSION, TreeShardFileSchema, type PreparedTreeCase, type TreeReading } from "./declare-tree-judge-files";
import { readChatContent } from "./read-chat-verdict";
import { decodeUtf8, type SimilarityConfig } from "./read-similarity-config";
import { readTreeCaseTexts } from "./read-tree-case-texts";
import {
  readTreeAnswer, renderTreeReadings, treeAnswerBytes, treeAnswerSchema, type TreeSubjectText,
} from "./render-tree-question";
import { CONFLICTING_CHAT_CONTROLS, createBoundedChat, IncompletePair, meter, ChatDeadline } from "./score-chat-pair";
import { shaText } from "./similarity-digests";

/** Changes when a question's rendering or its answer's shape changes, so the two can be told apart. */
export const TREE_QUESTION_VERSION = "2026-12-27";
/** A task whose rendering changed alone, so the other tasks' answers still count. */
const TASK_QUESTION_VERSIONS: Partial<Record<TreeJudgeTask, string>> = { event_join: "2026-12-29" };

export type TreePrompt = { system: string; reask: string };

export async function readTreePrompt(root: string, path: string): Promise<TreePrompt> {
  const source = decodeUtf8(await readCouncilFile(root, `config/${path}`)).replace(/\r\n?/g, "\n");
  const parts = source.split("[reask]\n");
  if (parts.length !== 2 || !parts.every(part => part.trim())) {
    throw new PreparedWorkRefused("A topic-tree prompt needs its system text and one re-ask");
  }
  return { system: parts[0]!.trim(), reask: parts[1]!.trim() };
}

type TreeJudgeConfig = Pick<SimilarityConfig, "model"> & {
  judge: Pick<SimilarityConfig["judge"], "judge_temperature" | "request_timeout_minutes" | "server_overrides">
    & { tree_cases: TreeCaseKnobs };
};

const budgetOf = (config: TreeJudgeConfig, task: TreeJudgeTask) => task === "block_grouping"
  ? config.judge.tree_cases.block_reasoning_budget_tokens : config.judge.tree_cases.reasoning_budget_tokens;

/** The request's fixed controls: what a verdict depends on besides its prompt. */
function treeControls(config: TreeJudgeConfig, task: TreeJudgeTask) {
  const { max_tokens: _max, ...sampling } = config.model.sampling;
  return {
    ...sampling,
    temperature: config.judge.judge_temperature,
    repeat_penalty: config.judge.tree_cases.repeat_penalty,
    budget: budgetOf(config, task),
  };
}

export function treePromptDigest(config: TreeJudgeConfig, task: TreeJudgeTask, prompt: TreePrompt): string {
  return shaText(canonicalSimilarityJson({
    version: TASK_QUESTION_VERSIONS[task] ?? TREE_QUESTION_VERSION, task, prompt, controls: treeControls(config, task),
  }, false));
}

export function treeChatRequest(
  config: TreeJudgeConfig, task: TreeJudgeTask, system: string, user: string, items: number,
) {
  const { model } = config;
  const { budget, ...sampling } = treeControls(config, task);
  if (budget > 0 && model.thinking_close === null) throw new Error("Topic-tree thinking requires a thinking preset");
  const controls = {
    model: model.id,
    max_tokens: budget + Buffer.byteLength(model.thinking_close ?? "") + treeAnswerBytes(task, items) + 1,
    n: 1, stream: false as const,
    cache_prompt: !Object.hasOwn({ ...model.server, ...config.judge.server_overrides }, "--no-cache-prompt"),
    response_format: { type: "json_schema" as const, json_schema: {
      name: `tree_${task}`, strict: true, schema: treeAnswerSchema(task, items),
    } },
    stop: [],
    ...buildReasoningRequestFields({
      chatTemplateKwargs: model.chat_template_kwargs, thinking: budget > 0, budgetTokens: budget > 0 ? budget : undefined,
    }),
    messages: [{ role: "system" as const, content: system }, { role: "user" as const, content: user }],
  };
  if (Object.keys(sampling).some(key => key in controls || CONFLICTING_CHAT_CONTROLS.has(key))) {
    throw new Error("The similarity sampler overrides a chat judge control");
  }
  return { ...sampling, ...controls } satisfies GenerateModelCompletionRequest;
}

export type TreeTransport = (
  request: ReturnType<typeof treeChatRequest>, signal?: AbortSignal,
) => Promise<GenerateModelCompletionResponse>;

/** The texts of each case's reports: a planted case's from its declaration, a real one's from the published days. */
export async function readCaseSubjects(
  root: string, cases: readonly PreparedTreeCase[], planted: readonly PlantedTreeCase[],
): Promise<Map<string, TreeSubjectText[]>> {
  const declared = new Map(planted.map(held => [held.case_id, held.subjects]));
  const published = await readTreeCaseTexts(root,
    cases.filter(held => held.planted_expected === null).flatMap(held => held.subjects));
  return new Map(cases.flatMap(held => {
    const subjects = held.planted_expected !== null
      ? declared.get(held.case_id)?.map(({ story_key, role, day, headline, summary }) =>
        ({ story_key, role, day, headline, summary }))
      : held.subjects.map(subject => {
        const text = published.get(subject.story_key);
        return text === undefined ? undefined : { ...subject, headline: text.headline, summary: text.summary };
      });
    if (subjects === undefined || subjects.some(subject => subject === undefined)) {
      writeEventLine({ event: "tree_case_unreadable", case_id: held.case_id });
      return [];
    }
    return [[held.case_id, subjects as TreeSubjectText[]] as const];
  }));
}

export type TreeJudgeWork = {
  config: TreeJudgeConfig;
  cases: readonly PreparedTreeCase[];
  prompts: Readonly<Record<TreeJudgeTask, TreePrompt>>;
  subjects: ReadonlyMap<string, TreeSubjectText[]>;
  transport: TreeTransport;
};

/** Ask every case, planted ones first so a short night still checks itself, until the deadline. */
export async function judgeTreeCases(work: TreeJudgeWork & {
  deadline: number; signal: AbortSignal; save: (readings: TreeReading[]) => Promise<void>;
}) {
  const { config, prompts, subjects, signal } = work;
  const { judge, model } = config;
  const timeoutMs = (judge.request_timeout_minutes ?? model.request_timeout_minutes) * 60_000;
  const chat = createBoundedChat({ deadline: work.deadline, signal, timeoutMs, transport: work.transport });
  const readings: TreeReading[] = [];
  const spent = meter();
  let outcome: "completed" | "nothing_to_do" | "stopped_on_deadline" = work.cases.length === 0 ? "nothing_to_do" : "completed";
  const order = [...work.cases].sort((a, b) => Number(a.planted_expected === null) - Number(b.planted_expected === null));
  for (const held of order) {
    const texts = subjects.get(held.case_id);
    if (texts === undefined) continue;
    const prompt = prompts[held.task];
    const [first, second] = renderTreeReadings(
      held.task, held.case_id, texts, prompt.reask, held.topic_name, held.claim);
    const cost = meter();
    try {
      const [answer, answerSwapped] = await chat.finish(cost, async () => {
        const answers: (string | null)[] = [];
        for (const reading of [first, second]) {
          const { reply } = await chat.ask(
            treeChatRequest(config, held.task, prompt.system, reading.user, texts.length), cost);
          const content = readChatContent(reply);
          answers.push(content === undefined ? null : readTreeAnswer(held.task, content, reading.keys));
        }
        return answers as [string | null, string | null];
      });
      readings.push({
        case_id: held.case_id, answer, answer_swapped: answerSwapped,
        readings_agree: answer !== null && answer === answerSwapped,
        prompt_digest: treePromptDigest(config, held.task, prompt), decode_seconds: cost.seconds,
      });
      await work.save(readings);
    } catch (error) {
      if (error instanceof ChatDeadline || error instanceof IncompletePair && error.deadline) {
        outcome = "stopped_on_deadline";
        break;
      }
      if (!(error instanceof IncompletePair)) throw error;
      writeEventLine({ event: "tree_case_timed_out", case_id: held.case_id });
    } finally {
      spent.calls += cost.calls;
      spent.tokensIn += cost.tokensIn;
      spent.tokensOut += cost.tokensOut;
      spent.seconds += cost.seconds;
    }
  }
  return {
    outcome, readings,
    model_calls: spent.calls, tokens_in: spent.tokensIn, tokens_out: spent.tokensOut, model_seconds: spent.seconds,
  };
}

/** One shard's tree verdict file, rewritten after every answer so a killed shard keeps what it did. */
export function treeShardWriter(input: {
  root: string; path: string; signal: AbortSignal;
  identity: { date: string; run_id: string; attempt: number; shard: number }; judge_model: string;
}) {
  let created = false;
  let bytes = Buffer.alloc(0);
  return {
    async save(readings: TreeReading[]) {
      bytes = Buffer.from(JSON.stringify(TreeShardFileSchema.parse({
        version: TREE_FILE_VERSION, date: input.identity.date, run_id: input.identity.run_id,
        attempt: input.identity.attempt, work_part_index: input.identity.shard, judge_model: input.judge_model, readings,
      })));
      const slot = await councilDestination(input.root, input.path, created);
      input.signal.throwIfAborted();
      await writeAtomically(slot, bytes);
      created = true;
    },
    proof: () => measureBytes(bytes),
  };
}

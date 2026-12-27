/** Temporary: how does the committed judge answer the planted relation cases and two stand-ins? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  listPlantedTreeCases, PlantedTreeCaseSchema, TreeJudgeTaskSchema, type TreeJudgeTask,
} from "@idhazh/common-contracts";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import type { PreparedTreeCase } from "../src/declare-tree-judge-files";
import { judgeTreeCases, readCaseSubjects, readTreePrompt, type TreePrompt } from "../src/judge-tree-cases";
import { SimilarityJudgeSchema } from "../src/read-similarity-config";

const root = process.cwd();
const json = async (path: string) => JSON.parse(await readFile(join(root, path), "utf8"));
const judge = SimilarityJudgeSchema.parse(await json("config/judges/content-similarity-judge.json"));
const { entry: model } = await readServingPreset({ configRoot: join(root, "config"), modelsFile: process.env.JUDGE_MODELS_FILE! });

const report = (role: "first" | "second", day: string, headline: string, summary: string) =>
  ({ role, day, headline, summary });
const standIns = [
  { id: "arrest-after-robbery", task: "relation", expected: "YES", basis: "An arrest over a robbery continues it",
    reports: [
      report("first", "2026-12-12", "Police arrest man over Harbour Street jewellery robbery",
        "Detectives said on Saturday they arrested a 34-year-old man in connection with last week's robbery."),
      report("second", "2026-12-05", "Armed robbers raid Harbour Street jeweller",
        "Two armed robbers took watches and rings from a jewellery shop on Harbour Street on Friday."),
    ] },
  { id: "weekly-price-series", task: "relation", expected: "NO", basis: "Two weeks of one price series",
    reports: [
      report("first", "2026-12-14", "Gold price today in Kelby: 14 December",
        "Ten grams of 24-carat gold cost 61,200 in Kelby on Monday."),
      report("second", "2026-12-07", "Gold price today in Kelby: 7 December",
        "Ten grams of 24-carat gold cost 60,900 in Kelby on Monday."),
    ] },
];
const planted = listPlantedTreeCases([
  ...SimilarityCanariesSchema.parse(await json("config/judges/content-similarity-canaries.json")).tree_cases
    .filter(held => held.task === "relation"),
  ...standIns.map(held => PlantedTreeCaseSchema.parse(held)),
]);
const cases: PreparedTreeCase[] = planted.map(held => ({
  case_id: held.case_id, task: held.task, shard: 0, planted_expected: held.expected,
  subjects: held.subjects.map(({ story_key, day, role }) => ({ story_key, day, role })),
}));
const prompts = Object.fromEntries(await Promise.all(TreeJudgeTaskSchema.options.map(async task =>
  [task, await readTreePrompt(root, judge.tree_cases.prompt_files[task])] as const))) as Record<TreeJudgeTask, TreePrompt>;

const controller = new AbortController();
const serving = createBoundServingClient({ root, signal: controller.signal });
const replies: { case_id: string | null; content: unknown; reasoning: unknown; finish_reason: unknown }[] = [];
const result = await judgeTreeCases({
  config: { judge, model }, cases, prompts, subjects: await readCaseSubjects(root, cases, planted),
  signal: controller.signal, deadline: performance.now() + 75 * 60_000,
  transport: async (request, signal) => {
    const user = request.messages[1]!.content as string;
    const asked = planted.find(held => held.subjects.every(subject => user.includes(subject.headline)))?.case_id ?? null;
    const reply = await serving.client.complete(request, signal ?? controller.signal);
    const choice = reply.choices[0]!;
    replies.push({ case_id: asked, content: choice.message.content, reasoning: choice.message.reasoning_content,
      finish_reason: choice.finish_reason });
    process.stdout.write(`${JSON.stringify(replies.at(-1))}\n`);
    return reply;
  },
  save: async readings => { process.stdout.write(`answered ${readings.length} of ${cases.length}\n`); },
});

const summary = {
  model: model.id, outcome: result.outcome,
  cases: planted.map(held => {
    const reading = result.readings.find(row => row.case_id === held.case_id);
    return { case_id: held.case_id, expected: held.expected, answer: reading?.answer ?? null,
      answer_swapped: reading?.answer_swapped ?? null,
      seconds: reading === undefined ? null : Math.round(reading.decode_seconds) };
  }),
  replies,
};
await mkdir(join(root, "backend/var/tmp-try"), { recursive: true });
await writeFile(join(root, "backend/var/tmp-try/judge.json"), JSON.stringify(summary, null, 2));
for (const row of summary.cases) process.stdout.write(`${JSON.stringify(row)}\n`);

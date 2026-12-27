/** Temporary: how does the committed judge answer the planted name_coverage cases and two stand-ins? */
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

const standIns = [
  { id: "name-covers-another-angle", task: "name_coverage", expected: "YES",
    basis: "A ban on shipping AI processors is an export control", topic_name: "Chip Export Controls",
    reports: [{ role: "held_out", day: "2026-12-16", headline: "Chip maker barred from shipping AI processors abroad",
      summary: "The government stopped a chip maker from exporting its most advanced AI processors." }] },
  { id: "name-misses-a-strike", task: "name_coverage", expected: "NO",
    basis: "A dock strike is no part of Space Launches", topic_name: "Space Launches",
    reports: [{ role: "foil", day: "2026-12-16", headline: "Dockworkers begin strike at the country's largest port",
      summary: "Cargo stopped moving as thousands of dockworkers walked out over pay." }] },
];
const planted = listPlantedTreeCases([
  ...SimilarityCanariesSchema.parse(await json("config/judges/content-similarity-canaries.json")).tree_cases
    .filter(held => held.task === "name_coverage"),
  ...standIns.map(held => PlantedTreeCaseSchema.parse(held)),
]);
const cases: PreparedTreeCase[] = planted.map(held => ({
  case_id: held.case_id, task: held.task, shard: 0, planted_expected: held.expected, topic_name: held.topic_name,
  subjects: held.subjects.map(({ story_key, day, role }) => ({ story_key, day, role })),
}));
const prompts = Object.fromEntries(await Promise.all(TreeJudgeTaskSchema.options.map(async task =>
  [task, await readTreePrompt(root, judge.tree_cases.prompt_files[task])] as const))) as Record<TreeJudgeTask, TreePrompt>;

const controller = new AbortController();
const serving = createBoundServingClient({ root, signal: controller.signal });
const replies: { case_id: string | null; content: unknown; reasoning: unknown; finish_reason: unknown }[] = [];
let asked: string | null = null;
const result = await judgeTreeCases({
  config: { judge, model }, cases, prompts, subjects: await readCaseSubjects(root, cases, planted),
  signal: controller.signal, deadline: performance.now() + 75 * 60_000,
  transport: async (request, signal) => {
    const user = request.messages[1]!.content as string;
    asked = planted.find(held => user.includes(held.subjects[0]!.headline))?.case_id ?? null;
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
      answer_swapped: reading?.answer_swapped ?? null, seconds: reading === undefined ? null : Math.round(reading.decode_seconds) };
  }),
  replies,
};
await mkdir(join(root, "backend/var/tmp-try"), { recursive: true });
await writeFile(join(root, "backend/var/tmp-try/judge.json"), JSON.stringify(summary, null, 2));
for (const row of summary.cases) process.stdout.write(`${JSON.stringify(row)}\n`);

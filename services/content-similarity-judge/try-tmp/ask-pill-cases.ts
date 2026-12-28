/** Temporary: how does the committed judge answer the planted pill_check cases and two harder stand-ins? */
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

const report = (role: "new_report" | "member", day: string, headline: string, summary: string) =>
  ({ role, day, headline, summary });
const standIns = [
  { id: "pill-later-development", task: "pill_check", expected: "YES",
    basis: "A casualty leaving hospital is a later development of the collapse",
    topic_name: "Footbridge over the Aller collapses in Brenwick",
    reports: [
      report("member", "2026-12-09", "Brenwick orders footbridge checks after collapse",
        "Engineers will inspect every footbridge in Brenwick after the Aller footbridge fell."),
      report("new_report", "2026-12-11", "Cyclist hurt in footbridge fall leaves hospital",
        "The cyclist injured when the Brenwick footbridge gave way has been discharged."),
    ] },
  { id: "pill-same-actor-other-subject", task: "pill_check", expected: "NO",
    basis: "A new research lab is no part of export controls", topic_name: "Chip Export Controls",
    reports: [
      report("member", "2026-12-15", "Government tightens rules on exporting advanced chips",
        "New rules require a licence to ship the most advanced chips abroad."),
      report("new_report", "2026-12-18", "Chip maker opens research lab for battery materials",
        "The chip maker said its new lab will study materials for longer-lasting batteries."),
    ] },
];
const planted = listPlantedTreeCases([
  ...SimilarityCanariesSchema.parse(await json("config/judges/content-similarity-canaries.json")).tree_cases
    .filter(held => held.task === "pill_check"),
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
const newest = (id: string) => planted.find(held => held.case_id === id)!.subjects.find(s => s.role === "new_report")!;
const result = await judgeTreeCases({
  config: { judge, model }, cases, prompts, subjects: await readCaseSubjects(root, cases, planted),
  signal: controller.signal, deadline: performance.now() + 40 * 60_000,
  transport: async (request, signal) => {
    const user = request.messages[1]!.content as string;
    const asked = planted.find(held => user.includes(newest(held.case_id).headline))?.case_id ?? null;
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

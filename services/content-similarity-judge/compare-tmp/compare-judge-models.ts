/** Temporary: how does one served model answer the planted tree cases and 30 labelled story pairs? */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listPlantedTreeCases, TreeJudgeTaskSchema, type TreeJudgeTask } from "@idhazh/common-contracts";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import type { PreparedTreeCase, TreeReading } from "../src/declare-tree-judge-files";
import { judgeTreeCases, readTreePrompt, type TreePrompt } from "../src/judge-tree-cases";
import { SimilarityJudgeSchema } from "../src/read-similarity-config";
import type { TreeSubjectText } from "../src/render-tree-question";

const root = process.cwd();
const json = async (path: string) => JSON.parse(await readFile(join(root, path), "utf8"));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const judge = SimilarityJudgeSchema.parse(await json("config/judges/content-similarity-judge.json"));
const modelsFile = process.env.COMPARE_MODELS_FILE!;
const { entry: model } = await readServingPreset({ configRoot: join(root, "config"), modelsFile });
const planted = listPlantedTreeCases(SimilarityCanariesSchema.parse(
  await json("config/judges/content-similarity-canaries.json")).tree_cases);
const prompts = Object.fromEntries(await Promise.all(TreeJudgeTaskSchema.options.map(async task =>
  [task, await readTreePrompt(root, judge.tree_cases.prompt_files[task])] as const))) as Record<TreeJudgeTask, TreePrompt>;

type Report = { day: string; title: string; summary: string; url: string };
const pairs = (await json("corpus/encoder-comparison-1/judgments/pairs.json")).rows as { id: string; a: Report; b: Report }[];
const labels = new Map((await readFile(join(root, "corpus/encoder-comparison-1/judgments/verdicts.jsonl"), "utf8"))
  .split("\n").filter(line => line.trim()).map(line => JSON.parse(line) as { pair_id: string; verdict: string })
  .map(row => [row.pair_id, row.verdict]));
const chosen = ["same", "different"].flatMap(verdict => pairs.filter(pair => labels.get(pair.id) === verdict
  && pair.a.url !== pair.b.url).sort((x, y) => sha(x.id).localeCompare(sha(y.id))).slice(0, 15));

const cases: PreparedTreeCase[] = [];
const subjects = new Map<string, TreeSubjectText[]>();
for (const held of planted) {
  cases.push({ case_id: held.case_id, task: held.task, shard: 0, planted_expected: held.expected,
    subjects: held.subjects.map(({ story_key, day, role }) => ({ story_key, day, role })) });
  subjects.set(held.case_id, held.subjects.map(({ story_key, role, day, headline, summary }) =>
    ({ story_key, role, day, headline, summary })));
}
for (const pair of chosen) {
  const texts = ([["first", pair.a], ["second", pair.b]] as const).map(([role, report]) =>
    ({ story_key: sha(report.url), role, day: report.day, headline: report.title, summary: report.summary }));
  cases.push({ case_id: `pair-${pair.id}`, task: "same_occurrence", shard: 0, planted_expected: null,
    subjects: texts.map(({ story_key, day, role }) => ({ story_key, day, role })) });
  subjects.set(`pair-${pair.id}`, texts);
}

const out = join(root, "backend/var/compare");
await mkdir(out, { recursive: true });
let reasoned = 0, replies = 0, finished: TreeReading[] = [];

function summarise(readings: TreeReading[], outcome: string) {
  const byCase = new Map(readings.map(reading => [reading.case_id, reading]));
  const caught = planted.filter(held => byCase.get(held.case_id)?.answer === held.expected
    && byCase.get(held.case_id)?.answer_swapped === held.expected);
  const answered = readings.filter(reading => reading.answer !== null && reading.answer_swapped !== null);
  const pairAnswers = chosen.flatMap(pair => {
    const reading = byCase.get(`pair-${pair.id}`);
    const gold = labels.get(pair.id) === "same" ? "YES" : "NO";
    return reading === undefined ? [] : [{ gold, reading }];
  });
  const agreeBoth = (gold: string) => pairAnswers.filter(held => held.gold === gold
    && held.reading.answer === gold && held.reading.answer_swapped === gold).length;
  const perReading = pairAnswers.flatMap(held => [held.reading.answer, held.reading.answer_swapped]
    .map(answer => answer === held.gold)).filter(Boolean).length;
  const seconds = readings.map(reading => reading.decode_seconds).sort((a, b) => a - b);
  return {
    model: model.id, outcome, asked: cases.length, answered_cases: readings.length,
    planted: planted.length, planted_caught: caught.length,
    planted_missed: planted.filter(held => !caught.includes(held)).map(held => held.case_id),
    same_answer: answered.filter(reading => reading.readings_agree).length, both_readable: answered.length,
    pairs: pairAnswers.length, pair_readings_agreeing_with_label: perReading,
    same_pairs_agreed_both_ways: agreeBoth("YES"), different_pairs_agreed_both_ways: agreeBoth("NO"),
    median_seconds_a_case: seconds[Math.floor(seconds.length / 2)] ?? null,
    total_minutes: seconds.reduce((total, value) => total + value, 0) / 60,
    replies, replies_with_reasoning: reasoned,
    answers: Object.fromEntries(readings.map(reading => [reading.case_id, [reading.answer, reading.answer_swapped]])),
  };
}

const controller = new AbortController();
const serving = createBoundServingClient({ root, signal: controller.signal });
const result = await judgeTreeCases({
  config: { judge, model }, cases, prompts, subjects, signal: controller.signal,
  deadline: performance.now() + Number(process.env.COMPARE_MINUTES ?? "300") * 60_000,
  transport: async (request, signal) => {
    const reply = await serving.client.complete(request, signal ?? controller.signal);
    replies++;
    if (reply.choices[0]?.message?.reasoning_content) reasoned++;
    return reply;
  },
  save: async readings => {
    finished = readings;
    await writeFile(join(out, "summary.json"), JSON.stringify(summarise(readings, "partial"), null, 2));
    process.stdout.write(`answered ${readings.length} of ${cases.length}\n`);
  },
});
const summary = summarise(result.readings.length ? result.readings : finished, result.outcome);
await writeFile(join(out, "summary.json"), JSON.stringify(summary, null, 2));
process.stdout.write(`${JSON.stringify(summary)}\n`);
if (process.env.GITHUB_STEP_SUMMARY) {
  await writeFile(process.env.GITHUB_STEP_SUMMARY, "```json\n" + JSON.stringify(summary, null, 2) + "\n```\n", { flag: "a" });
}

/** Ask topic-tree cases both ways round with recorded replies, and let one missed planted case void a night. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify } from "csv-stringify/sync";
import {
  listPlantedTreeCases, listTrustedRuns, parseGrouping, TreeJudgeTaskSchema,
  type TreeJudgeTask,
} from "@idhazh/common-contracts";
import { GenerateModelCompletionResponseSchema } from "@idhazh/llama-serving/contracts";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import { SimilarityStartupSchema } from "../src/declare-similarity-shard";
import { TreeShardFileSchema, type PreparedTreeCase } from "../src/declare-tree-judge-files";
import { judgeTreeCases, readTreePrompt, type TreePrompt, type TreeTransport } from "../src/judge-tree-cases";
import { prepareTreeCases } from "../src/prepare-tree-cases";
import { DRAW_COLUMNS, similaritySlots, VERDICT_COLUMNS } from "../src/read-prepared-pairs";
import { SimilarityJudgeSchema } from "../src/read-similarity-config";
import { renderTreeReadings, type TreeSubjectText } from "../src/render-tree-question";
import { prepareSimilarityJudge } from "../src/score-prepared-pairs";
import { settleTreeVerdicts } from "../src/settle-tree-verdicts";
import { verifySimilarityOutput } from "../src/verify-similarity-output";
import { capturedWrites, ROOT, withScratch } from "./similarity-settlement-fixtures";

const JUDGE_PATH = "config/judges/content-similarity-judge.json";
const CANARY_PATH = "config/judges/content-similarity-canaries.json";
const judge = SimilarityJudgeSchema.parse(JSON.parse(await readFile(join(ROOT, JUDGE_PATH), "utf8")));
const canaries = SimilarityCanariesSchema.parse(JSON.parse(await readFile(join(ROOT, CANARY_PATH), "utf8")));
const planted = listPlantedTreeCases(canaries.tree_cases);
const { entry: model } = await readServingPreset({ configRoot: join(ROOT, "config"), modelsFile: judge.models_file });
const prompts = Object.fromEntries(await Promise.all(TreeJudgeTaskSchema.options.map(async task =>
  [task, await readTreePrompt(ROOT, judge.tree_cases.prompt_files[task])] as const))) as Record<TreeJudgeTask, TreePrompt>;

const key = (text: string) => createHash("sha256").update(text).digest("hex");
const day = "2026-12-20";
const report = (role: TreeSubjectText["role"], headline: string): TreeSubjectText =>
  ({ story_key: key(headline), role, day, headline, summary: `${headline} in detail.` });
const reply = (content: unknown) => GenerateModelCompletionResponseSchema.parse({
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(content) } }],
  usage: { prompt_tokens: 100, completion_tokens: 8 },
});

/** The number each headline carries in a numbered question. */
function numbering(user: string, headlines: readonly string[]) {
  const items = user.split(/^(\d+)\.\n/m).slice(1);
  return new Map(headlines.map(headline => {
    const at = items.findIndex((part, index) => index % 2 === 1 && part.includes(headline));
    return [headline, Number(items[at - 1])] as const;
  }));
}

/** A recorded model: each task has one known right answer, spelled against the question's own numbering. */
function recordedModel(answers: { blocks: string[][]; odd: string; verdict: (user: string) => string }) {
  const asked: { task: string; user: string }[] = [];
  const transport: TreeTransport = async request => {
    const task = request.response_format.json_schema.name.replace("tree_", "");
    const user = request.messages[1]!.content;
    asked.push({ task, user });
    if (task === "block_grouping") {
      const numbers = numbering(user, answers.blocks.flat());
      return reply(Object.fromEntries(answers.blocks.flatMap((group, event) =>
        group.map(headline => [String(numbers.get(headline)), { event: event + 1, occurrence: numbers.get(headline) }]))));
    }
    if (task === "odd_event") return reply({ odd: numbering(user, [answers.odd]).get(answers.odd) });
    return reply({ verdict: answers.verdict(user) });
  };
  return { asked, transport };
}

const casesOf = (entries: readonly {
  case_id: string; task: TreeJudgeTask; subjects: TreeSubjectText[]; expected?: string; topic_name?: string;
  claim?: string;
}[]) => ({
  cases: entries.map(({ case_id, task, subjects, expected, topic_name, claim }): PreparedTreeCase => ({
    case_id, task, shard: 0, planted_expected: expected ?? null, topic_name: topic_name ?? null, claim: claim ?? null,
    subjects: subjects.map(({ story_key, role }) => ({ story_key, role, day })),
  })),
  subjects: new Map(entries.map(entry => [entry.case_id, entry.subjects])),
});

test("each case is asked both ways round, planted first, and a block reply becomes reference groups", async () => {
  const bridge = ["Bridge opens in Alba", "Alba bridge sees first traffic", "Museum reopens in Cato"];
  const odd = ["Rates held in Brisa", "Brisa rate debate", "Brisa lending slows", "Brisa banks report", "Brisa savers react"];
  const known = planted.find(held => held.task === "same_occurrence")!;
  const work = casesOf([
    { case_id: "block-1", task: "block_grouping", subjects: bridge.map(headline => report("block", headline)) },
    { case_id: "odd-1", task: "odd_event", subjects: [...odd.map(headline => report("member", headline)),
      report("intruder", "Storm closes Cato port")] },
    { case_id: known.case_id, task: known.task, expected: known.expected,
      subjects: known.subjects.map(({ story_key, role, headline, summary }) => ({ story_key, role, day, headline, summary })) },
    { case_id: "name-1", task: "name_coverage", topic_name: "Alba Bridges",
      subjects: [report("held_out", "Alba bridge sees first traffic")] },
    { case_id: "pill-1", task: "pill_check", topic_name: "Alba Bridges",
      subjects: [report("member", "Alba bridge design approved"), report("new_report", "Alba bridge sees first traffic")] },
    { case_id: "fact-1", task: "fact_check", claim: "Where: Alba",
      subjects: [report("member", "Alba bridge sees first traffic"), report("member", "Alba opens its bridge")] },
  ]);
  const model_ = recordedModel({
    blocks: [bridge.slice(0, 2), bridge.slice(2)], odd: "Storm closes Cato port", verdict: () => known.expected,
  });
  const result = await judgeTreeCases({
    config: { judge, model }, ...work, prompts, transport: model_.transport,
    deadline: performance.now() + 60_000, signal: new AbortController().signal, save: async () => {},
  });

  expect(result.outcome).toBe("completed");
  expect(model_.asked.map(one => one.task)).toEqual(["same_occurrence", "same_occurrence", "block_grouping",
    "block_grouping", "odd_event", "odd_event", "name_coverage", "name_coverage", "pill_check", "pill_check",
    "fact_check", "fact_check"]);
  for (const pair of [0, 2, 4, 6, 8, 10]) expect(model_.asked[pair]!.user).not.toBe(model_.asked[pair + 1]!.user);
  for (const { user } of model_.asked) {
    expect(user).toContain("<<<UNTRUSTED_SOURCE_TEXT>>>");
    expect(user).not.toMatch(
      /intruder|member|planted|same_occurrence|held_out|foil|name_coverage|new_report|pill_check|fact_check/);
  }
  // The name is fenced like a headline, and the second reading puts the headline first.
  const [first, second] = model_.asked.slice(6, 8).map(one => one.user);
  expect(first).toContain("Topic name:\n<<<UNTRUSTED_SOURCE_TEXT>>>\nAlba Bridges");
  expect(second!.indexOf("Headline:")).toBeLessThan(second!.indexOf("Topic name:"));
  const [pill, pillSwapped] = model_.asked.slice(8, 10).map(one => one.user);
  expect(pill).toContain("Subject name:\n<<<UNTRUSTED_SOURCE_TEXT>>>\nAlba Bridges");
  expect(pill).toContain("Other headlines of the subject:\n<<<UNTRUSTED_SOURCE_TEXT>>>\nAlba bridge design approved");
  expect(pillSwapped!.indexOf("Report:")).toBeLessThan(pillSwapped!.indexOf("Subject name:"));
  // So is the answer a fact check asks about, and the second reading puts the reports first.
  const [claimed, claimedSwapped] = model_.asked.slice(10).map(one => one.user);
  expect(claimed).toContain("Answer:\n<<<UNTRUSTED_SOURCE_TEXT>>>\nWhere: Alba");
  expect(claimedSwapped!.indexOf("Reports:")).toBeLessThan(claimedSwapped!.indexOf("Answer:"));
  const answers = new Map(result.readings.map(reading => [reading.case_id, reading]));
  expect(answers.get("fact-1")).toMatchObject({ answer: known.expected, readings_agree: true });
  expect(answers.get("name-1")).toMatchObject({ answer: known.expected, readings_agree: true });
  expect(answers.get(known.case_id)).toMatchObject({ answer: known.expected, readings_agree: true });
  expect(answers.get("odd-1")).toMatchObject({ answer: key("Storm closes Cato port"), readings_agree: true });
  const block = answers.get("block-1")!;
  expect(block.readings_agree).toBe(true);
  const grouping = parseGrouping(block.answer!);
  expect(grouping.events.map(group => group.length).sort()).toEqual([1, 2]);
  expect(grouping.events.find(group => group.length === 2)!.sort()).toEqual([key(bridge[0]!), key(bridge[1]!)].sort());
  expect(grouping.occurrences.map(group => group.length)).toEqual([1, 1, 1]);
});

test("a relation question shows two reports both ways round and the recorded answer is kept", async () => {
  const linked = planted.find(held => held.task === "relation" && held.expected === "YES")!;
  const work = casesOf([{ case_id: linked.case_id, task: linked.task, expected: linked.expected,
    subjects: linked.subjects.map(({ story_key, role, headline, summary }) => ({ story_key, role, day, headline, summary })) }]);
  const model_ = recordedModel({ blocks: [], odd: "", verdict: () => "YES" });
  const result = await judgeTreeCases({
    config: { judge, model }, ...work, prompts, transport: model_.transport,
    deadline: performance.now() + 60_000, signal: new AbortController().signal, save: async () => {},
  });
  const [first, second] = model_.asked.map(one => one.user);
  const [inquiry, collapse] = linked.subjects.map(subject => subject.headline);
  expect(first!.indexOf(inquiry!)).toBeLessThan(first!.indexOf(collapse!));
  expect(second!.indexOf(collapse!)).toBeLessThan(second!.indexOf(inquiry!));
  expect(model_.asked.map(one => one.task)).toEqual(["relation", "relation"]);
  expect(result.readings).toMatchObject([{ answer: "YES", answer_swapped: "YES", readings_agree: true }]);
});

test("an event question names the first report in both readings, apart from the event's other reports", () => {
  const [founder, later, next] = ["Dam bursts in Alba", "Alba opens shelters", "Alba dam inquiry ordered"];
  const readings = renderTreeReadings("event_join", "join-1",
    [report("new_report", next), report("founder", founder), report("newest", later)], "Again?");
  for (const { user } of readings) {
    expect(user).toMatch(new RegExp(`First report:\\nPublished ${day}:\\n[^\\n]*\\n${founder}`));
    expect(user.indexOf("Other reports:")).toBeGreaterThan(user.indexOf(founder));
    expect(user.indexOf(later)).toBeGreaterThan(user.indexOf("Other reports:"));
  }
  expect(readings[0].user.indexOf("First report:")).toBeLessThan(readings[0].user.indexOf("New report:"));
  expect(readings[1].user.indexOf("New report:")).toBeLessThan(readings[1].user.indexOf("First report:"));
});

test("a night counts only when every planted case came back right both ways", async () => {
  const known = planted.filter(held => held.task === "same_occurrence");
  const expected = new Map(known.map(held => [held.case_id, held.expected]));
  const file = (run_id: string, miss: boolean) => Buffer.from(JSON.stringify(TreeShardFileSchema.parse({
    version: "2026-12-27", date: day, run_id, attempt: 1, work_part_index: 0, judge_model: model.id,
    readings: [...known.map((held, index) => {
      const answer = miss && index === 0 ? "UNCLEAR" : held.expected;
      return { case_id: held.case_id, answer, answer_swapped: held.expected, readings_agree: answer === held.expected,
        prompt_digest: key("prompt"), decode_seconds: 60 };
    }), { case_id: "drawn-1", answer: "YES", answer_swapped: "NO", readings_agree: false,
      prompt_digest: key("prompt"), decode_seconds: 60 }],
  })));
  const prepared = {
    version: "2026-12-27" as const, date: day, run_id: `${day}-1`, attempt: 1, shards: 1,
    cases: casesOf([...known.map(held => ({ case_id: held.case_id, task: held.task, expected: held.expected,
      subjects: [report("first", "A"), report("second", "B")] })),
      { case_id: "drawn-1", task: "same_occurrence" as const,
        subjects: [report("first", "C"), report("second", "D")] }]).cases,
  };
  const rows: Record<string, unknown>[] = [];
  for (const [run, miss] of [[`${day}-1`, false], [`${day}-2`, true]] as const) {
    const { writes, save } = capturedWrites();
    const cell = { date: day, run_id: run, attempt: 1, git_sha: "a".repeat(40),
      judge_id: "content-similarity-judge", shard: 0, shards: 1 };
    await settleTreeVerdicts({ configRoot: join(ROOT, "config"), cell, prepared, save,
      files: [{ shard: 0, bytes: file(run, miss) }] });
    const [verdicts, metrics] = writes;
    rows.push(...verdicts!.rows);
    const value = (id: string) => metrics!.rows.find(row => row.metric_id === id);
    expect(value("judge_planted_caught")).toMatchObject({
      numerator: miss ? known.length - 1 : known.length, denominator: known.length, population: "live" });
    expect(value("judge_unresolved_share")).toMatchObject({ numerator: 1, denominator: 1 });
    expect(value("judge_minutes")).toMatchObject({ numerator: known.length + 1, denominator: 1 });
  }
  expect([...listTrustedRuns(rows as never, expected)]).toEqual([`${day}-1`]);
});

test("a night draws only unjudged cases, with the latest draw run's planted ones", async () => {
  const [yes, no] = planted.filter(held => held.task === "same_occurrence");
  const caseRow = (case_id: string, date: string, expected: string | null, task: TreeJudgeTask = "same_occurrence") => ({
    version: "2026-12-27", date, run_id: `${date}-1`, case_id, task,
    subject_ids: expected === null ? ["first", "second"].map(role =>
      ({ story_key: key(`${case_id}-${role}`), day, role, story_cluster_id: null, event_id: null })) : [],
    features: [], day_gap: 0, sampling_probability: expected === null ? 0.5 : 1, planted_expected: expected,
    window: "live",
  });
  const verdictRow = (run_id: string, case_id: string, answer: string) => ({
    version: "2026-12-27", date: day, run_id, case_id, judge_model: model.id, prompt_digest: key("prompt"),
    answer, answer_swapped: answer, readings_agree: true, decode_seconds: 1,
  });
  const ledgers: Record<string, unknown[]> = {
    "topic-tree-cases": [caseRow(yes!.case_id, "2026-12-19", yes!.expected), caseRow(no!.case_id, day, no!.expected),
      caseRow("judged-well", day, null), caseRow("judged-in-a-void-run", day, null), caseRow("never-judged", day, null)],
    "topic-tree-verdicts": [
      verdictRow(`${day}-1`, yes!.case_id, yes!.expected), verdictRow(`${day}-1`, "judged-well", "YES"),
      verdictRow(`${day}-2`, no!.case_id, "UNCLEAR"), verdictRow(`${day}-2`, "judged-in-a-void-run", "YES"),
    ],
  };
  const cases = await prepareTreeCases({
    date: day, shards: 2, knobs: judge.tree_cases, planted,
    readLedger: async ledger => ({ complete: true, rows: (ledgers[ledger] ?? []).map(row =>
      ({ date: day, run_id: `${day}-1`, attempt: 1, row: row as Record<string, unknown> })) }),
  });
  expect(cases.map(held => held.case_id)).toEqual([no!.case_id, "judged-in-a-void-run", "never-judged"]);
  expect(cases.map(held => held.shard)).toEqual([0, 1, 0]);
});

test("a name, pill or fact check carries its name or answer to the shard, planted or drawn", async () => {
  const known = planted.find(held => held.task === "name_coverage")!;
  const fact = planted.find(held => held.task === "fact_check")!;
  const row = (
    case_id: string, expected: string | null, task: TreeJudgeTask, asked: { topic_name?: string; claim?: string },
    roles = [task === "fact_check" ? "member" : "held_out"],
  ) => ({
    version: "2026-12-29", date: day, run_id: `${day}-1`, case_id, task, features: [], day_gap: 0,
    sampling_probability: 1, planted_expected: expected, window: "live", ...asked,
    subject_ids: expected === null
      ? roles.map(role => ({ story_key: key(`${case_id}-${role}`), day, role, story_cluster_id: "c", event_id: null })) : [],
  });
  const cases = await prepareTreeCases({
    date: day, shards: 1, knobs: judge.tree_cases, planted,
    readLedger: async ledger => ({ complete: true, rows: (ledger === "topic-tree-cases" ? [
      row(known.case_id, known.expected, "name_coverage", {}), row(fact.case_id, fact.expected, "fact_check", {}),
      row("drawn-name", null, "name_coverage", { topic_name: "River Flooding" }),
      row("drawn-pill", null, "pill_check", { topic_name: "River Flooding" }, ["new_report", "member"]),
      row("drawn-fact", null, "fact_check", { claim: "Who: Anita Desai" }),
    ] : []).map(held => ({ date: day, run_id: `${day}-1`, attempt: 1, row: held })) }),
  });
  expect(cases.map(held => [held.case_id, held.topic_name, held.claim, held.subjects.length]).sort())
    .toEqual([
      [known.case_id, known.topic_name, null, 1], [fact.case_id, null, fact.claim, 2],
      ["drawn-name", "River Flooding", null, 1], ["drawn-pill", "River Flooding", null, 2],
      ["drawn-fact", null, "Who: Anita Desai", 1],
    ].sort());
});

test("a shard answers its pairs and then its tree cases, and returns files that verify", async () => {
  await withScratch(async root => {
    const write = async (path: string, bytes: string | Buffer) => {
      const target = join(root, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    };
    const pointer = JSON.parse(await readFile(join(ROOT, "config/cluster-stories/settings.json"), "utf8"));
    const app = JSON.parse(await readFile(join(ROOT, "config/idhazh.json"), "utf8"));
    for (const path of ["config/cluster-stories/settings.json", pointer.recipe_file, CANARY_PATH, JUDGE_PATH,
      "config/llama-serving.json", "config/idhazh.json", `config/${judge.models_file}`,
      `config/${app.prompt_files.compare_articles}`,
      ...Object.values(judge.tree_cases.prompt_files).map(prompt => `config/${prompt}`)]) {
      await write(path, await readFile(join(ROOT, path)));
    }
    await write("config/llm_council.json", '{"shards":1}');
    const cell = { date: day, run_id: `${day}-1`, attempt: 1, git_sha: "a".repeat(40),
      judge_id: "content-similarity-judge" as const, shard: 0, shards: 1 };
    const slots = similaritySlots(cell, false);
    const invocation = `backend/var/council/${slots.invocation}`;
    const items = [{ source_url: "https://example.test/a", title: "Bridge", summary: "A bridge opened Monday." },
      { source_url: "https://example.test/b", title: "Museum", summary: "A museum reopened Tuesday." }];
    await write("frontend/public/digest/2026/12/20/digest.json", JSON.stringify({ date: day, items }));
    const [left, right] = items.map(item => measureBytes(Buffer.from(item.source_url)).sha256).sort();
    const fixture = JSON.parse(await readFile(join(ROOT,
      "tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json"), "utf8"));
    const draw = Buffer.from(stringify([{ ...Object.fromEntries(DRAW_COLUMNS.map(name => [name, ""])), ...fixture,
      ...Object.fromEntries(VERDICT_COLUMNS.map(name => [name, name === "readings_agree" ? "False" : ""])),
      date: day, run_id: cell.run_id, work_part_index: "0", left_url_key: left, right_url_key: right,
      pair_key: measureBytes(Buffer.from(left! + right!)).sha256,
      slice_pairs_usable: "", sampling_chance: "", stratum_completed_count: "", stratum_agreed_count: "",
    }], { header: true, columns: [...DRAW_COLUMNS] }));
    const tree = Buffer.from(JSON.stringify({ version: "2026-12-27", date: day, run_id: cell.run_id, attempt: 1, shards: 1,
      cases: [{ case_id: "drawn-1", task: "same_occurrence", shard: 0, planted_expected: null,
        subjects: [{ story_key: left, day, role: "first" }, { story_key: right, day, role: "second" }] }] }));
    const { shard: _shard, ...receiptCell } = cell;
    const receipt = Buffer.from(JSON.stringify({ ...receiptCell, version: "2026-11-05", state: "ready", files: [
      { path: slots.legacy, ...measureBytes(draw) }, { path: slots.tree_cases, ...measureBytes(tree) }] }));
    await write(`${invocation}/${slots.legacy}`, draw);
    await write(`${invocation}/${slots.tree_cases}`, tree);
    await write(`${invocation}/${slots.receipt}`, receipt);
    const preset = await readFile(join(ROOT, "config", judge.models_file));
    const startup = SimilarityStartupSchema.parse({
      identity: { ...cell, preparation_sha256: measureBytes(receipt).sha256 }, trial: false,
      deadline_uptime_ms: councilHostUptimeMs() + 60_000,
      model: { model_id: model.id, models_file: judge.models_file, preset_sha256: measureBytes(preset).sha256,
        weights_sha256: "b".repeat(64), server_overrides: judge.server_overrides },
    });
    const worker = await prepareSimilarityJudge(root, startup, async () => reply({ verdict: "NO" }));
    const signal = new AbortController().signal;
    const pairs = await worker.judge(undefined, signal);
    const answered = await worker.judgeTree(undefined, signal);
    expect(answered).toMatchObject({ outcome: "completed", model_calls: 2 });
    const result = { ...pairs, model_calls: pairs.model_calls + answered.model_calls, tree_file: answered.tree_file };
    const verified = await verifySimilarityOutput(root, startup, result);
    expect(verified).toBeDefined();
    const filed = TreeShardFileSchema.parse(JSON.parse(await readFile(join(root, invocation, slots.tree_verdict), "utf8")));
    expect(filed.readings).toMatchObject([{ case_id: "drawn-1", answer: "NO", readings_agree: true }]);

    const forged = Buffer.from(JSON.stringify({ ...filed, readings: [{ ...filed.readings[0]!, case_id: "other" }] }));
    await writeFile(join(root, invocation, slots.tree_verdict), forged);
    await expect(verifySimilarityOutput(root, startup, { ...result, tree_file: measureBytes(forged) }))
      .rejects.toThrow("does not fit its case");
  });
});

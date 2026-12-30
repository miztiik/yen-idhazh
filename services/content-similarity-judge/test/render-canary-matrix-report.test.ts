/** Does the report count, weigh and queue what it declares, pick by its rule, and keep hostile text inert? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { HOST_HARDWARE_VERSION } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { LINE_REPLAY_VERSION, LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import "../src/canary-matrix-report-client.js";
import { MATRIX_VERSION, type MatrixInput, type MatrixReading, type MatrixResult } from "../src/declare-canary-matrix";
import { RULINGS_VERSION, RulingsSchema } from "../src/declare-canary-report";
import { narrowByRuling } from "../src/estimate-fold-lines";
import { DEFAULT_CONFIG_DIR } from "../src/freeze-similarity-evaluation";
import { queueRulings, type QueueCandidate } from "../src/queue-canary-rulings";
import { admitMatrixResult, matrixInputDigest, matrixSchedule, readMatrixInput, readMatrixSettings } from "../src/read-canary-matrix";
import type { Answer, Verdict } from "../src/read-canary-answers";
import { findPublishedSides, type PublishedDay } from "../src/read-published-sides";
import { renderCanaryMatrixReport } from "../src/render-canary-matrix-report";
import type { Truth } from "../src/resolve-pair-truth";
import { pickJudge, scoreJudges, type ScoredCase } from "../src/score-canary-matrix";
import { selectNearLinePairs } from "../src/select-canary-matrix-cli";
import { summarizeCanaryReport, unreadRuleFolds, type ReportFiles } from "../src/summarize-canary-report";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const key = (name: string) => sha(`https://example.test/${name}`);
const HOSTILE_TITLE = '"><img src=x onerror=alert(1)>';
const HOSTILE_SUMMARY = "</script><script>alert(2)</script> A fire.";

const replayPair = (name: string, score: number, chance: number, nightly: Verdict = "NO"): LineReplayDay["pairs"][number] => ({
  pair_key: sha(name), left_url_key: key(`${name}-a`), right_url_key: key(`${name}-b`), cosine: 0.9,
  rescaled_score: score, headline: false, judged: { sampling_chance: chance, verdict: nightly, verdict_swapped: nightly },
  together: { rules: [true, false], one_line: [false, false] },
});
const chances: Record<string, number> = { fire: 0.5, vote: 0.25, match: 0.5, sport: 0.1 };
const day = LineReplayDay.parse({
  version: LINE_REPLAY_VERSION, date: "2026-12-20", trusted: true, line_values: [0.85, 0.9],
  pairs: [replayPair("fire", 0.86, 0.5), replayPair("vote", 0.83, 0.25), replayPair("match", 0.81, 0.5),
    replayPair("sport", 0.95, 0.1, "YES")],
  folded_items: { rules: [3, 1], one_line: [1, 0] },
});
const published: PublishedDay = {
  date: "2026-12-20",
  items: ["fire", "vote", "match", "sport"].flatMap(name => ["a", "b"].map(side => ({
    source_url: `https://example.test/${name}-${side}`, title: `${HOSTILE_TITLE} ${name}`,
    summary: `${HOSTILE_SUMMARY} ${name}`, published_at: "2026-12-20T08:00:00Z",
  }))),
};
const readDay = async (date: string) => date === published.date ? published : null;

async function freezeTwoOfThree() {
  const { near_line } = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const limited = { ...near_line, pairs: 2 };
  const cases = selectNearLinePairs([day], limited);
  const input = await readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40),
    casesText: JSON.stringify(cases), readDay });
  return { input: { ...input, settings: { ...input.settings, near_line: limited } }, picked: cases.pairs.map(pair => pair.pair_key) };
}

const measured = { request_sha256: "e".repeat(64), wall_ms: 1000, finish: "stop", prompt_tokens: 1,
  completion_tokens: 1, thought_tokens: null, timings: null, thinking: "" };
const accepted = (verdict: Verdict, reason = "Different dates."): MatrixReading => ({ state: "accepted", ...measured,
  answer: JSON.stringify({ verdict, reason }), verdict, reason, reason_cleaned: false, reason_other_characters: false });
const refused = (verdict: Verdict, reason: string): MatrixReading =>
  ({ state: "invalid", ...measured, answer: JSON.stringify({ verdict, reason }), refusal: "reason_characters" });

function result(input: MatrixInput, at: number, slice: number, read: (id: string) => MatrixReading): MatrixResult {
  const model = input.settings.models[at]!;
  return admitMatrixResult(input, {
    version: MATRIX_VERSION, input_sha256: matrixInputDigest(input), git_sha: input.git_sha, run_id: "1", attempt: 1,
    model: model.key, slice, slices: input.slices, model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: model.models_file, model_id: model.key, preset_sha256: "b".repeat(64),
      files: [{ repo: "example/model", file: "weights.gguf", revision: "a".repeat(40), byte_count: 1,
        content_id: { kind: "sha256", digest: "c".repeat(64) } }],
    },
    runtime: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "d".repeat(64) },
    host: { version: HOST_HARDWARE_VERSION, date: "2026-12-29", run_id: "2026-12-29-1", job: "measure",
      pipeline_name: "test", task_name: "case-matrix", shard: slice, cpu_model: "Test CPU" },
    runner_image: null, server: { "--ctx-size": 16384 }, context_tokens: 16384, reasoning: input.settings.reasoning,
    reason_max_chars: 140, max_tokens: 1022, proof: "proved",
    slots: matrixSchedule(input, slice).map(one => ({ model: model.key, case_id: one.id, cohort: one.cohort,
      reading_order: one.reading_order, host: "Test CPU", reading: read(one.id) })),
  });
}

async function reportFiles() {
  const { input, picked } = await freezeTwoOfThree();
  const [apart, split] = picked as [string, string];
  const results = input.settings.models.flatMap((_, at) => Array.from({ length: input.slices }, (__, slice) =>
    result(input, at, slice, id => {
      if (id === apart) return at === 1 ? refused("NO", "</td><script>alert(3)</script> caf\u00e9") : accepted("NO");
      if (id === split) return accepted(at === 0 ? "YES" : "NO", 'See <a href="https://evil.test">this</a>.');
      return accepted("NO");
    })));
  const { report } = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const sides = await findPublishedSides(unreadRuleFolds([day], input.settings.near_line), 36, readDay);
  const files: ReportFiles = {
    input, input_sha256: matrixInputDigest(input), results, days: [day], settings: report!, today: 0.85, cases: input.cases,
    outsideSides: new Map([...sides].map(([pair, { left, right }]) => [pair, [left, right] as const])),
    rulings: { version: RULINGS_VERSION, rulings: [] },
  };
  return { files, apart, split };
}

const assets = async () => ({
  css: await Bun.file(new URL("../src/canary-matrix-report.css", import.meta.url)).text(),
  client: await Bun.file(new URL("../src/canary-matrix-report-client.js", import.meta.url)).text(),
});

test("each judged pair stands for its pick and sampling weight, and unknown pairs widen the range", async () => {
  const { files, apart, split } = await reportFiles();
  const names = Object.fromEntries(Object.keys(chances).map(name => [sha(name), name]));
  const weightOf = (id: string) => 1.5 / chances[names[id]!]!;
  const model = summarizeCanaryReport(files, new Date("2026-12-29T08:00:00Z"));
  expect(model.picked).toMatchObject({ eligible: 3, picked: 2 });
  const pairs = new Map(model.cases.flatMap(one => one.pair ? [[one.id, one.pair] as const] : []));
  expect(pairs.get(apart)).toMatchObject({ truth: "different", source: "judges", weight: weightOf(apart) });
  expect(pairs.get(split)).toMatchObject({ truth: "unknown", source: "judges", weight: weightOf(split) });
  expect(model.outside).toEqual([expect.objectContaining({ key: sha("sport"), truth: "same", source: "nightly", weight: 10 })]);
  const total = weightOf(apart) + weightOf(split) + 10;
  expect(model.queue.map(entry => entry.pair.weight)).toEqual([10, ...[weightOf(apart), weightOf(split)].sort((a, b) => b - a)]);
  const splitAt = model.queue.findIndex(entry => entry.key === split);
  expect(model.queue.map(entry => entry.narrows_to))
    .toEqual(model.queue.map((_, at) => at < splitAt ? 100 * weightOf(split) / total : 0));
  const today = () => summarizeCanaryReport(files, new Date()).lines.find(line => line.arm === "rules" && line.value === 0.85)!;
  expect(today()).toMatchObject({
    stories: 3, checked: 3, folded: total,
    wrong: { low: weightOf(apart), high: weightOf(apart) + weightOf(split) }, repeats: { low: 10, high: 10 + weightOf(split) },
  });
  files.rulings!.rulings.push({ pair_key: split, ruling: "same" });
  expect(today()).toMatchObject({
    wrong: { low: weightOf(apart), high: weightOf(apart) }, repeats: { low: 10 + weightOf(split), high: 10 + weightOf(split) },
  });
});

test("a refused reason still counts, answers stay hidden until ruled, and hostile text stays inert offline", async () => {
  const { files, apart, split } = await reportFiles();
  const model = summarizeCanaryReport(files, new Date("2026-12-29T08:00:00Z"));
  expect(model.judges[1]!.states.refused).toBe(1);
  expect(model.cases.find(one => one.id === apart)!.answers[1]).toMatchObject({ state: "refused", verdict: "NO" });
  expect(model.queue.map(entry => entry.key).sort()).toEqual([apart, split, sha("sport")].sort());
  const page = await renderCanaryMatrixReport(model, [], await assets());
  expect(page).not.toMatch(/<script>alert|<img|<a href="https?:|\s(src|href)\s*=\s*["']?https?:/u);
  expect(page).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
  expect(page.match(/<script/gu)).toHaveLength(2);
  const script = page.split("<script>")[1]!.split("</script>")[0]!;
  expect(page).toContain(`script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`);
  expect(page).toContain("default-src 'none'");
  expect(page).not.toMatch(/<[a-z][^>]*\sstyle=/iu);
  expect(page).toContain("No judge read this pair.");
  for (const hidden of [`<tr data-mask="${sha("sport")}" class="blind">`, `<li data-mask="${split}" class="blind">`]) {
    expect(page).toContain(hidden);
  }
  const today = model.lines.find(line => line.arm === "rules" && line.value === 0.85)!;
  expect(page).toContain(`<rect class="range" x="${(100 * today.wrong.low / today.folded).toFixed(1)}"`);

  const ruled = summarizeCanaryReport({ ...files, rulings: { version: RULINGS_VERSION, rulings: [{ pair_key: split, ruling: "same" }] } }, new Date());
  const after = await renderCanaryMatrixReport(ruled, [], await assets());
  expect(after).not.toContain(`data-mask="${split}" class="blind"`);
});

test("a half-finished run shows pending slices and still queues the pairs not every judge has read", async () => {
  const { files, apart, split } = await reportFiles();
  const half = summarizeCanaryReport({ ...files, results: files.results.slice(0, 5) }, new Date());
  expect(half.coverage.readings_done).toBeLessThan(half.coverage.readings_total);
  expect(half.progress.filter(cell => cell.pending > 0 && cell.run === null).length).toBeGreaterThan(0);
  expect(half.queue.map(entry => entry.key).sort()).toEqual([apart, split, sha("sport")].sort());
});

test("the queue takes folding pairs not every judge called the same, heaviest first up to its limit", () => {
  const pair = (name: string, weight: number, more: Partial<QueueCandidate> = {}): QueueCandidate =>
    ({ key: sha(name), weight, folds: true, all_same: false, ...more });
  const pairs = [pair("light", 1), pair("tie-one", 5), pair("same", 99, { all_same: true }), pair("heavy", 9),
    pair("apart", 50, { folds: false }), pair("tie-two", 5)];
  const order = queueRulings(pairs, 3);
  expect(order[0]).toBe(sha("heavy"));
  expect(order.slice(1).sort()).toEqual([sha("tie-one"), sha("tie-two")].sort());
  expect(queueRulings([...pairs].reverse(), 3)).toEqual(order);
});

test("ruling narrows today's range only by the unknown pairs that fold today", () => {
  const pair = (name: string, truth: Truth, weight: number, today: boolean) =>
    ({ key: name, truth, weight, together: { rules: [today], one_line: [today] } });
  const pairs = [pair("known", "same", 70, true), pair("unknown", "unknown", 30, true),
    pair("elsewhere", "unknown", 50, false)];
  expect(narrowByRuling(pairs, 0, ["elsewhere", "unknown", "known"])).toEqual([30, 0, 0]);
});

test("the current judge stays unless another gets four more ruled pairs right and passes the planted case", () => {
  const answer = (verdict: Verdict): Answer => ({ state: "accepted", verdict, reason: "r", seconds: 1 });
  const models = [{ key: "now", name: "Now", current: true }, { key: "next", name: "Next", current: false }];
  const cases = (ahead: number, planted: Verdict): ScoredCase[] => [
    ...Array.from({ length: 10 }, (_, i): ScoredCase => ({ id: `p${i}`, cohort: "near_line", expected: null, ruling: "same",
      answers: [answer(i < 3 ? "YES" : "NO"), answer(i < 3 + ahead ? "YES" : "NO")] })),
    { id: "planted", cohort: "known", expected: "NO", ruling: null, answers: [answer("NO"), answer(planted)] },
  ];
  const pick = (ahead: number, planted: Verdict) => pickJudge(scoreJudges(models, cases(ahead, planted), "planted"), 4);
  expect(pick(3, "NO")).toMatchObject({ model: "now", replaces: false, best: { margin: 3, common: 10 } });
  expect(pick(4, "NO")).toMatchObject({ model: "next", replaces: true });
  expect(pick(5, "YES")).toMatchObject({ model: "now", replaces: false, best: { margin: 5, planted: "failed" } });
});

test("the rulings the page exports are the rulings the renderer reads", () => {
  const { rulingsDocument } = (globalThis as unknown as {
    matrixReportClient: { rulingsDocument(version: string, rulings: Record<string, string>): unknown };
  }).matrixReportClient;
  const exported = rulingsDocument(RULINGS_VERSION, { [sha("b")]: "skip", [sha("a")]: "same", [sha("c")]: "maybe" });
  expect(RulingsSchema.parse(JSON.parse(JSON.stringify(exported))).rulings).toEqual(
    [sha("a"), sha("b")].sort().map(pair_key => ({ pair_key, ruling: pair_key === sha("a") ? "same" : "skip" })));
});

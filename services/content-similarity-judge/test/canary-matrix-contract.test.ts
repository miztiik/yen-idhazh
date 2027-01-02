/** Does the judge comparison ask what it declares, keep failed text, and keep fetched text out of job commands? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { HOST_HARDWARE_VERSION } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { SimilarityPairRowSchema } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { LINE_REPLAY_VERSION, LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import type { CompletionResponse } from "../../serve-onnx/src/declare-serving-contracts";
import { loadServerModel, loadServingSettings } from "../../serve-onnx/src/load-serving-settings";
import { askMatrixPair, buildMatrixRequest, type MatrixClient } from "../src/ask-matrix-pair";
import { mergeReportRuns } from "../src/comparison-report/merge-report-runs";
import { MATRIX_VERSION, matrixModelFile, type MatrixInput, type MatrixResult } from "../src/declare-canary-matrix";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "../src/freeze-similarity-evaluation";
import { SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import { streamedReplyLog } from "../src/log-streamed-reply";
import { proveOnnxThinking } from "../src/prove-onnx-thinking";
import { matrixProofPair } from "../src/prove-matrix-thinking";
import {
  admitMatrixResult, matrixInputDigest, matrixSchedule, readMatrixEvidence, readMatrixInput, readMatrixSettings,
} from "../src/read-canary-matrix";
import type { PublishedDay } from "../src/read-published-sides";
import { buildOnnxMatrixRequest, onnxMatrixClient } from "../src/request-onnx-matrix-pair";
import { selectNearLinePairs } from "../src/select-canary-matrix-cli";
import { selectDrawnPairs } from "../src/select-drawn-pairs-cli";
import { selectNamedPairs } from "../src/select-named-pairs-cli";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const yesOrNoCanaries = async () => SimilarityCanariesSchema.parse(await Bun.file(
  `${DEFAULT_CONFIG_DIR}/judges/content-similarity-canaries.json`).json()).pairs.filter(one => one.expected !== "UNCLEAR").length;
const key = (name: string) => sha(`https://example.test/${name}`);
const pair = (name: string, score: number): LineReplayDay["pairs"][number] => ({
  pair_key: sha(name), left_url_key: key(`${name}-a`), right_url_key: key(`${name}-b`), cosine: 0.9,
  rescaled_score: score, headline: false,
  judged: { sampling_chance: 0.5, verdict: "NO", verdict_swapped: "NO" }, together: { rules: [true], one_line: [false] },
});
const day = (date: string, pairs: LineReplayDay["pairs"], trusted = true): LineReplayDay => LineReplayDay.parse({
  version: LINE_REPLAY_VERSION, date, trusted, line_values: [0.85], pairs, folded_items: { rules: [1], one_line: [0] },
});
const published = (date: string, names: readonly string[], text = date): PublishedDay => ({
  date, items: names.map(name => ({
    source_url: `https://example.test/${name}`, title: `Title ${name}`, summary: `${name} as of ${text}.`,
    published_at: `${date}T08:00:00Z`,
  })),
});

test("the pick skips untrusted days, keeps 0.80 to 0.92 and counts a pair once", async () => {
  const { near_line } = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const inRange = Array.from({ length: 5 }, (_, i) => pair(`kept-${i}`, 0.85));
  const days = [
    day("2026-12-21", [pair("low", 0.799), pair("high", 0.921), pair("edge", 0.92), inRange[0]!]),
    day("2026-12-20", [...inRange, pair("edge-low", 0.8)]),
    day("2026-12-22", [pair("untrusted", 0.85)], false),
  ];
  const cases = selectNearLinePairs(days, { ...near_line, pairs: 3 });
  expect(cases.eligible).toBe(7);
  const ranked = ["kept-0", "kept-1", "kept-2", "kept-3", "kept-4", "edge", "edge-low"]
    .map(name => sha(name)).sort((a, b) => sha(a) < sha(b) ? -1 : 1);
  expect(cases.pairs.map(one => one.pair_key)).toEqual(ranked.slice(0, 3));
  expect(cases.days).toContainEqual({ date: "2026-12-22", trusted: false, eligible: 0 });
  expect(selectNearLinePairs([...days].reverse(), near_line).pairs.find(one => one.pair_key === sha("kept-0"))?.date)
    .toBe("2026-12-20");
});

async function freezeFull(): Promise<MatrixInput> {
  const { near_line } = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const casesText = JSON.stringify(selectNearLinePairs([day("2026-12-20", [pair("fire", 0.86), pair("vote", 0.83)])], near_line));
  const days = new Map([
    ["2026-12-18", published("2026-12-18", ["fire-a", "vote-a"])],
    ["2026-12-19", published("2026-12-19", ["fire-b", "vote-b"])],
    ["2026-12-20", published("2026-12-20", ["fire-a"], "the judged day")],
  ]);
  return readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40), casesText,
    readDay: async date => days.get(date) ?? null });
}

test("a full run asks every YES or NO canary and each near-line pair once, split over four slices", async () => {
  const input = await freezeFull();
  const known = input.cases.filter(one => one.cohort === "known");
  expect(known).toHaveLength(await yesOrNoCanaries());
  expect(new Set(known.map(one => one.expected))).toEqual(new Set(["YES", "NO"]));
  const fire = input.cases.find(one => one.id === sha("fire"))!;
  expect(fire.left).toMatchObject({ summary: "fire-a as of the judged day.", title: "Title fire-a" });
  expect(fire.right.published_at).toBe("2026-12-19T08:00:00Z");
  expect(input.cases.map(one => one.reading_order)).toContain("swapped");
  expect(input.cases.map(one => one.reading_order)).toContain("as_filed");
  const sliced = Array.from({ length: input.slices }, (_, slice) => matrixSchedule(input, slice)).flat();
  expect(input.slices).toBe(4);
  expect(sliced.map(one => one.id).sort()).toEqual(input.cases.map(one => one.id).sort());
});

test("a named list asks exactly its pairs, whatever their score, beside the known cases", async () => {
  const days = [day("2026-12-19", [pair("fire", 0.95)], false),
    day("2026-12-20", [pair("fire", 0.95), pair("vote", 0.5), pair("other", 0.86)])];
  const named = selectNamedPairs(days, [sha("vote"), sha("fire")]);
  expect(named).toMatchObject({ selection: "named", min_score: 0.5, max_score: 0.95, eligible: 2 });
  expect(named.days).toEqual([{ date: "2026-12-19", trusted: false, eligible: 0 },
    { date: "2026-12-20", trusted: true, eligible: 2 }]);
  expect(() => selectNamedPairs(days, [sha("vote"), sha("gone")])).toThrow(sha("gone"));
  const sides = published("2026-12-20", ["fire-a", "fire-b", "vote-a", "vote-b"]);
  const input = await readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40),
    casesText: JSON.stringify(named), readDay: async date => date === sides.date ? sides : null });
  expect(input.cases.filter(one => one.cohort === "known")).toHaveLength(await yesOrNoCanaries());
  expect(input.cases.filter(one => one.cohort === "named").map(one => [one.id, one.left.summary, one.pair?.date]))
    .toEqual([[sha("vote"), "vote-a as of 2026-12-20.", "2026-12-20"], [sha("fire"), "fire-a as of 2026-12-20.", "2026-12-20"]]);
});

async function proofInput() {
  const input = await readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40), casesText: null,
    readDay: async () => null });
  const { entry } = await readServingPreset({ configRoot: DEFAULT_CONFIG_DIR,
    modelsFile: matrixModelFile(input.settings.models[0]!) });
  return { input, entry };
}

test("each reading streams the fenced summaries in the pair's order and asks for a verdict first", async () => {
  const { input, entry } = await proofInput();
  expect(input.cases.map(one => one.id)).toEqual(input.settings.proof_cases);
  expect(input.slices).toBe(1);
  const one = input.cases[0]!;
  for (const reading_order of ["as_filed", "swapped"] as const) {
    const request = buildMatrixRequest(input, entry, { ...one, reading_order });
    expect(request).toMatchObject({ stream: true, stream_options: { include_usage: true }, reasoning_budget_tokens: 128 });
    const [system, user] = request.messages;
    expect(system!.content).toContain("under 140 characters");
    expect(user!.content).not.toContain("UNCLEAR");
    expect(user!.content).toContain("under 140 characters");
    expect(user!.content).not.toContain("{max_chars}");
    const [first, second] = reading_order === "as_filed" ? [one.left, one.right] : [one.right, one.left];
    expect(user!.content.indexOf(first.summary.slice(0, 80))).toBeGreaterThan(0);
    expect(user!.content.indexOf(second.summary.slice(0, 80))).toBeGreaterThan(user!.content.indexOf(first.summary.slice(0, 80)));
    expect(request.response_format).toMatchObject({ json_schema: { schema: {
      required: ["verdict", "reason"], properties: { verdict: { enum: ["YES", "NO"] } },
    } } });
    const format = request.response_format;
    if (format?.type !== "json_schema") throw new Error("No schema asked");
    expect(Object.keys(format.json_schema.schema.properties as object)).toEqual(["verdict", "reason"]);
  }
});

const reply = (content: string, finish_reason = "stop") => ({
  choices: [{ index: 0, finish_reason, message: { role: "assistant" as const, content, reasoning_content: "Thought." } }],
  usage: { prompt_tokens: 9, completion_tokens: 4 },
  timings: { prompt_n: 7, prompt_ms: 140.5, predicted_n: 4, predicted_ms: 800, cache_n: 2 },
});

test("a readable verdict stands whatever its reason, and a failed stream keeps what arrived", async () => {
  const { input, entry } = await proofInput();
  const request = buildMatrixRequest(input, entry, input.cases[0]!);
  const ask = (stream: MatrixClient["stream"], signal = new AbortController().signal) => askMatrixPair({ stream }, request,
    { maxChars: 140, timeoutMs: 1000, signal, log: streamedReplyLog("test", () => {}) });
  expect(await ask(async () => reply('{"verdict":"YES","reason":"Same fire."}'))).toMatchObject({
    state: "accepted", verdict: "YES", reason: "Same fire.", reason_cleaned: false, finish: "stop", completion_tokens: 4,
    timings: { prompt_n: 7, prompt_ms: 140.5, predicted_n: 4, predicted_ms: 800 },
  });
  for (const [content, reason, reason_cleaned, reason_other_characters] of [
    ['{"verdict":"NO"}', "", false, false],
    [JSON.stringify({ verdict: "NO", reason: "Caf\u00e9 \u2014 fire\u2019s." }), "Cafe - fire's.", true, false],
    [JSON.stringify({ verdict: "NO", reason: "\u706b fire." }), "? fire.", true, true],
    [JSON.stringify({ verdict: "NO", reason: "x".repeat(141) }), "x".repeat(140), true, false],
  ] as const) {
    expect(await ask(async () => reply(content))).toMatchObject(
      { state: "accepted", verdict: "NO", reason, reason_cleaned, reason_other_characters });
  }
  for (const [content, finish, refusal] of [
    ['{"verdict":"UNCLEAR","reason":"No date."}', "stop", "answer_shape"],
    ['{"verdict":"NO","reason":"A.","more":1}', "stop", "answer_shape"],
    ['{"verdict":"NO","reason":"Cut', "length", "finish"],
  ] as const) {
    expect(await ask(async () => reply(content, finish))).toMatchObject({ state: "invalid", refusal, answer: "" });
  }
  const broken: MatrixClient["stream"] = async (_request, onDelta) => {
    onDelta({ reasoning_content: "Half a thought" });
    onDelta({ content: '{"verdict":' });
    throw new ServingApiError("MODEL_UNREACHABLE");
  };
  expect(await ask(broken)).toMatchObject({
    state: "transport_error", failure: "MODEL_UNREACHABLE", thinking: "Half a thought", answer: '{"verdict":', timings: null,
  });
  const stop = new AbortController();
  expect(await ask(async (_request, onDelta) => {
    onDelta({ reasoning_content: "Still thinking" });
    stop.abort();
    throw new Error("Aborted");
  }, stop.signal)).toMatchObject({ state: "timeout", thinking: "Still thinking" });
});

test("streamed model text cannot start a workflow command or leave its labelled line", () => {
  const lines: string[] = [];
  const log = streamedReplyLog("gemma 1a2b3c4d5e6f", line => lines.push(line));
  log.delta({ reasoning_content: "start\n::error::injected\r::add-mask::x 100%\n" });
  log.delta({ content: `::stop-commands::${"a".repeat(400)}` });
  log.end();
  expect(lines.length).toBeGreaterThan(3);
  for (const line of lines) {
    expect(line).toMatch(/^\[gemma 1a2b3c4d5e6f (think|answer)\] /u);
    expect(line).not.toMatch(/[\r\n]/u);
  }
  expect(lines.join("\n")).toContain("::error::injected%0D::add-mask::x 100%25");
});

function result(input: MatrixInput, proof: MatrixResult["proof"]): MatrixResult {
  const model = input.settings.models[0]!;
  const host = { version: HOST_HARDWARE_VERSION, date: "2026-12-29", run_id: "2026-12-29-1", job: "measure",
    pipeline_name: "test", task_name: "case-matrix", shard: 0, cpu_model: "Test CPU" };
  return admitMatrixResult(input, {
    version: MATRIX_VERSION, input_sha256: matrixInputDigest(input), git_sha: input.git_sha, run_id: "1", attempt: 1,
    model: model.key, slice: 0, slices: input.slices, model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: matrixModelFile(model), model_id: model.key,
      preset_sha256: "b".repeat(64),
      files: [{ repo: "example/model", file: "weights.gguf", revision: "a".repeat(40), byte_count: 1,
        content_id: { kind: "sha256", digest: "c".repeat(64) } }],
    },
    runtime: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "d".repeat(64) }, host,
    runner_image: null, server: { "--ctx-size": 16384 }, context_tokens: 16384, reasoning: input.settings.reasoning,
    reason_max_chars: 140, max_tokens: 1022, proof,
    slots: matrixSchedule(input, 0).map(one => ({ model: model.key, case_id: one.id, cohort: one.cohort,
      reading_order: one.reading_order, host: "Test CPU", reading: { state: "not_started" } })),
  });
}

test("a saved result must hold its slice's cases in their order, with nothing read before the proof", async () => {
  const { input } = await proofInput();
  const saved = result(input, "not_run");
  expect(() => admitMatrixResult(input, { ...saved, slots: saved.slots.slice(1) })).toThrow("frozen input");
  const read = { ...saved.slots[0]!, reading: { state: "timeout" as const, request_sha256: "e".repeat(64), wall_ms: 1,
    finish: null, prompt_tokens: null, completion_tokens: null, thought_tokens: null, timings: null,
    thinking: "partial", answer: "" } };
  expect(() => admitMatrixResult(input, { ...saved, slots: [read, ...saved.slots.slice(1)] })).toThrow("reasoning proof");
  expect(admitMatrixResult(input, { ...saved, proof: "proved", slots: [read, ...saved.slots.slice(1)] }).slots[0])
    .toEqual(read);
  // A 2026-12-29 reading has no server timings or reason flags; it reads back with none.
  const { timings: _timings, ...before } = read.reading;
  const earlier = { ...read, reading: { ...before, state: "accepted" as const, verdict: "NO" as const, reason: "Other." } };
  expect(admitMatrixResult(input, {
    ...saved, version: "2026-12-29", proof: "proved", slots: [earlier, ...saved.slots.slice(1)],
  }).slots[0]!.reading).toMatchObject({ timings: null, reason_cleaned: false, reason_other_characters: false });
  expect(() => readMatrixEvidence(input, [saved, saved])).toThrow("Duplicate comparison result");
});

test("a drawn night asks each judged pair, standing for its share of its score band", async () => {
  const filed = SimilarityPairRowSchema.parse(await Bun.file(new URL(
    "../../../tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json",
    import.meta.url)).json());
  const row = (name: string, cosine: number, [slice_low, slice_high, slice_pairs_available]: number[], changes = {}) => {
    const [left, right] = [key(`${name}-a`), key(`${name}-b`)].sort() as [string, string];
    return { date: filed.date, run_id: filed.run_id, attempt: 1, row: {
      ...filed, left_url_key: left, right_url_key: right, pair_key: sha(left + right), cosine, similarity_score: cosine,
      slice_low, slice_high, slice_pairs_available, sampling_chance: filed.slice_pairs_usable! / slice_pairs_available!,
      ...changes,
    } };
  };
  const cases = selectDrawnPairs([
    row("fire", 0.735, [0.73, 0.74, 31]), row("vote", 0.736, [0.73, 0.74, 31]), row("flood", 0.865, [0.86, 0.87, 40]),
    row("unsampled", 0.737, [0.73, 0.74, 31], { slice_pairs_usable: null, sampling_chance: null }),
  ], filed.date);
  expect(cases).toMatchObject({ selection: "drawn", eligible: 71, min_score: 0.735, max_score: 0.865 });
  const names = ["fire", "vote", "flood"].flatMap(name => [`${name}-a`, `${name}-b`]);
  const input = await readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40),
    casesText: JSON.stringify(cases), readDay: async date => date === filed.date ? published(date, names) : null });
  const asked = input.cases.filter(one => one.cohort === "drawn");
  expect(asked.map(one => one.pair!.draw!.stands_for).sort()).toEqual([15.5, 15.5, 40]);
  expect(asked[0]!.pair!.draw).toMatchObject({ verdict: "NO", verdict_swapped: "NO" });
});

const buildId = "qwen3-8-2b-server";
async function onnxBuild() {
  return { id: buildId, model: await loadServerModel(REPO_ROOT, await loadServingSettings(REPO_ROOT), buildId) };
}
const onnxReply = (content: string, reasoning_tokens = 12): CompletionResponse => ({
  model: buildId,
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content, reasoning_content: "Thought." } }],
  usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13, completion_tokens_details: { reasoning_tokens } },
  timings: { prompt_n: 9, prompt_ms: 10, prompt_per_second: null, predicted_n: 4, predicted_ms: 800, predicted_per_second: null },
});

test("an ONNX build is asked under llama's schema with thinking on, and its whole reply is read", async () => {
  const { input, entry } = await proofInput();
  const one = input.cases[0]!;
  const request = buildOnnxMatrixRequest(input, await onnxBuild(), one);
  const llama = buildMatrixRequest(input, entry, one);
  expect(request).toMatchObject({ model: buildId, temperature: 0, chat_template_kwargs: { enable_thinking: true },
    reasoning_budget_tokens: 128 });
  expect(request.messages).toEqual(llama.messages as typeof request.messages);
  expect(request.response_format).toEqual(llama.response_format as typeof request.response_format);
  const client = onnxMatrixClient({ complete: async () => onnxReply('{"verdict":"NO","reason":"Other."}') });
  expect(await askMatrixPair(client, request, { maxChars: 140, timeoutMs: 1000, signal: new AbortController().signal,
    log: streamedReplyLog("test", () => {}) })).toMatchObject(
    { state: "accepted", verdict: "NO", thinking: "Thought.", answer: '{"verdict":"NO","reason":"Other."}' });
});

test("an ONNX result is admitted only for its own build, and merges beside llama judges", async () => {
  const { input } = await proofInput();
  const llama = result(input, "not_run");
  if (!("server" in llama)) throw new Error("Expected a llama result");
  const { model_observation: _observed, runtime: _runtime, server: _server, ...captured } = llama;
  const onnx = {
    ...captured, model: "onnx-qwen", slots: captured.slots.map(slot => ({ ...slot, model: "onnx-qwen" })),
    onnx: { build: buildId, repo: "example/model", revision: "a".repeat(40),
      files: [{ path: "onnx/model_q4.onnx", bytes: 1, sha256: "c".repeat(64) }],
      runtime_versions: { transformers_js: "4.4.0", onnxruntime_node: "1.27.0" }, cpu_threads: 2 },
  };
  expect(() => admitMatrixResult(input, { ...onnx, onnx: { ...onnx.onnx, build: "gemma-4-e2b-server" } }))
    .toThrow("frozen input");
  expect(() => admitMatrixResult(input, { ...llama, model: "onnx-qwen", slots: onnx.slots })).toThrow("frozen input");
  const merged = mergeReportRuns([{ folder: "onnx", input, results: [admitMatrixResult(input, onnx)] }]);
  expect(merged.judges.find(judge => judge.key === "onnx-qwen"))
    .toMatchObject({ models_file: "models/onnx/qwen3-8-2b-server.json", weights: "example/model/onnx/model_q4.onnx" });
  expect(merged.runs[0]!.runtime).toBe("transformers.js 4.4.0 on onnxruntime 1.27.0");
});

test("the ONNX proof refuses reasoning that runs past its budget", async () => {
  const { input } = await proofInput();
  const side = (summary: string) => ({ summary, title: null, published_at: null });
  const actual = buildOnnxMatrixRequest(input, await onnxBuild(),
    { left: side(matrixProofPair.left), right: side(matrixProofPair.right), reading_order: "as_filed" });
  const prove = (forcedTokens: number) => proveOnnxThinking({
    actual, close: "</think>", probeBudget: 4, signal: new AbortController().signal,
    log: streamedReplyLog("test", () => {}),
    client: {
      render: async ({ messages, chat_template_kwargs }) => ({
        prompt: `${JSON.stringify(chat_template_kwargs)} ${messages.map(message => message.content).join(" ")}` }),
      tokenize: async () => ({ tokens: [1, 2] }),
      complete: async request => onnxReply('{"verdict":"NO","reason":"Different events."}',
        request.reasoning_budget_tokens === 4 ? forcedTokens : 20),
    },
  });
  await prove(6);
  await expect(prove(40)).rejects.toMatchObject({ proof: "forced_close", check: "budget_not_held" });
});

/** Keep chat verdict admission strict and reserve output space beyond configured thought. */
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify } from "csv-stringify/sync";
import { GenerateModelCompletionResponseSchema } from "@idhazh/llama-serving/contracts";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { readChatVerdict, verdictJsonSchema, VERDICT_JSON_SCHEMA } from "../src/read-chat-verdict";
import { readSimilaritySystemPrompt, SimilarityJudgeSchema, type SimilarityConfig } from "../src/read-similarity-config";
import { boundedReasoningBudget } from "../src/declare-similarity-settings";
import { similarityBoundedReading, similarityReadingStamp, similarityUserTurn } from "../src/derive-similarity-reading";
import { similarityChatRequest } from "../src/score-chat-pair";
import { prepareSimilarityJudge } from "../src/score-prepared-pairs";
import { SimilarityStartupSchema } from "../src/declare-similarity-shard";
import { DRAW_COLUMNS, readPairCsv, similaritySlots, VERDICT_COLUMNS } from "../src/read-prepared-pairs";
import { readSimilarityRunner } from "../src/declare-similarity-runner-row";
import { readSimilarityPreparationSettings } from "../src/read-similarity-preparation-settings";
import { ROOT, withScratch } from "./similarity-settlement-fixtures";

const reply = (content: unknown, finish_reason = "stop") => ({
  choices: [{ index: 0, finish_reason, message: { role: "assistant", content } }],
});

test("only one normally finished assistant verdict object is admitted, without native diagnostics", () => {
  for (const word of ["YES", "NO", "UNCLEAR"] as const) {
    for (const content of [JSON.stringify({ verdict: word }), JSON.stringify({ verdict: word }, null, 2)]) {
      expect(readChatVerdict({ ...reply(content), logprobs: { content: "not native evidence" } }))
        .toEqual({ verdict: word, reason: null, reason_cleaned: false, reason_other_characters: false,
          margin: null, window: null });
    }
  }
  for (const content of ["YES", '"YES"', '{"verdict":"Yes"}', '{"verdict":"YES","explanation":"same"}',
    '{"verdict":"NO"} because', '{}', '["YES"]', '{"verdict":null}', '{"verdict":',
    "", null, '<think>YES</think>{"verdict":"NO"}']) {
    expect(readChatVerdict(reply(content)).verdict).toBeNull();
  }
  for (const finish of ["length", "content_filter", "tool_calls"]) {
    expect(readChatVerdict(reply('{"verdict":"YES"}', finish)).verdict).toBeNull();
  }
  const content = '{"verdict":"YES"}';
  const choice = reply(content).choices[0]!;
  for (const bad of [
    { ...reply(content), error: {} },
    { choices: [choice, choice] },
    { choices: [{ ...choice, index: 1 }] },
    { choices: [{ ...choice, message: { role: "assistant", content, refusal: "refused" } }] },
    { choices: [{ ...choice, message: { role: "user", content } }] },
    { choices: [{ ...choice, message: { role: "assistant", content, tool_calls: [{}] } }] },
    { choices: [{ ...choice, message: { role: "assistant", content, function_call: {} } }] },
  ]) {
    expect(readChatVerdict(bad).verdict).toBeNull();
    const forwarded = GenerateModelCompletionResponseSchema.safeParse(bad);
    if (forwarded.success) expect(readChatVerdict(forwarded.data).verdict).toBeNull();
  }
});

test("a noted verdict stands whatever its note holds, and only NO or UNCLEAR keeps the cleaned note", () => {
  const explanation = { enabled: true, max_chars: 8 };
  for (const verdict of ["NO", "UNCLEAR"] as const) {
    for (const reason of ["Distinct", '"\\{a}!.?']) {
      expect(readChatVerdict(reply(JSON.stringify({ verdict, reason })), explanation))
        .toMatchObject({ verdict, reason, reason_cleaned: false });
    }
    expect(readChatVerdict(reply(`{"verdict":"${verdict}","reason":"\\u0041"}`), explanation).reason).toBe("A");
    for (const [reason, kept] of [["", null], [" ", null], ["x".repeat(9), "x".repeat(8)], ["\n", null],
      ["a\tb", "a b"], ["\u007f", "?"], ["\u00e9", "e"], [null, null], [3, null]] as const) {
      expect(readChatVerdict(reply(JSON.stringify({ verdict, reason })), explanation))
        .toMatchObject({ verdict, reason: kept });
    }
    expect(readChatVerdict(reply(JSON.stringify({ verdict })), explanation)).toMatchObject({ verdict, reason: null });
    expect(readChatVerdict(reply(JSON.stringify({ verdict, reason: "Valid.", extra: true })), explanation).verdict)
      .toBeNull();
  }
  for (const content of [{ verdict: "YES" }, { verdict: "YES", reason: "Same." }]) {
    expect(readChatVerdict(reply(JSON.stringify(content)), explanation)).toMatchObject({ verdict: "YES", reason: null });
  }
  const valid = '{"verdict":"NO","reason":"Distinct"}';
  expect(readChatVerdict(reply(valid, "length"), explanation).verdict).toBeNull();
  expect(readChatVerdict(reply(valid), { ...explanation, enabled: false }).verdict).toBeNull();
});

test("chat owns the template and closes configured thought with answer room in either order", async () => {
  const judgeRaw = await Bun.file(new URL(
    "../../../config/judges/content-similarity-judge.json", import.meta.url,
  )).json();
  expect(() => SimilarityJudgeSchema.parse({ ...judgeRaw, draw: { pair_budget: 150 } })).toThrow();
  const judgeFile = SimilarityJudgeSchema.parse(judgeRaw);
  const budget = boundedReasoningBudget(judgeFile.reasoning);
  if (budget === null) throw new Error("The shard fixture requires bounded reasoning");
  const judge = { ...judgeFile, reasoning: { mode: "on" as const, budget_tokens: budget } };
  const { entry: model } = await readServingPreset({ configRoot: join(ROOT, "config"), modelsFile: judge.models_file });
  const config: SimilarityConfig = { judge, model, system: "Compare events.", canaries: [],
    windowHours: 24 };
  const forward = similarityChatRequest(config, "Left summary", "Right summary");
  const swapped = similarityChatRequest(config, "Right summary", "Left summary");
  expect(forward).toMatchObject({
    response_format: { type: "json_schema", json_schema: {
      name: "similarity_verdict", strict: true, schema: VERDICT_JSON_SCHEMA,
    } }, temperature: 0, stream: false, n: 1,
    reasoning_budget_tokens: budget, reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, enable_thinking: true },
  });
  expect(forward.max_tokens).toBeGreaterThanOrEqual(budget
    + Buffer.byteLength(model.thinking_close!) + Buffer.byteLength('{\n  "verdict": "UNCLEAR"\n}') + 1);
  expect(forward.messages[0]).toEqual({ role: "system", content: config.system });
  expect(forward.messages[1]!.content.indexOf("Left summary")).toBeLessThan(forward.messages[1]!.content.indexOf("Right summary"));
  expect(swapped.messages[1]!.content.indexOf("Right summary")).toBeLessThan(swapped.messages[1]!.content.indexOf("Left summary"));
  for (const key of ["grammar", "prompt", "n_predict", "n_probs", "logprobs", "preserved_tokens", "return_tokens"]) {
    expect(Object.hasOwn(forward, key)).toBe(false);
  }
  const changed = similarityChatRequest({
    ...config, judge: { ...judge, reasoning: { mode: "on", budget_tokens: budget + 1 } },
  }, "Left summary", "Right summary");
  expect(changed.max_tokens).toBe(forward.max_tokens + 1);
  expect(changed.reasoning_budget_tokens).toBe(budget + 1);
  expect(() => similarityChatRequest({ ...config, model: { ...model, sampling: { ...model.sampling, logprobs: true } } },
    "Left", "Right")).toThrow("overrides a chat judge control");
  expect(() => similarityChatRequest({ ...config, model: { ...model, sampling: { ...model.sampling, grammar: "root ::= \"YES\"" } } },
    "Left", "Right")).toThrow("overrides a chat judge control");
  expect(similarityReadingStamp(config.system, model.id, 0).judge_policy_version).toBe("2026-12-10");
});

test("disabled output sections preserve the baseline wire bytes and digests, while enabled requests change all meaning stamps", async () => {
  const runtime = await readSimilarityPreparationSettings(join(ROOT, "config"));
  const judgeFile = runtime.judge;
  const budget = boundedReasoningBudget(judgeFile.reasoning);
  if (budget === null) throw new Error("Bounded reasoning required");
  const { entry: model } = await readServingPreset({ configRoot: join(ROOT, "config"), modelsFile: judgeFile.models_file });
  const prompt = "config/prompts/compare-articles.txt";
  const system = await readSimilaritySystemPrompt(ROOT, prompt, judgeFile.explanation);
  const judge = { ...judgeFile, reasoning: { mode: "on" as const, budget_tokens: budget } };
  const config: SimilarityConfig = { judge, model, system, canaries: [], windowHours: 24 };
  const baseline = similarityChatRequest(config, "Left", "Right");
  const { max_tokens: _max, ...sampling } = model.sampling;
  const answerBytes = Buffer.byteLength(JSON.stringify({ verdict: "UNCLEAR" }, null, 2));
  const expected = {
    ...sampling, temperature: judge.judge_temperature, model: model.id,
    max_tokens: budget + Buffer.byteLength(model.thinking_close!) + answerBytes + 1,
    n: 1, stream: false,
    cache_prompt: !Object.hasOwn({ ...model.server, ...judge.server_overrides }, "--no-cache-prompt"),
    response_format: { type: "json_schema", json_schema: {
      name: "similarity_verdict", strict: true, schema: VERDICT_JSON_SCHEMA,
    } }, stop: [], reasoning_budget_tokens: budget, reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, enable_thinking: true },
    messages: [{ role: "system", content: system }, { role: "user", content: similarityUserTurn("Left", "Right") }],
  };
  expect(JSON.stringify(baseline)).toBe(JSON.stringify(expected));
  const oldStamp = similarityReadingStamp(system, model.id, 0);
  expect(oldStamp).toMatchObject({
    prompt_digest: "84b79a959df1c561a676769731c0b5f27d1cf3f6c3d3548ccf9b9c034b10983b",
    grammar_digest: "7484b0dab3a4387ebeee340fa1fa4c699c45a2a18b67c4c69b5ed98be6f9b9c5",
    judge_policy_version: "2026-12-10",
  });
  expect(await runtime.readJudgeStamp()).toEqual(oldStamp);
  expect(similarityChatRequest({ ...config, judge: { ...judge, explanation: { enabled: false, max_chars: 1 } } },
    "Left", "Right")).toEqual(baseline);
  const explanation = { enabled: true, max_chars: 140 };
  const explained = await readSimilaritySystemPrompt(ROOT, prompt, explanation);
  expect(explained).not.toContain("No explanation");
  expect(explained).toContain("at most 140 characters");
  expect(explained).not.toContain("{max_chars}");
  const request = similarityChatRequest({ ...config, system: explained, judge: { ...judge, explanation } }, "Left", "Right");
  const schema = verdictJsonSchema(explanation);
  expect(schema.anyOf![1]!.required).toEqual(["verdict", "reason"]);
  expect(Object.keys(schema.anyOf![1]!.properties!)).toEqual(["verdict", "reason"]);
  expect(schema.anyOf![1]!.properties!.reason).toEqual({ type: "string", minLength: 1, maxLength: 140 });
  const envelope = similarityBoundedReading(model, budget, explanation);
  const stamp = similarityReadingStamp(explained, model.id, 0, envelope.grammar, explanation);
  expect(stamp.prompt_digest).not.toBe(oldStamp.prompt_digest);
  expect(stamp.grammar_digest).not.toBe(oldStamp.grammar_digest);
  expect(stamp.judge_policy_version).toBe("2026-12-21");
  const longestJson = JSON.stringify({ verdict: "UNCLEAR", reason: "" }, null, 2).length + 6 * explanation.max_chars;
  expect(request.max_tokens).toBe(budget
    + Buffer.byteLength(model.thinking_close!) + longestJson + 1);
});

for (const enabled of [false, true]) {
  test(`the real shard writes both orders and runner canary notes with explanation ${enabled ? "on" : "off"}`, async () => {
    await withScratch(async root => {
      const write = async (path: string, bytes: string | Buffer) => {
        const target = join(root, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, bytes);
      };
      const judge = JSON.parse(await readFile(join(ROOT, "config/judges/content-similarity-judge.json"), "utf8"));
      judge.explanation.enabled = enabled;
      const pointer = JSON.parse(await readFile(join(ROOT, "config/cluster-stories/settings.json"), "utf8"));
      const app = JSON.parse(await readFile(join(ROOT, "config/idhazh.json"), "utf8"));
      for (const path of ["config/cluster-stories/settings.json", pointer.recipe_file,
        "config/judges/content-similarity-canaries.json", "config/llama-serving.json", `config/${judge.models_file}`,
        `config/${app.prompt_files.compare_articles}`]) {
        await write(path, await readFile(join(ROOT, path)));
      }
      await write("config/judges/content-similarity-judge.json", JSON.stringify(judge));
      await write("config/llm_council.json", '{"shards":1}');
      await write("config/idhazh.json", JSON.stringify(app));
      const cell = { date: "2026-12-20", run_id: "2026-12-20-1", attempt: 1, git_sha: "a".repeat(40),
        judge_id: "content-similarity-judge" as const, shard: 0, shards: 1 };
      const slots = similaritySlots(cell, false);
      const invocation = `backend/var/council/${slots.invocation}`;
      const items = [{ source_url: "https://example.test/a", summary: "A bridge opened Monday." },
        { source_url: "https://example.test/b", summary: "A museum reopened Tuesday." }];
      await write("frontend/public/digest/2026/12/20/digest.json", JSON.stringify({ date: cell.date, items }));
      const [left_url_key, right_url_key] = items.map(item => measureBytes(Buffer.from(item.source_url)).sha256).sort();
      const fixture = JSON.parse(await readFile(join(ROOT,
        "tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json"), "utf8"));
      const drawRow = { ...Object.fromEntries(DRAW_COLUMNS.map(key => [key, ""])), ...fixture,
        ...Object.fromEntries(VERDICT_COLUMNS.map(key => [key, key === "readings_agree" ? "False" : ""])),
        date: cell.date, run_id: cell.run_id, work_part_index: "0", left_url_key, right_url_key,
        pair_key: measureBytes(Buffer.from(left_url_key! + right_url_key!)).sha256,
        slice_pairs_usable: "", sampling_chance: "", stratum_completed_count: "", stratum_agreed_count: "" };
      const draw = Buffer.from(stringify([drawRow], { header: true, columns: [...DRAW_COLUMNS] }));
      const { shard: _shard, ...receiptCell } = cell;
      const receipt = Buffer.from(JSON.stringify({ ...receiptCell, version: "2026-11-05", state: "ready",
        files: [{ path: slots.legacy, ...measureBytes(draw) }] }));
      await write(`${invocation}/${slots.legacy}`, draw);
      await write(`${invocation}/${slots.receipt}`, receipt);
      const preset = await readFile(join(ROOT, "config", judge.models_file));
      const model = JSON.parse(preset.toString()).summarizer;
      const startup = SimilarityStartupSchema.parse({
        identity: { ...cell, preparation_sha256: measureBytes(receipt).sha256 }, trial: false,
        deadline_uptime_ms: councilHostUptimeMs() + 60_000,
        model: { model_id: model.id, models_file: judge.models_file,
          preset_sha256: measureBytes(preset).sha256, weights_sha256: "b".repeat(64),
          server_overrides: judge.server_overrides },
      });
      const canaries = JSON.parse(await readFile(join(ROOT, "config/judges/content-similarity-canaries.json"), "utf8"))
        .pairs as { id: string; expected: string }[];
      const recorded = [...canaries.flatMap(pair => [pair.expected, pair.expected]), "NO", "UNCLEAR"]
        .map(verdict => ({ ...reply(JSON.stringify({
          verdict, ...(enabled && verdict !== "YES" ? { reason: `${verdict} note.` } : {}),
        })), usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      let calls = 0;
      const worker = await prepareSimilarityJudge(root, startup, async body => {
        expect(body.response_format.json_schema.schema).toEqual(verdictJsonSchema(judge.explanation));
        const response = recorded[calls++];
        if (response === undefined) throw new Error("Recorded response exhausted");
        return GenerateModelCompletionResponseSchema.parse(response);
      });
      await worker.judge(undefined, new AbortController().signal);
      expect(calls).toBe(recorded.length);
      const returned = readPairCsv(await readFile(join(root, invocation, slots.verdict)))[0]!;
      expect(returned.verdict).toBe("NO");
      expect(returned.verdict_swapped).toBe("UNCLEAR");
      expect(returned.verdict_reason).toBe(enabled ? "NO note." : "");
      expect(returned.verdict_swapped_reason).toBe(enabled ? "UNCLEAR note." : "");
      const runner = readSimilarityRunner(await readFile(join(root, invocation, slots.runner)));
      expect(runner.judge_policy_version).toBe(enabled ? "2026-12-21" : "2026-12-10");
      const reasons = runner.canary_reasons === null ? {} : JSON.parse(runner.canary_reasons);
      for (const pair of canaries) {
        expect(reasons[pair.id]).toEqual(enabled && pair.expected !== "YES"
          ? [`${pair.expected} note.`, `${pair.expected} note.`] : undefined);
      }
      if (!enabled) expect(runner.canary_reasons).toBeNull();
    });
  });
}

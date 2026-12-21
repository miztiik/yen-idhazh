/** Keep chat verdict admission strict and reserve output space beyond configured thought. */
import { expect, test } from "bun:test";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { readChatVerdict, VERDICT_JSON_SCHEMA } from "../src/read-chat-verdict";
import { SimilarityJudgeSchema, type SimilarityConfig } from "../src/read-similarity-config";
import { similarityReadingStamp } from "../src/derive-similarity-reading";
import { similarityChatRequest } from "../src/score-chat-pair";

const reply = (content: unknown, finish_reason = "stop") => ({
  choices: [{ index: 0, finish_reason, message: { role: "assistant", content } }],
});

test("only one normally finished assistant verdict object is admitted, without native diagnostics", () => {
  for (const word of ["YES", "NO", "UNCLEAR"] as const) {
    for (const content of [JSON.stringify({ verdict: word }), JSON.stringify({ verdict: word }, null, 2)]) {
      expect(readChatVerdict({ ...reply(content), logprobs: { content: "not native evidence" } }))
        .toEqual({ verdict: word, margin: null, window: null });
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
  ]) expect(readChatVerdict(bad).verdict).toBeNull();
});

test("chat owns the template and closes configured thought with answer room in either order", async () => {
  const judgeRaw = await Bun.file(new URL(
    "../../../config/judges/content-similarity-judge.json", import.meta.url,
  )).json();
  expect(() => SimilarityJudgeSchema.parse({ ...judgeRaw, draw: { pair_budget: 150 } })).toThrow();
  const judgeFile = SimilarityJudgeSchema.parse(judgeRaw);
  if (judgeFile.bounded_thinking === null) throw new Error("The shard fixture requires bounded thinking");
  const judge = { ...judgeFile, bounded_thinking: judgeFile.bounded_thinking };
  const model = GuardrailsModelFileSchema.parse(await Bun.file(new URL(
    `../../../config/${judge.models_file}`, import.meta.url,
  )).json()).summarizer;
  const config: SimilarityConfig = { judge, model, system: "Compare events.", canaries: [], origin: "http://127.0.0.1",
    windowHours: 24 };
  const forward = similarityChatRequest(config, "Left summary", "Right summary");
  const swapped = similarityChatRequest(config, "Right summary", "Left summary");
  expect(forward).toMatchObject({
    response_format: { type: "json_schema", json_schema: {
      name: "similarity_verdict", strict: true, schema: VERDICT_JSON_SCHEMA,
    } }, temperature: 0, stream: false, n: 1,
    reasoning_budget_tokens: judge.bounded_thinking.max_reasoning_tokens, reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, [model.thinking_kwarg!]: true },
  });
  expect(forward.max_tokens).toBeGreaterThanOrEqual(forward.reasoning_budget_tokens
    + Buffer.byteLength(model.thinking_close!) + Buffer.byteLength('{\n  "verdict": "UNCLEAR"\n}') + 1);
  expect(forward.messages[0]).toEqual({ role: "system", content: config.system });
  expect(forward.messages[1]!.content.indexOf("Left summary")).toBeLessThan(forward.messages[1]!.content.indexOf("Right summary"));
  expect(swapped.messages[1]!.content.indexOf("Right summary")).toBeLessThan(swapped.messages[1]!.content.indexOf("Left summary"));
  for (const key of ["grammar", "prompt", "n_predict", "n_probs", "logprobs", "preserved_tokens", "return_tokens"]) {
    expect(Object.hasOwn(forward, key)).toBe(false);
  }
  const changed = similarityChatRequest({
    ...config, judge: { ...judge, bounded_thinking: { max_reasoning_tokens: judge.bounded_thinking.max_reasoning_tokens + 1 } },
  }, "Left summary", "Right summary");
  expect(changed.max_tokens).toBe(forward.max_tokens + 1);
  expect(changed.reasoning_budget_tokens).toBe(forward.reasoning_budget_tokens + 1);
  expect(() => similarityChatRequest({ ...config, model: { ...model, sampling: { ...model.sampling, logprobs: true } } },
    "Left", "Right")).toThrow("overrides a chat judge control");
  expect(() => similarityChatRequest({ ...config, model: { ...model, sampling: { ...model.sampling, grammar: "root ::= \"YES\"" } } },
    "Left", "Right")).toThrow("overrides a chat judge control");
  expect(similarityReadingStamp(config.system, model.id, 0).judge_policy_version).toBe("2026-12-10");
});

/** Keep chat verdict admission strict and reserve output space beyond configured thought. */
import { expect, test } from "bun:test";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { readChatVerdict, VERDICT_GRAMMAR } from "../src/read-chat-verdict";
import { SimilarityJudgeSchema, type SimilarityConfig } from "../src/read-similarity-config";
import { similarityReadingStamp } from "../src/derive-similarity-reading";
import { similarityChatRequest } from "../src/score-chat-pair";

const reply = (content: unknown, finish_reason = "stop") => ({
  choices: [{ index: 0, finish_reason, message: { role: "assistant", content } }],
});

test("only one normally finished assistant literal is admitted, without native diagnostics", () => {
  for (const word of ["YES", "NO", "UNCLEAR"] as const) {
    for (const prefix of ["", " "]) {
      expect(readChatVerdict({ ...reply(prefix + word), logprobs: { content: "not native evidence" } }))
        .toEqual({ verdict: word, margin: null, window: null });
    }
  }
  for (const content of ["YES\n", "  NO", "Yes", '"YES"', "YES because", "", null, "<think>YES</think>NO"]) {
    expect(readChatVerdict(reply(content)).verdict).toBeNull();
  }
  for (const finish of ["length", "content_filter", "tool_calls"]) {
    expect(readChatVerdict(reply("YES", finish)).verdict).toBeNull();
  }
  for (const bad of [
    { ...reply("YES"), error: {} },
    { choices: [...reply("YES").choices, ...reply("NO").choices] },
    { choices: [{ ...reply("YES").choices[0]!, message: { role: "assistant", content: "YES", refusal: "refused" } }] },
    { choices: [{ ...reply("YES").choices[0]!, message: { role: "user", content: "YES" } }] },
  ]) expect(readChatVerdict(bad).verdict).toBeNull();
});

test("chat owns the template and closes configured thought with answer room in either order", async () => {
  const judge = SimilarityJudgeSchema.parse(await Bun.file(new URL(
    "../../../config/judges/content-similarity-judge.json", import.meta.url,
  )).json());
  const model = GuardrailsModelFileSchema.parse(await Bun.file(new URL(
    `../../../config/${judge.models_file}`, import.meta.url,
  )).json()).summarizer;
  const config: SimilarityConfig = { judge, model, system: "Compare events.", canaries: [], origin: "http://127.0.0.1",
    windowHours: 24 };
  const forward = similarityChatRequest(config, "Left summary", "Right summary");
  const swapped = similarityChatRequest(config, "Right summary", "Left summary");
  expect(forward).toMatchObject({
    grammar: VERDICT_GRAMMAR, temperature: 0, stream: false, n: 1,
    reasoning_budget_tokens: judge.bounded_thinking.max_reasoning_tokens, reasoning_budget_message: "",
    chat_template_kwargs: { ...model.chat_template_kwargs, [model.thinking_kwarg!]: true },
  });
  expect(forward.max_tokens).toBeGreaterThan(forward.reasoning_budget_tokens + "UNCLEAR".length);
  expect(forward.messages[0]).toEqual({ role: "system", content: config.system });
  expect(forward.messages[1]!.content.indexOf("Left summary")).toBeLessThan(forward.messages[1]!.content.indexOf("Right summary"));
  expect(swapped.messages[1]!.content.indexOf("Right summary")).toBeLessThan(swapped.messages[1]!.content.indexOf("Left summary"));
  for (const key of ["prompt", "n_predict", "n_probs", "logprobs", "preserved_tokens", "return_tokens"]) {
    expect(Object.hasOwn(forward, key)).toBe(false);
  }
  const changed = similarityChatRequest({
    ...config, judge: { ...judge, bounded_thinking: { max_reasoning_tokens: judge.bounded_thinking.max_reasoning_tokens + 1 } },
  }, "Left summary", "Right summary");
  expect(changed.max_tokens).toBe(forward.max_tokens + 1);
  expect(changed.reasoning_budget_tokens).toBe(forward.reasoning_budget_tokens + 1);
  expect(() => similarityChatRequest({ ...config, model: { ...model, sampling: { ...model.sampling, logprobs: true } } },
    "Left", "Right")).toThrow("overrides a chat judge control");
  expect(similarityReadingStamp(config.system, model.id, 0).judge_policy_version).toBe("2026-12-10");
});

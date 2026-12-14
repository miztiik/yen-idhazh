/** Keep chat verdict admission strict and reserve output space beyond configured thought. */
import { expect, test } from "bun:test";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import {
  EVENT_VERIFICATION_JSON_SCHEMA,
  readChatVerdict,
  readEventVerification,
  VERDICT_JSON_SCHEMA,
} from "../src/read-chat-verdict";
import { readSimilaritySystemPrompt, SimilarityJudgeSchema, type SimilarityConfig } from "../src/read-similarity-config";
import { eventVerificationReadingStamp, similarityReadingStamp } from "../src/derive-similarity-reading";
import {
  eventVerificationChatReader,
  eventVerificationChatRequest,
  similarityChatRequest,
} from "../src/score-chat-pair";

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
  const judge = SimilarityJudgeSchema.parse(judgeRaw);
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

test("verify-story-event chat reader enforces substring-grounded StoryEventDecision and dual-order consistency", async () => {
  const root = new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const judge = SimilarityJudgeSchema.parse(await Bun.file(new URL(
    "../../../config/judges/content-similarity-judge.json", import.meta.url,
  )).json());
  const model = GuardrailsModelFileSchema.parse(await Bun.file(new URL(
    `../../../config/${judge.models_file}`, import.meta.url,
  )).json()).summarizer;
  const verifySystem = await readSimilaritySystemPrompt(root, "config/prompts/verify-story-event.txt");

  const leftText = "Meridian Semiconductor reported Q3 revenue of US$2.4 billion on Monday.";
  const rightText = "US securities regulators filed a civil lawsuit against Meridian Semiconductor on Tuesday.";
  const cleanLeft = sanitizeText(leftText);
  const cleanRight = sanitizeText(rightText);

  expect(readEventVerification(reply(JSON.stringify({
    event_relation: "different_event",
    reason_code: "different_action",
    left_evidence: "reported Q3 revenue of US$2.4 billion",
    right_evidence: "filed a civil lawsuit against Meridian Semiconductor",
  })), cleanLeft, cleanRight)).toEqual({
    status: "completed",
    event_relation: "different_event",
    reason_code: "different_action",
    left_evidence: "reported Q3 revenue of US$2.4 billion",
    right_evidence: "filed a civil lawsuit against Meridian Semiconductor",
  });

  // Hallucinated quote not literally present in sanitized text is rejected as invalid_output.
  expect(readEventVerification(reply(JSON.stringify({
    event_relation: "different_event",
    reason_code: "different_action",
    left_evidence: "reported Q4 revenue of US$2.4 billion",
    right_evidence: "filed a civil lawsuit against Meridian Semiconductor",
  })), cleanLeft, cleanRight)).toEqual({ status: "invalid_output" });

  let callCount = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = await req.json() as { messages: { content: string }[] };
      const userContent = body.messages[1]?.content ?? "";
      callCount++;
      const earningsFirst = userContent.indexOf("Q3 revenue") < userContent.indexOf("civil lawsuit");
      const payload = earningsFirst
        ? {
          event_relation: "different_event",
          reason_code: "different_action",
          left_evidence: "reported Q3 revenue of US$2.4 billion",
          right_evidence: "filed a civil lawsuit against Meridian Semiconductor",
        }
        : {
          event_relation: "different_event",
          reason_code: "different_time",
          left_evidence: "filed a civil lawsuit against Meridian Semiconductor",
          right_evidence: "reported Q3 revenue of US$2.4 billion",
        };
      return Response.json({
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(payload) } }],
        usage: { prompt_tokens: 180, completion_tokens: 45 },
      });
    },
  });

  try {
    const config: SimilarityConfig = {
      judge,
      model,
      system: "Compare events.",
      verifySystem,
      canaries: [],
      origin: `http://127.0.0.1:${server.port}`,
      windowHours: 36,
    };
    const reqPayload = eventVerificationChatRequest(config, leftText, rightText);
    expect(reqPayload.response_format).toEqual({
      type: "json_schema",
      json_schema: {
        name: "story_event_verification",
        strict: true,
        schema: EVENT_VERIFICATION_JSON_SCHEMA,
      },
    });
    expect(eventVerificationReadingStamp(verifySystem, model.id, 0).judge_policy_version).toBe("2026-12-11");

    const reader = eventVerificationChatReader(config, performance.now() + 30_000, new AbortController().signal);
    const outcome = await reader.verifyPair({
      leftMemberIds: ["tech-01"],
      rightMemberIds: ["tech-02"],
      leftText,
      rightText,
      decisionStratum: "accepted_merge",
      baselineDecision: "merge",
      enforce: true,
    });
    expect(callCount).toBe(2);
    expect(outcome.readingsAgree).toBe(true);
    expect(outcome.decision).toMatchObject({
      verification_status: "completed",
      event_relation: "different_event",
      reason_code: "different_action",
      baseline_decision: "merge",
      final_decision: "keep_separate",
      evidence: {
        left_quotes: ["reported Q3 revenue of US$2.4 billion"],
        right_quotes: ["filed a civil lawsuit against Meridian Semiconductor"],
      },
    });
  } finally {
    await server.stop(true);
  }
});

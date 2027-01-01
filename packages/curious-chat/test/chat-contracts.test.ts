import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { createChatRecorder, CHAT_EVENT_SOURCE } from "../src/declare-chat-events";
import { ChatExportSchema, CHAT_EXPORT_VERSION, type ChatExport } from "../src/declare-chat-export";

const committed = await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json();

test("the committed settings are accepted, and a budget with no room for its prompt is refused", () => {
  const { browser } = ChatConfigSchema.parse(committed);
  const cpu = { ...browser.budgets.cpu, answer_tokens: browser.budgets.cpu.context_tokens };
  const crowded = { ...committed, browser: { ...browser, budgets: { ...browser.budgets, cpu } } };
  expect(ChatConfigSchema.safeParse(crowded).success).toBe(false);
});

const exported: ChatExport = {
  version: CHAT_EXPORT_VERSION,
  app_build: "1766736000000",
  app_commit: null,
  model: {
    id: "gemma-3-1b-cpu", repo: "onnx-community/gemma-3-1b-it-ONNX",
    revision: "a58439f40017d3b99c7d378ff525e54e0ba08ebf", dtype: "int8", device: "wasm", threads: 4,
  },
  device: {
    user_agent: "Mozilla/5.0", mobile: false, webgpu: false, shader_f16: false, max_binding_bytes: 0, gpu: null,
  },
  load_attempts: [
    { step_id: "gemma-4-e2b", outcome: "skipped", reason: "this browser has no WebGPU", ms: null },
    { step_id: "gemma-3-1b-cpu", outcome: "ready", reason: null, ms: 12150.5 },
  ],
  turns: [{
    question: "When will the library stay open later?", kind: "question", window: null, stories: [],
    prompt: "<start_of_turn>user\n...", answer: "From March [1].", reasoning: "The notice says March.",
    memory_answer: null, flags: [],
    timings: {
      first_word_ms: 11000, prefill_tokens: 250, prefill_tps: 22.7, decode_tokens: 40, decode_tps: 4.8,
      token_gap_ms: { p50: 200, p95: 260, max: 900 },
    },
    total_ms: 21000, feedback: null, error: null, model: null, trace: null,
  }],
};

test("an export survives being saved and read back, and one saved before a turn field still reads", () => {
  expect(ChatExportSchema.parse(JSON.parse(JSON.stringify(exported)))).toEqual(exported);
  const turn = { ...exported.turns[0]!, flags: ["made_up"] };
  expect(ChatExportSchema.safeParse({ ...exported, turns: [turn] }).success).toBe(false);
  const { total_ms, model, trace, reasoning, ...older } = exported.turns[0]!;
  const read = ChatExportSchema.parse({ ...exported, version: "2026-12-26", turns: [older] }).turns[0]!;
  expect([read.total_ms, read.model, read.trace, read.reasoning]).toEqual([null, null, null, null]);
  // A trace saved before the rewrite's timings were kept.
  const query = { original: "q", model_reply: null, rewrite: null, rejected: null, standalone: "q", searched: ["q"] };
  const traced = { ...exported.turns[0]!, trace: {
    outcome: "answered", query, candidates: [], evidence: [], sentences: [], left_out: 0, stage_ms: {},
    helpers: { reranker: null, verifier: null }, metrics: null,
  } };
  expect(ChatExportSchema.parse({ ...exported, turns: [traced] }).turns[0]!.trace!.query!.timings).toBeNull();
  // A file saved before the commit, the GPU, the time splits, the token gaps and the thread counts were kept.
  const { app_commit: _commit, ...before } = exported;
  const { gpu: _gpu, ...device } = exported.device;
  const { token_gap_ms: _gap, ...timings } = exported.turns[0]!.timings;
  const { threads: _threads, ...oneCore } = exported.model!;
  const old = ChatExportSchema.parse(
    { ...before, device, model: oneCore, version: "2026-12-29", turns: [{ ...traced, timings }] });
  const [turn0] = old.turns;
  expect([old.app_commit, old.device.gpu, old.model!.threads, turn0!.timings.token_gap_ms,
    turn0!.trace!.retrieval, turn0!.trace!.queued_ms, turn0!.trace!.first_try, turn0!.trace!.hidden_ms,
    turn0!.trace!.helpers.threads])
    .toEqual([null, null, null, null, null, null, null, null, null]);
});

test("each event is a CloudEvent that carries the matching export object", () => {
  const kept: unknown[] = [];
  const record = createChatRecorder(event => kept.push(event));
  const event = record("curious-chat.model.loaded", exported.model!);
  expect(kept).toEqual([event]);
  expect(event).toMatchObject({
    specversion: "1.0", source: CHAT_EVENT_SOURCE, type: "curious-chat.model.loaded", data: exported.model,
  });
  expect(event.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/);
  expect(() => record("curious-chat.model.rejected", { step_id: "gemma-4-e2b" } as never)).toThrow();
});

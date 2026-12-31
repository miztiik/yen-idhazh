import { ONNX_MODEL_VERSION } from "@idhazh/common-contracts/config-files/onnx-model";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildChatSettings, buildModelLadder } from "../src/build-chat-settings";
import { CHAT_MODELS_VERSION } from "../src/declare-chat-models";

const model = (over: Record<string, unknown> = {}) => ({
  version: ONNX_MODEL_VERSION, name: "Small", repo: "org/small", device: "wasm", dtype: "int8", external_data: false,
  on_phones: true, download_mb: 100, licence_url: "https://example.test/licence", ...over,
});
const helper = {
  repo: "org/helper", dtype: "q8", max_tokens: 256, download_mb: 24, licence_url: "https://example.test/licence",
};
const strategy = (automatic: string[], also_offered: string[] = []) => ({
  version: CHAT_MODELS_VERSION, automatic, also_offered,
  helpers: { reranker: helper, verifier: helper },
});
const ladderOf = (named: ReturnType<typeof strategy>, files: Record<string, unknown>) =>
  buildModelLadder(named, id => files[id]);
const committed = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../config/${file}`, import.meta.url), "utf8"));

test("the committed settings, strategy and model files make a ladder", () => {
  expect(buildChatSettings(committed).ladder.length).toBeGreaterThan(0);
});

test("a model whose reasoning leaves no room for a prompt is refused, naming the file", () => {
  const tokens = committed("curious-chat/settings.json").browser.budgets.cpu.context_tokens;
  const files: Record<string, unknown> = {
    "curious-chat/model-strategy.json": strategy(["a"]),
    "models/onnx/a.json": model({ reasoning: { open: "<think>", close: "</think>", tokens } }),
  };
  expect(() => buildChatSettings(file => files[file] ?? committed(file)))
    .toThrow("models/onnx/a.json: reasoning.tokens");
});

test("Automatic's models come first, and each model file gives its id and what the GPU must offer", () => {
  const files = { a: model(), b: model({ name: "Big", repo: "org/big", device: "webgpu", dtype: "q4f16" }) };
  expect(ladderOf(strategy(["a"], ["b"]), files).map(step => [step.id, step.automatic, step.needs_shader_f16]))
    .toEqual([["a", true, false], ["b", false, true]]);
});

test("a ladder that cannot work is refused, naming the file", () => {
  expect(() => ladderOf(strategy(["a"], ["a"]), { a: model() })).toThrow("named once");
  expect(() => ladderOf(strategy(["a"]), { a: model({ on_phones: false }) })).toThrow("phones");
  expect(() => ladderOf(strategy(["a", "b"]), { a: model(), b: model({ name: "Other" }) })).toThrow("share one name");
  expect(() => ladderOf(strategy(["a"]), { a: model({ gpu_block_bytes: 5 }) })).toThrow("models/onnx/a.json");
});

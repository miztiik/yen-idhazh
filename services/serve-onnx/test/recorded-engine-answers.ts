// Answers in the shape the engine process sends.
import type { EngineAnswer, GeneratedAnswer } from "../src/declare-engine-messages";

export const LOADED: EngineAnswer = {
  type: "loaded",
  revision: "0".repeat(40),
  files: [{ path: "onnx/decoder_model_merged_q4.onnx_data", bytes: 1, sha256: "a".repeat(64) }],
  runtime_versions: { transformers_js: "4.4.0", onnxruntime_node: "1.31.1" },
};

export const GENERATED: GeneratedAnswer = {
  type: "generated",
  content: "{\"answer\":\"4\"}",
  reasoning_content: "2 plus 2.",
  finish_reason: "stop",
  prompt_tokens: 20,
  completion_tokens: 11,
  reasoning_tokens: 5,
  prompt_ms: 1_000,
  predicted_ms: 2_000,
};

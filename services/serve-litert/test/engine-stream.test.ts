import { describe, expect, test } from "bun:test";
import { loadModelPreset, loadServingSettings } from "../src/load-serving-settings";
import { readEngineError, readEngineStream } from "../src/read-engine-stream";
import { CUT_REPLY, OVER_CONTEXT_REFUSAL, replay, STREAM_FAILURE } from "./recorded-engine-replies";

const read = (events: typeof CUT_REPLY) => {
  const { body, now } = replay(events);
  return readEngineStream(body, { model: "gemma-4-e2b-it", maxTokens: 16, maxReplyBytes: 1 << 20, started: 0, now });
};

describe("engine stream", () => {
  test("a reply cut at max_tokens is marked length, with timings from the stream", async () => {
    const reply = await read(CUT_REPLY);
    expect(reply.choices[0]).toEqual({
      index: 0, finish_reason: "length", message: { role: "assistant", content: "1, 2, 3, 4, 5, 6" },
    });
    expect(reply.usage).toEqual({ prompt_tokens: 13, completion_tokens: 16, total_tokens: 29 });
    expect(reply.timings.prompt_ms).toBe(1_810);
    expect(reply.timings.predicted_ms).toBe(810);
    expect(reply.timings.predicted_per_second).toBeCloseTo(18.5, 1);
  });

  test("a stream that ends early or reports an error is refused", async () => {
    await expect(read(CUT_REPLY.slice(0, -1))).rejects.toThrow("BAD_REPLY");
    await expect(read([STREAM_FAILURE(OVER_CONTEXT_REFUSAL)])).rejects.toThrow("CONTEXT_EXCEEDED");
    await expect(read([STREAM_FAILURE("out of memory")])).rejects.toThrow("BAD_REPLY");
  });

  test("a refused request is named by the runtime's error", () => {
    expect(readEngineError(OVER_CONTEXT_REFUSAL, 400).code).toBe("CONTEXT_EXCEEDED");
    expect(readEngineError("bad schema", 400).code).toBe("MODEL_REFUSED");
  });
});

describe("settings", () => {
  const root = `${import.meta.dir}/../../..`;

  test("the committed server settings and presets load, and a path outside config/models is refused", async () => {
    await loadServingSettings(root);
    await loadModelPreset(root, "models/gemma-4-e2b-it-litert.json");
    await loadModelPreset(root, "models/qwen3-5-2b-int8-litert.json");
    await expect(loadModelPreset(root, "models/../idhazh.json")).rejects.toThrow("models/");
  });
});

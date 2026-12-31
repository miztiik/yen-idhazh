import { describe, expect, test } from "bun:test";
import { loadServerModel, loadServingSettings } from "../src/load-serving-settings";
import { startEngine } from "../src/own-engine";

const root = `${import.meta.dir}/../../..`;

describe("settings", () => {
  test("every listed build is a committed CPU build, and no other file can be served", async () => {
    const settings = await loadServingSettings(root);
    for (const id of settings.models) expect((await loadServerModel(root, settings, id)).device).toBe("cpu");
    await expect(loadServerModel(root, settings, "qwen3-8-2b")).rejects.toThrow("does not list");
    await expect(loadServerModel(root, { ...settings, models: ["qwen3-8-2b"] }, "qwen3-8-2b"))
      .rejects.toThrow("CPU builds");
  });
});

describe("engine process", () => {
  test("its answers read as replies and refusals", async () => {
    const settings = await loadServingSettings(root);
    const id = settings.default_model;
    const engine = await startEngine({
      id, model: await loadServerModel(root, settings, id), cacheDir: "unused", int8Math: settings.int8_math,
      maxReplyBytes: 1 << 20, signal: AbortSignal.timeout(20_000), engineProcess: `${import.meta.dir}/replay-engine-process.ts`,
    });
    try {
      expect(engine.identity().revision).toBe("0".repeat(40));
      const request = (content: string) => ({ model: id, max_tokens: 16, messages: [{ role: "user" as const, content }] });
      const reply = await engine.complete(request("add"), AbortSignal.timeout(20_000));
      expect(reply.choices[0].message).toEqual({
        role: "assistant", content: "{\"answer\":\"4\"}", reasoning_content: "2 plus 2.",
      });
      expect(reply.usage.total_tokens).toBe(31);
      expect(reply.timings.predicted_per_second).toBe(5);
      await expect(engine.complete(request("refuse"), AbortSignal.timeout(20_000))).rejects.toThrow("MODEL_REFUSED");
    } finally {
      await engine.stop();
    }
  }, 30_000);
});

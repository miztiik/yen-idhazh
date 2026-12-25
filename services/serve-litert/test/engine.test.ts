import { describe, expect, test } from "bun:test";
import { loadModelPreset, loadServingSettings } from "../src/load-serving-settings";
import { startEngine } from "../src/own-engine";
import { pickRuntimeRelease } from "../src/prepare-runtime";
import { readEngineAnswer, readEngineFailure } from "../src/read-engine-reply";
import { BAD_SCHEMA_ANSWER, CUT_ANSWER, OVER_CONTEXT_ANSWER } from "./recorded-engine-answers";

const root = `${import.meta.dir}/../../..`;
const limits = { model: "gemma-4-e2b-it", maxTokens: 16, maxReplyBytes: 1 << 20 };

describe("engine answers", () => {
  test("a reply cut at max_tokens is marked length, with timings from the library's decode rate", () => {
    const reply = readEngineAnswer(CUT_ANSWER, limits);
    expect(reply.choices[0]).toEqual({
      index: 0, finish_reason: "length", message: { role: "assistant", content: "1, 2, 3, 4, 5, 6" },
    });
    expect(reply.usage).toEqual({ prompt_tokens: 13, completion_tokens: 16, total_tokens: 29 });
    expect(reply.timings.predicted_ms).toBeCloseTo(814.5, 0);
    expect(reply.timings.prompt_ms).toBeCloseTo(1_689, 0);
    expect(reply.timings.predicted_per_second).toBeCloseTo(18.4, 1);
  });

  test("a filled context window is marked length and an oversized reply is refused", () => {
    const filled = readEngineAnswer({ ...CUT_ANSWER, finish_reason: "max_tokens" }, { ...limits, maxTokens: 64 });
    expect(filled.choices[0].finish_reason).toBe("length");
    expect(() => readEngineAnswer(CUT_ANSWER, { ...limits, maxReplyBytes: 4 })).toThrow("BAD_REPLY");
  });

  test("a failure is named for the caller", () => {
    expect(readEngineFailure(OVER_CONTEXT_ANSWER).code).toBe("CONTEXT_EXCEEDED");
    expect(readEngineFailure(BAD_SCHEMA_ANSWER).code).toBe("MODEL_REFUSED");
    expect(readEngineFailure({ type: "failed", status: 13, message: "INTERNAL: decode failed" }).code).toBe("BAD_REPLY");
  });
});

describe("engine process", () => {
  test("a request out of time ends the process, and the next one gets a fresh process", async () => {
    const model = await loadModelPreset(root, "models/gemma-4-e2b-it-litert.json");
    const engine = await startEngine({
      model, library: "unused", weights: "unused", maxReplyBytes: 1 << 20, signal: AbortSignal.timeout(20_000),
      engineProcess: `${import.meta.dir}/replay-engine-process.ts`,
    });
    const request = (content: string) => ({ model: model.id, max_tokens: 16, messages: [{ role: "user" as const, content }] });
    await expect(engine.complete(request("stall"), AbortSignal.timeout(500))).rejects.toThrow("timed out");
    expect((await engine.complete(request("count"), AbortSignal.timeout(20_000))).usage.completion_tokens).toBe(16);
    await engine.stop();
  }, 30_000);
});

describe("settings", () => {
  test("the committed server settings and presets load, and a path outside config/models is refused", async () => {
    await loadServingSettings(root);
    await loadModelPreset(root, "models/gemma-4-e2b-it-litert.json");
    await loadModelPreset(root, "models/qwen3-5-2b-int8-litert.json");
    await expect(loadModelPreset(root, "models/../idhazh.json")).rejects.toThrow("models/");
  });

  test("the newest stable release that ships the library is used, and only well-formed names count", () => {
    const release = (tag_name: string, assets: string[], prerelease = false) => ({
      tag_name, draft: false, prerelease, assets: assets.map(name => ({ name })),
    });
    const listing = [
      release("v0.22.0", ["litert_lm_c_api-1.3.0.zip"], true),
      release("v0.21.0/../x", ["litert_lm_c_api-1.2.0.zip"]),
      release("v0.20.2", ["litert_lm_macos_arm64.tar.gz", "litert_lm_c_api-../evil.zip"]),
      release("v0.20.1", ["litert_lm_c_api-1.1.0.zip"]),
    ];
    expect(pickRuntimeRelease(listing, "litert_lm_c_api-")).toEqual({
      version: "0.20.1", asset: "litert_lm_c_api-1.1.0.zip",
    });
    expect(() => pickRuntimeRelease(listing.slice(0, 3), "litert_lm_c_api-")).toThrow("No release");
  });
});

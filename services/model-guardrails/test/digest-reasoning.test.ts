/** Does the digest's `summarizer_reasoning` decide whether its runtime thinks, with the preset deciding when it is absent? */
import { describe, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SUMMARIZER_BUDGET_REFUSAL } from "@idhazh/common-contracts/summarizer-reasoning";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { decideDigestThinking } from "../src/decide-digest-thinking";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { loadActiveModelRuntime, requestCanaryCompletion } from "../src/load-model-runtime";
import type { ModelTransport } from "../src/load-model-runtime";
import { executeModelCanaries } from "../src/run-canaries";

const CONFIG = join(fileURLToPath(new URL("../../../", import.meta.url)), "config");
const THINKING_PRESET = "models/qwen3.5-9b-q4km-thinking.json";
const PLAIN_PRESET = "models/ornith-1.5-9b-q4km.json";
const BASE_URL = "http://127.0.0.1:8080";
// The Python copy runs this sentence under the same preset name in `backend/tests/contracts/test_summarizer_reasoning.py`.
const refusal = (preset: string) => `The digest sets summarizer_reasoning.mode "on", but ${preset} declares no thinking_close, `
  + 'so its model cannot think. Remove summarizer_reasoning, set its mode "off", or name a preset that declares thinking_close.';
const reply = (message: Record<string, unknown>) => ({ choices: [{ message }] });

describe("the digest's thinking decision", () => {
  const decide = (summarizerReasoning: SummarizerReasoning | undefined, presetThinks: boolean) =>
    decideDigestThinking({ summarizerReasoning, presetThinks, modelsFile: PLAIN_PRESET });

  test("is the preset's own declaration when the setting is absent", () => {
    expect(decide(undefined, true)).toBe(true);
    expect(decide(undefined, false)).toBe(false);
  });

  test("off never thinks and on thinks, whatever else the preset says", () => {
    expect(decide({ mode: "off" }, true)).toBe(false);
    expect(decide({ mode: "off" }, false)).toBe(false);
    expect(decide({ mode: "on" }, true)).toBe(true);
  });

  test("refuses on against a preset that declares no thinking_close, in the words the Python copy uses", () => {
    expect(() => decide({ mode: "on" }, false)).toThrow(refusal(PLAIN_PRESET));
  });
});

describe("the runtime the loader builds", () => {
  const load = (preset: string, setting?: SummarizerReasoning) =>
    loadActiveModelRuntime(CONFIG, preset, BASE_URL, setting);

  test("follows the preset when no setting is passed, as it did before the setting existed", async () => {
    expect(await load(THINKING_PRESET)).toMatchObject({ thinkingEnabled: true, chatTemplateKwargs: { enable_thinking: true } });
    expect(await load(PLAIN_PRESET)).toMatchObject({ thinkingEnabled: false, chatTemplateKwargs: { enable_thinking: false } });
  });

  test("off stops a thinking preset, and on starts nothing a plain preset cannot", async () => {
    expect(await load(THINKING_PRESET, { mode: "off" }))
      .toMatchObject({ thinkingEnabled: false, chatTemplateKwargs: { enable_thinking: false } });
    expect(await load(THINKING_PRESET, { mode: "on" }))
      .toMatchObject({ thinkingEnabled: true, chatTemplateKwargs: { enable_thinking: true } });
    expect(await load(PLAIN_PRESET, { mode: "off" })).toMatchObject({ thinkingEnabled: false });
    await expect(load(PLAIN_PRESET, { mode: "on" })).rejects.toThrow(refusal(PLAIN_PRESET));
  });

  test("sends the decision in both requests of a canary completion", async () => {
    for (const setting of [{ mode: "off" }, undefined] as const) {
      const sent: Record<string, unknown>[] = [];
      const transport: ModelTransport = async (url, body) => {
        sent.push(body);
        return url.endsWith("/apply-template") ? { prompt: "rendered" } : reply({ content: '{"title":"t","summary":"s"}' });
      };
      await requestCanaryCompletion({
        runtime: await load(THINKING_PRESET, setting), systemPrompt: "system", userPrompt: "user", transport,
      });
      expect(sent.map(body => body.chat_template_kwargs)).toEqual(Array(2).fill({ enable_thinking: setting === undefined }));
    }
  });
});

describe("the planted-canary summarizer", () => {
  const DATE = "2026-12-06";
  const request = { date: DATE, run_id: `${DATE}-602`, attempt: 1, git_sha: "b".repeat(40), force: true };

  async function stageConfig(root: string, summarizerReasoning: unknown) {
    const app = JSON.parse(await readFile(join(CONFIG, "idhazh.json"), "utf8"));
    const named = ["model-guardrails-canaries.json", "ledgers.json", "canaries/model-guardrails/manifest.json",
      app.prompt_files.write_digest_summary];
    for (const file of named) {
      await mkdir(dirname(join(root, "config", file)), { recursive: true });
      await copyFile(join(CONFIG, file), join(root, "config", file));
    }
    const staged = summarizerReasoning === undefined ? app : { ...app, summarizer_reasoning: summarizerReasoning };
    await writeFile(join(root, "config", "idhazh.json"), JSON.stringify(staged));
    return join(root, "config");
  }

  test("reads the setting from the digest's config, and refuses a budget in the shared words", async () => {
    const root = await mkdtemp(join(tmpdir(), "guardrails-summarizer-reasoning-"));
    try {
      const settings: (SummarizerReasoning | undefined)[] = [undefined, { mode: "off" }, { mode: "on" }];
      for (const setting of settings) {
        const configRoot = await stageConfig(root, setting);
        expect((await loadGuardrailsConfig(configRoot)).summarizerReasoning, JSON.stringify(setting)).toEqual(setting);
      }
      const configRoot = await stageConfig(root, { mode: "on", budget_tokens: 64 });
      await expect(loadGuardrailsConfig(configRoot)).rejects.toThrow(SUMMARIZER_BUDGET_REFUSAL);
      await stageConfig(root, null);
      await expect(loadGuardrailsConfig(configRoot)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("runs on the decision it loaded, and refuses on before any call when the preset cannot think", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "guardrails-summarizer-run-"));
    try {
      const loaded = await loadGuardrailsConfig(CONFIG);
      const config = {
        ...loaded, modelsFile: THINKING_PRESET, summarizerReasoning: { mode: "off" } as const,
        canaries: { ...loaded.canaries, canaries: loaded.canaries.canaries.slice(0, 1) },
      };
      const sent: Record<string, unknown>[] = [];
      const transport: ModelTransport = async (url, body) => {
        sent.push(body);
        return url.endsWith("/apply-template") ? { prompt: "rendered" } : reply({ content: '{"title":"Clean title","summary":"Clean summary of the news."}' });
      };
      const result = await executeModelCanaries({ request, config, stateRoot: join(scratch, "state"), transport });
      expect(result).toMatchObject({ status: "written", failed_count: 0 });
      expect(sent.map(body => body.chat_template_kwargs)).toEqual(Array(2).fill({ enable_thinking: false }));

      sent.length = 0;
      await expect(executeModelCanaries({
        request: { ...request, run_id: `${DATE}-603` },
        config: { ...config, modelsFile: PLAIN_PRESET, summarizerReasoning: { mode: "on" } },
        stateRoot: join(scratch, "state"), transport,
      })).rejects.toThrow(refusal(PLAIN_PRESET));
      expect(sent).toHaveLength(0);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

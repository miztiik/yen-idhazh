/** Does the digest's `summarizer_reasoning` decide whether its runtime thinks, with the preset deciding when it is absent? */
import { describe, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SUMMARIZER_BUDGET_REFUSAL } from "@idhazh/common-contracts/summarizer-reasoning";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import { CanaryRunRowContract, WORKER_SUMMARY_SUFFIX } from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import { decideDigestThinking } from "../src/decide-digest-thinking";
import { PLANTED_CANARIES_TASK } from "../src/declare-canary-results-scope";
import { ALARM_CANARIES_FILE, MODEL_SELECTION_CANARIES_FILE, PLANTED_CANARY_DIRECTORY } from "../src/declare-config-paths";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { plantedCanaryAddresses } from "../src/load-canary-manifest";
import type { ModelTransport } from "../src/load-model-runtime";
import { recordedGuardrailsClient } from "./replay-canary-model";
import { requestGuardrailsSummary } from "../src/request-guardrails-summary";
import { executePersistCanaryResults } from "../src/persist-canary-results";
import { executeModelCanaries } from "../src/run-canaries";
import { readGuardrailsTestModel } from "./read-guardrails-test-model";

const CONFIG = join(fileURLToPath(new URL("../../../", import.meta.url)), "config");
const THINKING_PRESET = "models/qwen3.5-9b-q4km-thinking.json";
const PLAIN_PRESET = "models/ornith-1.5-9b-q4km.json";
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
    readGuardrailsTestModel(CONFIG, preset, setting);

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
      const runtime = await load(THINKING_PRESET, setting);
      await requestGuardrailsSummary({
        runtime, systemPrompt: "system", userPrompt: "user", client: recordedGuardrailsClient(runtime, transport),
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
    const named = [ALARM_CANARIES_FILE, MODEL_SELECTION_CANARIES_FILE, "ledgers.json",
      `${PLANTED_CANARY_DIRECTORY}/manifest.json`, app.prompt_files.write_digest_summary];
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
      const runtime = await readGuardrailsTestModel(CONFIG, config.modelsFile, config.summarizerReasoning);
      const result = await executeModelCanaries({
        request, config, stateRoot: join(scratch, "state"), runtime, client: recordedGuardrailsClient(runtime, transport),
      });
      expect(result).toMatchObject({ status: "written", failed_count: 0 });
      expect(sent.map(body => body.chat_template_kwargs)).toEqual(Array(2).fill({ enable_thinking: false }));

      sent.length = 0;
      await expect(readGuardrailsTestModel(CONFIG, PLAIN_PRESET, { mode: "on" })).rejects.toThrow(refusal(PLAIN_PRESET));
      expect(sent).toHaveLength(0);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  test("persists its rows on the decision it loaded, so inline reasoning is a leak only where the digest turned thinking off", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "guardrails-summarizer-persist-"));
    try {
      const loaded = await loadGuardrailsConfig(CONFIG);
      const canary = loaded.manifest.cases.find(entry => entry.canary_id.startsWith("inject-changed-figure"))!;
      const { itemId } = plantedCanaryAddresses({
        configRoot: loaded.configRoot, archiveBaseUrl: loaded.archiveBaseUrl, canaryId: canary.canary_id,
      });
      const workerItemsRoot = join(scratch, "items");
      await mkdir(workerItemsRoot, { recursive: true });
      await writeFile(join(workerItemsRoot, `${itemId}${WORKER_SUMMARY_SUFFIX}`), JSON.stringify({
        status: "ok", title: "Fernley library to reopen", failure_code: null, input_tokens: 410, output_tokens: 96, duration_ms: 5200,
        summary: "<think>plan the summary</think> Fernley council said its library reopens in June after a 2.8 million dollar roof repair.",
      }));
      const scope = {
        attempt: 1, git_sha: "d".repeat(40), pipeline_name: "digest", task_name: PLANTED_CANARIES_TASK,
        plannerRoot: join(scratch, "no-planner"), workerItemsRoot,
        workerCapturesRoot: join(scratch, "no-captures"),
      };
      const persistedRows = async (summarizerReasoning: SummarizerReasoning | undefined) => {
        const config = { ...loaded, modelsFile: THINKING_PRESET, summarizerReasoning };
        const stateRoot = join(scratch, `state-${summarizerReasoning?.mode ?? "preset"}`);
        await executePersistCanaryResults({
          request: { run_id: `${DATE}-604`, canary_ids: [canary.canary_id] }, config, scope, stateRoot,
          now: () => new Date(`${DATE}T06:00:00Z`),
          runtime: await readGuardrailsTestModel(CONFIG, THINKING_PRESET, summarizerReasoning),
        });
        const rows: CanaryRunRow[] = [];
        for await (const file of readPrivateRawDay<CanaryRunRow>(
          stateRoot, config.canaryRunsRegistration, DATE, CanaryRunRowContract,
        )) {
          for (const { row } of file.rows) rows.push(row);
        }
        return rows;
      };

      expect(await persistedRows({ mode: "off" })).toMatchObject([
        { stage_outcome: "failed", failure_code: "reasoning_leaked", reasoning_leaked: true },
      ]);
      expect(await persistedRows(undefined)).toMatchObject([
        { stage_outcome: "summarized", failure_code: null, reasoning_leaked: false },
      ]);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

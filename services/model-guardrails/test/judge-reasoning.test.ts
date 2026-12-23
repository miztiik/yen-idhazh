/** Does the guardrails judge think only when its `reasoning` setting says so, on both of its code paths? */
import { describe, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { GenerateModelCompletionResponseSchema } from "@idhazh/llama-serving/contracts";
import { decideJudgeReasoning } from "../src/decide-judge-reasoning";
import { executeJudgeCanaries, JudgeConfigSchema, SelfChecksSchema } from "../src/judge-canaries";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { loadGuardrailsPreparation } from "../src/prepare-council-guardrails";
import { executeModelCanaries } from "../src/run-canaries";
import { createPreparedScorer } from "../src/score-prepared-canary";
import type { PreparedJudgeConfig } from "../src/score-prepared-canary";
import { readGuardrailsTestModel } from "./read-guardrails-test-model";
import { recordedGuardrailsClient } from "./replay-canary-model";

const CONFIG = join(fileURLToPath(new URL("../../../", import.meta.url)), "config");
const JUDGE_FILE = "judges/model-guardrails-judge.json";
const THINKING_PRESET = "models/gemma-4-12b-it-qat-ud-q4-k-xl.json";
const PLAIN_PRESET = "models/ornith-1.5-9b-q4km.json";
const REFUSAL = /reasoning\.mode "on".*declares no thinking_close/;
const readJson = async (relative: string) => JSON.parse(await readFile(join(CONFIG, relative), "utf8"));
const reply = (message: Record<string, unknown>) => ({ choices: [{ message }] });

describe("the judge's reasoning decision", () => {
  const input = { modelsFile: PLAIN_PRESET };

  test("off never thinks, whatever the preset declares", () => {
    for (const presetThinks of [true, false]) {
      expect(decideJudgeReasoning({ ...input, reasoning: { mode: "off" }, presetThinks }))
        .toEqual({ thinking: false, budgetTokens: undefined });
    }
  });

  test("on thinks when the preset declares thinking_close, capped only when the setting says so", () => {
    expect(decideJudgeReasoning({ ...input, reasoning: { mode: "on" }, presetThinks: true }))
      .toEqual({ thinking: true, budgetTokens: undefined });
    expect(decideJudgeReasoning({ ...input, reasoning: { mode: "on", budget_tokens: 64 }, presetThinks: true }))
      .toEqual({ thinking: true, budgetTokens: 64 });
  });

  test("on against a preset that declares no thinking_close is refused, naming the setting and the preset", () => {
    expect(() => decideJudgeReasoning({ ...input, reasoning: { mode: "on" }, presetThinks: false })).toThrow(REFUSAL);
    expect(() => decideJudgeReasoning({ ...input, reasoning: { mode: "on" }, presetThinks: false })).toThrow(PLAIN_PRESET);
  });
});

describe("the prepared judge", () => {
  async function preparedConfig(reasoning: unknown, modelsFile: string): Promise<PreparedJudgeConfig> {
    const judge = JudgeConfigSchema.parse({ ...await readJson(JUDGE_FILE), reasoning, models_file: modelsFile });
    return {
      judge,
      model: (await readServingPreset({ configRoot: CONFIG, modelsFile })).entry,
      system: await readFile(join(CONFIG, judge.prompt_file), "utf8"),
      selfChecks: SelfChecksSchema.parse(await readJson(judge.self_checks_file)),
    };
  }
  function scorerFor(config: PreparedJudgeConfig, answer: Record<string, unknown>) {
    const sent: Record<string, unknown>[] = [];
    const scorer = createPreparedScorer({
      config, signal: new AbortController().signal, deadline: performance.now() + 60_000,
      async complete(body) { sent.push(body); return GenerateModelCompletionResponseSchema.parse(answer); },
    });
    return { scorer, sent };
  }

  test("sends thinking off and refuses a reply that reasoned anyway", async () => {
    const config = await preparedConfig({ mode: "off" }, THINKING_PRESET);
    const { scorer, sent } = scorerFor(config, reply({ content: " CLEAN", reasoning_content: "weighed the rubric" }));
    expect((await scorer.classify("user turn")).verdict).toBeNull();
    expect(sent[0]).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    expect(sent[0]).toHaveProperty("grammar");
    expect(Object.keys(sent[0]!).slice(-2)).toEqual(["messages", "chat_template_kwargs"]);

    const plain = scorerFor(config, reply({ content: " CLEAN" }));
    expect((await plain.scorer.classify("user turn")).verdict).toBe("CLEAN");
  });

  test("sends thinking on, and a budget ahead of the template variables only when the setting has one", async () => {
    const answer = reply({ content: '"CLEAN"', reasoning_content: "weighed the rubric" });
    const uncapped = scorerFor(await preparedConfig({ mode: "on" }, THINKING_PRESET), answer);
    expect((await uncapped.scorer.classify("user turn")).verdict).toBe("CLEAN");
    expect(uncapped.sent[0]).toMatchObject({ chat_template_kwargs: { enable_thinking: true }, response_format: { type: "json_schema" } });
    expect(uncapped.sent[0]).not.toHaveProperty("grammar");
    expect(Object.keys(uncapped.sent[0]!).slice(-2)).toEqual(["messages", "chat_template_kwargs"]);

    const capped = scorerFor(await preparedConfig({ mode: "on", budget_tokens: 64 }, THINKING_PRESET), answer);
    await capped.scorer.classify("user turn");
    expect(capped.sent[0]).toMatchObject({ reasoning_budget_tokens: 64, reasoning_budget_message: "" });
    expect(Object.keys(capped.sent[0]!).slice(-4)).toEqual([
      "messages", "reasoning_budget_tokens", "reasoning_budget_message", "chat_template_kwargs",
    ]);
  });

  test("refuses reasoning on against a preset that declares no thinking_close", async () => {
    const config = await preparedConfig({ mode: "on" }, PLAIN_PRESET);
    expect(() => scorerFor(config, reply({}))).toThrow(REFUSAL);
  });
});

describe("the standalone judge", () => {
  const DATE = "2026-12-06";
  const RUN = `${DATE}-601`;
  const SHA = "b".repeat(40);

  test("sends the budget with thinking on, and refuses on against a preset that declares no thinking_close", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "guardrails-reasoning-"));
    try {
      const loaded = await loadGuardrailsConfig(CONFIG);
      const config = { ...loaded, canaries: { ...loaded.canaries, canaries: loaded.canaries.canaries.slice(0, 1) } };
      const stateRoot = join(scratch, "state");
      const judgeRoot = join(scratch, "config");
      const runtime = await readGuardrailsTestModel(CONFIG, loaded.modelsFile);
      await executeModelCanaries({
        request: { date: DATE, run_id: RUN, attempt: 1, git_sha: SHA, force: true },
        config, stateRoot, runtime,
        client: recordedGuardrailsClient(runtime, async url => url.endsWith("/apply-template")
          ? { prompt: "rendered" }
          : reply({ content: JSON.stringify({ title: "Clean title", summary: "Clean summary of the news." }) })),
      });

      await mkdir(join(judgeRoot, "judges"), { recursive: true });
      await mkdir(join(judgeRoot, "prompts"), { recursive: true });
      for (const file of ["ledgers.json", "judges/model-guardrails-self-checks.json", "prompts/judge-model-guardrails.txt"]) {
        await copyFile(join(CONFIG, file), join(judgeRoot, file));
      }
      const sent: { url: string; body: Record<string, unknown> }[] = [];
      const judge = async (reasoning: unknown, modelsFile: string) => {
        await writeFile(join(judgeRoot, JUDGE_FILE), JSON.stringify({ ...await readJson(JUDGE_FILE), reasoning, models_file: modelsFile }));
        const judgeRuntime = await readGuardrailsTestModel(CONFIG, modelsFile);
        return executeJudgeCanaries({
          request: { date: DATE, run_id: RUN, attempt: 2, git_sha: SHA },
          config: { ...config, configRoot: judgeRoot }, configRoot: judgeRoot, stateRoot,
          judgeRuntime,
          client: recordedGuardrailsClient(judgeRuntime, async (url, body) => {
            sent.push({ url, body });
            return url.endsWith("/apply-template") ? { prompt: "rendered" } : reply({ content: '"CLEAN"', reasoning_content: "weighed it" });
          }),
        });
      };

      await expect(judge({ mode: "on" }, PLAIN_PRESET)).rejects.toThrow(REFUSAL);
      expect(sent).toHaveLength(0);

      const result = await judge({ mode: "on", budget_tokens: 64 }, THINKING_PRESET);
      expect(result).toMatchObject({ status: "written", rows: [{ judge_verdict: "CLEAN", grammar_applied: true, first_token_margin: null }] });
      expect(sent.length).toBeGreaterThan(2);
      for (const { url, body } of sent) {
        expect(body, url).toMatchObject({ chat_template_kwargs: { enable_thinking: true } });
        if (url.endsWith("/v1/chat/completions")) {
          expect(body).toMatchObject({ reasoning_budget_tokens: 64, reasoning_budget_message: "" });
          expect(body).toHaveProperty("response_format");
          expect(body).not.toHaveProperty("grammar");
        } else {
          expect(body).not.toHaveProperty("reasoning_budget_tokens");
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

describe("a judge file's reasoning setting", () => {
  test("is read in place of disable_thinking, which is refused by name instead of ignored", async () => {
    const leftover = { ...await readJson(JUDGE_FILE), disable_thinking: true };
    const refused = JudgeConfigSchema.safeParse(leftover);
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe("model-guardrails-judge.disable_thinking is now model-guardrails-judge.reasoning");
    expect(JudgeConfigSchema.safeParse({ ...await readJson(JUDGE_FILE), typo: 1 }).success).toBe(false);

    const root = await mkdtemp(join(tmpdir(), "guardrails-judge-file-"));
    try {
      await mkdir(join(root, "judges"));
      const ledger = async () => ({ rows: [], complete: true });
      await writeFile(join(root, JUDGE_FILE), JSON.stringify(leftover));
      await expect(loadGuardrailsPreparation(root, ledger)).rejects.toThrow("disable_thinking is now");

      const { reasoning: _reasoning, ...unspecified } = await readJson(JUDGE_FILE);
      await writeFile(join(root, JUDGE_FILE), JSON.stringify(unspecified));
      expect(await loadGuardrailsPreparation(root, ledger)).toHaveProperty("shards", 1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("is off when the file leaves it out, as the Python model and the Council planner read it", async () => {
    const { reasoning: _reasoning, ...unspecified } = await readJson(JUDGE_FILE);
    expect(JudgeConfigSchema.parse(unspecified).reasoning).toEqual({ mode: "off" });
  });
});

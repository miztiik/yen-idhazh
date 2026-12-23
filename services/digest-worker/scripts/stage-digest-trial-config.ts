/** Stage one trial case's named overrides and rebind the same ordered observed model sources. */
import { createHash } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LlamaModelPresetSchema, type ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { bindObservationToPreset, requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingConfigFile, readServingPreset } from "@idhazh/llama-serving/settings";
import { z } from "zod";
import { admitDigestServing } from "../src/admit-digest-serving";
import { digestTrialCaseLayout, readDigestTrialPolicy } from "../src/read-digest-trial-policy";

const CaseApp = z.looseObject({ visuals: z.looseObject({ enabled_kinds: z.array(z.string()) }), run: z.looseObject({}) });

function overrideServerFlag(server: Record<string, unknown>, flags: readonly [string, string], value: number | null) {
  if (value === null) return;
  const used = flags.filter(flag => Object.hasOwn(server, flag));
  if (used.length > 1) throw new Error("The trial cannot override competing spellings of a server setting");
  server[used[0] ?? flags[0]] = value;
}

function applyCaseOverrides(text: string, testCase: { n_ctx: number | null; n_parallel: number | null }) {
  if (testCase.n_ctx === null && testCase.n_parallel === null) return text;
  // The Work manifest preserves the original numeric spelling of unchanged sampling and server flags.
  const numbers = new WeakMap<object, Map<string, { value: number; source: string }>>();
  const parseWithSource = JSON.parse as (text: string,
    reviver: (this: object, key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
  const raw = parseWithSource(text, function (key, value, context) {
    if (typeof value === "number" && context?.source !== undefined) {
      const entries = numbers.get(this) ?? new Map();
      entries.set(key, { value, source: context.source });
      numbers.set(this, entries);
    }
    return value;
  });
  LlamaModelPresetSchema.parse(raw);
  const model = raw as { summarizer: { server: Record<string, unknown> } };
  overrideServerFlag(model.summarizer.server, ["--ctx-size", "-c"], testCase.n_ctx);
  overrideServerFlag(model.summarizer.server, ["--parallel", "-np"], testCase.n_parallel);
  LlamaModelPresetSchema.parse(model);
  const json = JSON as typeof JSON & { rawJSON(value: string): unknown };
  return JSON.stringify(model, function (key, value) {
    const original = numbers.get(this)?.get(key);
    return original !== undefined && Object.is(original.value, value) ? json.rawJSON(original.source) : value;
  }, 2) + "\n";
}

export async function stageDigestTrialConfig(root: string, id: unknown, observation: ModelObservation) {
  const layout = digestTrialCaseLayout(root, id);
  const authorityRoot = join(root, "config");
  const candidateRoot = join(root, "backend", "var", "candidate-config");
  const policy = await readDigestTrialPolicy(root);
  const testCase = policy.test_cases.find(item => item.enabled && item.id === layout.id);
  if (testCase === undefined) throw new Error("The Digest trial case is not enabled");
  const candidate = await readServingPreset({ configRoot: candidateRoot, authorityRoot });
  requireMatchingModelObservation(candidate, observation);
  const app = CaseApp.parse((await readServingConfigFile(candidateRoot, "idhazh.json")).json);
  if (!testCase.asks_for_a_visual_plan) app.visuals.enabled_kinds = [];
  app.run.trial_state_dirname = "pipeline-tests";
  app.run.trial_case_dirname = testCase.id;
  const model = await readServingConfigFile(candidateRoot, candidate.models_file);
  if (createHash("sha256").update(model.contents).digest("hex") !== candidate.preset_sha256) {
    throw new Error("The trial candidate changed after observation admission");
  }
  const path = join(layout.configRoot, ...candidate.models_file.split("/"));
  const bytes = applyCaseOverrides(model.contents.toString("utf8"), testCase);
  await mkdir(dirname(layout.configRoot), { recursive: true });
  await mkdir(layout.configRoot, { mode: 0o700 });
  await mkdir(dirname(path), { mode: 0o700 });
  await writeFile(join(layout.configRoot, "idhazh.json"), JSON.stringify(app, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
  const preset = await readServingPreset({ configRoot: layout.configRoot, authorityRoot });
  const rebound = bindObservationToPreset(preset, observation);
  return { ...layout, observation: rebound };
}

if (import.meta.main) {
  const { observation } = admitDigestServing(process.env);
  const result = await stageDigestTrialConfig(process.cwd(), process.env.TEST_CASE, observation);
  await appendFile(z.string().min(1).parse(process.env.GITHUB_OUTPUT), [
    `config_root=${result.relativeConfigRoot}`, `model_observation=${JSON.stringify(result.observation)}`, "",
  ].join("\n"));
}

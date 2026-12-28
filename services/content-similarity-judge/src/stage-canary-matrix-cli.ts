/** Which bounded files must the hosted canary comparison stage before inference? */
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { applyJudgeServerOverrides } from "@idhazh/model-guardrails/judge-server-overrides";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { CanaryMatrixInputSchema, type MatrixArm, type MatrixInput } from "./declare-canary-matrix";
import { readOfflineSimilarityConfig } from "./capture-similarity-evaluation";
import { DEFAULT_CONFIG_DIR, REPO_ROOT, resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { matrixInputDigest, readMatrixInput, selectMatrixModel } from "./read-canary-matrix";
import { decodeUtf8, SimilarityAppSchema } from "./read-similarity-config";
import { CANARY_FILE, JUDGE_FILE } from "./read-similarity-preparation-settings";
import { SimilarityJudgeSchema } from "./declare-similarity-settings";
import { z } from "zod";

const ClusterPointer = z.object({ recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/u) });
const CLUSTER_FILE = "cluster-stories/settings.json";
const OUTPUT_SECTION = "[verdict-only]\n";

export function withMatrixPromptEdit(original: string, input: MatrixInput, arm: MatrixArm): string {
  if (arm === "p0") return original;
  const parts = original.replace(/\r\n?/gu, "\n").split(OUTPUT_SECTION);
  if (parts.length !== 2) throw new Error("Comparison prompt must have one verdict-only section");
  const edits = arm === "p3" ? [input.settings.prompt_edits.p1, input.settings.prompt_edits.p2] : [input.settings.prompt_edits[arm]];
  return `${parts[0]?.trimEnd()}\n\n${edits.join("\n\n")}\n\n${OUTPUT_SECTION}${parts[1]}`;
}

export async function writeMatrixFile(output: string, name: string, value: string | Uint8Array) {
  const path = resolvePrivateEvaluationOutput(output, name);
  await mkdir(dirname(path), { recursive: true });
  await writeAtomically(path, typeof value === "string" ? Buffer.from(value) : value);
}
export const matrixJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
export const matrixPromptFile = (arm: MatrixArm) => `prompts/matrix-${arm}.txt`;
const loadCheckoutInput = () => readMatrixInput(DEFAULT_CONFIG_DIR,
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim());

export async function stageMatrixConfig(input: MatrixInput, key: string, output: string) {
  const configRoot = DEFAULT_CONFIG_DIR;
  const current = await loadCheckoutInput();
  if (matrixInputDigest(current) !== matrixInputDigest(input)) throw new Error("Study inputs changed after freezing");
  const { models_file } = selectMatrixModel(input, key);
  const read = (file: string) => readCouncilFile(configRoot, file);
  const [appBytes, judgeBytes, canaryBytes, clusterBytes, preset] = await Promise.all([
    read("idhazh.json"), read(JUDGE_FILE), read(CANARY_FILE), read(CLUSTER_FILE),
    readServingPreset({ configRoot, modelsFile: models_file }),
  ]);
  const rawApp = z.record(z.string(), z.unknown()).parse(JSON.parse(decodeUtf8(appBytes)));
  const app = SimilarityAppSchema.parse(rawApp);
  const judge = SimilarityJudgeSchema.parse(JSON.parse(decodeUtf8(judgeBytes)));
  const recipe = ClusterPointer.parse(JSON.parse(decodeUtf8(clusterBytes))).recipe_file.slice("config/".length);
  const [prompt, recipeBytes] = await Promise.all([read(app.prompt_files.compare_articles), read(recipe)]);
  const trial = SimilarityJudgeSchema.parse({ ...judge, models_file,
    reasoning: input.settings.reasoning, explanation: input.settings.explanation });
  const entry = { ...preset.entry, server: applyJudgeServerOverrides(preset.entry, trial.server_overrides) };
  if (entry.thinking_close === null) throw new Error("The selected comparison preset has no thinking close marker");
  for (const [file, bytes] of [
    ["idhazh.json", matrixJson({ ...rawApp, models_file })],
    [JUDGE_FILE, matrixJson(trial)],
    [CANARY_FILE, canaryBytes],
    [CLUSTER_FILE, clusterBytes],
    [recipe, recipeBytes],
    [models_file, matrixJson({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: entry })],
    [app.prompt_files.compare_articles, prompt],
    ...(["p1", "p2", "p3"] as const).map(arm =>
      [matrixPromptFile(arm), withMatrixPromptEdit(decodeUtf8(prompt), input, arm)] as const),
  ] as const) await writeMatrixFile(output, file, bytes);
  await readOfflineSimilarityConfig(output, REPO_ROOT);
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    input: { type: "string" }, model: { type: "string" }, output: { type: "string" },
  } });
  if (!values.output) throw new Error("A private --output is required");
  if (action === "freeze") {
    const input = await loadCheckoutInput();
    await writeMatrixFile(values.output, "input.json", matrixJson(input));
    console.log(`models=${JSON.stringify(input.settings.models.map(model => model.key))}`);
    console.log(`shards=${JSON.stringify(Array.from({ length: input.settings.prompt_shards }, (_, index) => index))}`);
  } else if (action === "stage" && values.input && values.model) {
    const input = CanaryMatrixInputSchema.parse(await Bun.file(values.input).json());
    await stageMatrixConfig(input, values.model, values.output);
  } else {
    throw new Error("Use freeze --output or stage --input --model --output");
  }
}

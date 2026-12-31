/** Which bounded files must the hosted comparison freeze, then stage for one model, before inference? */
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { applyJudgeServerOverrides } from "@idhazh/model-guardrails/judge-server-overrides";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { CanaryMatrixInputSchema, type MatrixInput } from "./declare-canary-matrix";
import { DEFAULT_CONFIG_DIR, REPO_ROOT, resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { readMatrixInput, selectMatrixModel } from "./read-canary-matrix";
import { readPublishedDay } from "./read-published-sides";
import { decodeUtf8 } from "./read-similarity-config";

export async function writeMatrixFile(output: string, name: string, value: string) {
  const path = resolvePrivateEvaluationOutput(output, name);
  await mkdir(dirname(path), { recursive: true });
  await writeAtomically(path, Buffer.from(value));
}
export const matrixJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const checkoutSha = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();

export function requireFrozenCheckout(input: MatrixInput) {
  if (input.git_sha !== checkoutSha()) throw new Error("The frozen input belongs to another commit");
}

/** The config root the serving task reads: one model preset with the judge's server flags, nothing else. */
export async function stageMatrixConfig(input: MatrixInput, key: string, output: string, configRoot = DEFAULT_CONFIG_DIR) {
  const model = selectMatrixModel(input, key);
  if (!("models_file" in model)) throw new Error("An ONNX build reads its committed config and needs no staging");
  const { models_file } = model;
  const [appBytes, preset] = await Promise.all([
    readCouncilFile(configRoot, "idhazh.json"), readServingPreset({ configRoot, modelsFile: models_file }),
  ]);
  const app = z.record(z.string(), z.unknown()).parse(JSON.parse(decodeUtf8(appBytes)));
  const entry = { ...preset.entry, server: applyJudgeServerOverrides(preset.entry, input.judge.server_overrides) };
  if (entry.thinking_close === null) throw new Error("The selected comparison preset has no thinking close marker");
  await writeMatrixFile(output, "idhazh.json", matrixJson({ ...app, models_file }));
  await writeMatrixFile(output, models_file, matrixJson({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: entry }));
  await readServingPreset({ configRoot: output, modelsFile: models_file, authorityRoot: configRoot });
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    cases: { type: "string" }, proof: { type: "boolean" }, input: { type: "string" }, model: { type: "string" },
    output: { type: "string" },
  } });
  if (!values.output) throw new Error("A private --output is required");
  if (action === "freeze" && (values.cases !== undefined) !== Boolean(values.proof)) {
    const input = await readMatrixInput({
      configRoot: DEFAULT_CONFIG_DIR, gitSha: checkoutSha(),
      casesText: values.cases === undefined ? null : await Bun.file(values.cases).text(),
      readDay: date => readPublishedDay(REPO_ROOT, date),
    });
    await writeMatrixFile(values.output, "input.json", matrixJson(input));
    console.log(`models=${JSON.stringify(input.settings.models.map(model => model.key))}`);
    console.log(`slices=${JSON.stringify(Array.from({ length: input.slices }, (_, index) => index))}`);
  } else if (action === "stage" && values.input && values.model) {
    const input = CanaryMatrixInputSchema.parse(await Bun.file(values.input).json());
    requireFrozenCheckout(input);
    await stageMatrixConfig(input, values.model, values.output);
  } else {
    throw new Error("Use freeze (--cases FILE | --proof) --output, or stage --input --model --output");
  }
}

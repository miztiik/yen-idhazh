/** Freeze the named study inputs and verify that each saved slot belongs to them. */
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";
import {
  CanaryMatrixInputSchema, CanaryMatrixResultSchema, CanaryMatrixSettingsSchema, MATRIX_FILE, MatrixOrder,
  type MatrixArm, type MatrixInput, type MatrixPhase, type MatrixResult,
} from "./declare-canary-matrix";
import { decodeUtf8 } from "./read-similarity-config";
import { CANARY_FILE } from "./read-similarity-preparation-settings";
import { shaText } from "./similarity-digests";

export async function readMatrixInput(root: string, configRoot: string): Promise<MatrixInput> {
  const [settingsBytes, canaryBytes] = await Promise.all([
    readCouncilFile(configRoot, MATRIX_FILE), readCouncilFile(configRoot, CANARY_FILE),
  ]);
  const settings = CanaryMatrixSettingsSchema.parse(JSON.parse(decodeUtf8(settingsBytes)));
  const canaryText = decodeUtf8(canaryBytes);
  const canaries = SimilarityCanariesSchema.parse(JSON.parse(canaryText));
  return CanaryMatrixInputSchema.parse({
    version: settings.version, settings, canary_sha256: shaText(canaryText),
    git_sha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    cases: [
      ...canaries.pairs.map(({ id, expected, left, right, basis }) => ({
        id, expected, left: left.summary, right: right.summary,
        title: id.replace(/^(synthetic-)?(yes|no|unclear)-/u, "").replace(/-\d{8}$/u, "").replaceAll("-", " "),
        basis: basis ?? null, cohort: "canary",
      })),
      ...settings.numeric_controls.map(one => ({ ...one, basis: null, cohort: "numeric" })),
    ],
  });
}

export const matrixInputDigest = (input: MatrixInput) => shaText(JSON.stringify(input));
export const matrixResultDigest = (result: MatrixResult) => shaText(JSON.stringify(result));
export const armsForPhase = (phase: MatrixPhase): readonly MatrixArm[] =>
  phase === "baseline" ? ["p0"] : phase === "prompt" ? ["p0", "p1", "p2"] : ["p0", "p3"];
export const shardsForPhase = (input: MatrixInput, phase: MatrixPhase) =>
  phase === "baseline" ? 1 : input.settings.prompt_shards;

export function matrixSchedule(input: MatrixInput, phase: MatrixPhase, shard: number) {
  const width = shardsForPhase(input, phase);
  if (!Number.isInteger(shard) || shard < 0 || shard >= width) throw new Error("Unlisted comparison shard");
  return input.cases.filter(one => phase !== "baseline" || one.cohort === "canary")
    .flatMap((one, index) => {
      if (index % width !== shard) return [];
      const orders = MatrixOrder.options;
      return orders.map((_, offset) => ({ one, order: orders[(offset + index) % orders.length]!, index }));
    });
}

export function selectMatrixModel(input: MatrixInput, key: string) {
  const selected = input.settings.models.find(model => model.key === key);
  if (!selected) throw new Error("Unknown comparison model");
  return selected;
}

export function admitMatrixResult(input: MatrixInput, raw: unknown): MatrixResult {
  const result = CanaryMatrixResultSchema.parse(raw);
  const model = selectMatrixModel(input, result.model);
  const slots = matrixSchedule(input, result.phase, result.shard)
    .map(({ one, order }) => `${one.id}:${order}`);
  if (result.input_sha256 !== matrixInputDigest(input) || result.git_sha !== input.git_sha
    || !result.host.run_id.endsWith(`-${result.run_id}`) || result.host.shard !== result.shard
    || model.models_file !== result.model_observation.models_file
    || result.runtime.sha256 === null
    || !isDeepStrictEqual(result.reasoning, input.settings.reasoning)
    || !isDeepStrictEqual(result.explanation, input.settings.explanation)
    || !armsForPhase(result.phase).includes(result.arm)
    || !isDeepStrictEqual(result.slots.map(slot => `${slot.case_id}:${slot.order}`), slots)) {
    throw new Error("Comparison result does not match the declared inputs and order slots");
  }
  return result;
}

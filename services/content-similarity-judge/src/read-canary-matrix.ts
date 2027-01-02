/** Which frozen cases does each model and slice answer, and does a saved result match them? */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import {
  CanaryMatrixInputSchema, CanaryMatrixResultSchema, CanaryMatrixSettingsSchema, MATRIX_FILE, MATRIX_VERSION,
  MatrixCasesSchema, readingOrderFor, type MatrixCase, type MatrixInput, type MatrixResult, type MatrixSettings,
} from "./declare-canary-matrix";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";
import { SimilarityJudgeSchema } from "./declare-similarity-settings";
import { findPublishedSides, type PublishedDay } from "./read-published-sides";
import { decodeUtf8 } from "./read-similarity-config";
import { CANARY_FILE, JUDGE_FILE } from "./read-similarity-preparation-settings";
import { shaText } from "./similarity-digests";

const ClusterPointer = z.object({ recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/u) });
const Window = z.object({ window_hours: z.number().nonnegative() });
const readText = async (configRoot: string, file: string) => decodeUtf8(await readCouncilFile(configRoot, file));

export async function readMatrixSettings(configRoot: string): Promise<MatrixSettings> {
  return CanaryMatrixSettingsSchema.parse(JSON.parse(await readText(configRoot, MATRIX_FILE)));
}

export function readTrialPrompt(source: string, maxChars: number) {
  const parts = source.replace(/\r\n?/gu, "\n").split("[reask]\n");
  if (parts.length !== 2 || !parts.every(part => part.trim()) || !parts[0]!.includes("{max_chars}")) {
    throw new Error("The trial prompt needs its system text with {max_chars}, then one [reask] line");
  }
  const [system, reask] = parts.map(part => part.trim().replaceAll("{max_chars}", String(maxChars)));
  return { system: system!, reask: reask! };
}

/** `casesText` is the picked pairs' file; without one, only the named proof cases are asked. */
export async function readMatrixInput(input: {
  configRoot: string; gitSha: string; casesText: string | null;
  readDay: (date: string) => Promise<PublishedDay | null>;
}): Promise<MatrixInput> {
  const { configRoot, gitSha, casesText, readDay } = input;
  const [settings, canaryText, judgeText, clusterText] = await Promise.all([
    readMatrixSettings(configRoot), readText(configRoot, CANARY_FILE), readText(configRoot, JUDGE_FILE),
    readText(configRoot, "cluster-stories/settings.json"),
  ]);
  const known = SimilarityCanariesSchema.parse(JSON.parse(canaryText)).pairs.flatMap(pair => {
    const { id, expected, basis, left, right } = pair;
    const side = (one: typeof left) => ({ summary: one.summary, title: null, published_at: null });
    return expected === "UNCLEAR" ? [] : [{
      id, cohort: "known" as const, expected, basis: basis ?? null, reading_order: readingOrderFor(id),
      left: side(left), right: side(right), pair: null,
    }];
  });
  let cases: MatrixCase[] = known;
  if (casesText === null) {
    cases = settings.proof_cases.map(id => {
      const one = known.find(candidate => candidate.id === id);
      if (!one) throw new Error(`Proof case ${id} is not a YES or NO known-answer pair`);
      return one;
    });
  } else {
    const selected = MatrixCasesSchema.parse(JSON.parse(casesText));
    const { min_score, max_score, pairs: limit } = settings.near_line;
    if (selected.selection === "near_line"
      && (selected.min_score !== min_score || selected.max_score !== max_score || selected.pairs.length > limit)) {
      throw new Error("The cases file was selected under other near-line settings");
    }
    const recipeFile = ClusterPointer.parse(JSON.parse(clusterText)).recipe_file.slice("config/".length);
    const { window_hours } = Window.parse(JSON.parse(await readText(configRoot, recipeFile)));
    const sides = await findPublishedSides(selected.pairs, window_hours, readDay);
    cases = [...known, ...selected.pairs.map(pair => ({
      id: pair.pair_key, cohort: selected.selection, expected: null, basis: null,
      reading_order: readingOrderFor(pair.pair_key), ...sides.get(pair.pair_key)!, pair,
    }))];
  }
  return CanaryMatrixInputSchema.parse({
    version: MATRIX_VERSION, settings, git_sha: gitSha, canary_sha256: shaText(canaryText),
    cases_sha256: casesText === null ? null : shaText(casesText),
    judge: SimilarityJudgeSchema.parse(JSON.parse(judgeText)),
    prompt: readTrialPrompt(await readText(configRoot, settings.prompt_file), settings.reason_max_chars),
    slices: casesText === null ? 1 : settings.slices,
    cases,
  });
}

export const matrixInputDigest = (input: MatrixInput) => shaText(JSON.stringify(input));

export function selectMatrixModel(input: MatrixInput, key: string) {
  const selected = input.settings.models.find(model => model.key === key);
  if (!selected) throw new Error("Unknown comparison model");
  return selected;
}

export function matrixSchedule(input: MatrixInput, slice: number): MatrixCase[] {
  if (!Number.isInteger(slice) || slice < 0 || slice >= input.slices) throw new Error("Unlisted comparison slice");
  return input.cases.filter((_, index) => index % input.slices === slice);
}

export function admitMatrixResult(input: MatrixInput, raw: unknown): MatrixResult {
  const result = CanaryMatrixResultSchema.parse(raw);
  const model = selectMatrixModel(input, result.model);
  const served = "onnx" in result
    ? "onnx_build" in model && result.onnx.build === model.onnx_build
    : "models_file" in model && result.model_observation.models_file === model.models_file && result.runtime.sha256 !== null;
  const slots = matrixSchedule(input, result.slice).map(one => [one.id, one.cohort, one.reading_order]);
  if (result.input_sha256 !== matrixInputDigest(input) || result.git_sha !== input.git_sha
    || result.slices !== input.slices || result.host.shard !== result.slice
    || !result.host.run_id.endsWith(`-${result.run_id}`)
    || !served
    || !isDeepStrictEqual(result.reasoning, input.settings.reasoning)
    || result.reason_max_chars !== input.settings.reason_max_chars
    || !isDeepStrictEqual(result.slots.map(slot => [slot.case_id, slot.cohort, slot.reading_order]), slots)) {
    throw new Error("Comparison result does not match the frozen input and its slice");
  }
  return result;
}

export function readMatrixEvidence(input: MatrixInput, documents: readonly unknown[]): MatrixResult[] {
  const results = documents.map(document => admitMatrixResult(input, document));
  if (new Set(results.map(result => `${result.model}:${result.slice}`)).size !== results.length) {
    throw new Error("Duplicate comparison result; choose one attempt for each model and slice");
  }
  return results;
}

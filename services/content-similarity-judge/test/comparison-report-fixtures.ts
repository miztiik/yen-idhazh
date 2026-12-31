/** Which small, in-memory comparison runs do the report tests share? */
import { createHash } from "node:crypto";
import { HOST_HARDWARE_VERSION } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import { LINE_REPLAY_VERSION, LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import type { ReportSources } from "../src/comparison-report/build-report-page";
import type { ReportRunFolder } from "../src/comparison-report/read-report-runs";
import { matrixModelFile, MATRIX_VERSION, type MatrixInput, type MatrixReading, type MatrixResult } from "../src/declare-canary-matrix";
import { RULINGS_VERSION, type Rulings } from "../src/declare-canary-report";
import { SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import { DEFAULT_CONFIG_DIR } from "../src/freeze-similarity-evaluation";
import { admitMatrixResult, matrixInputDigest, matrixSchedule, readMatrixInput, readMatrixSettings } from "../src/read-canary-matrix";
import type { PublishedDay } from "../src/read-published-sides";
import { CANARY_FILE } from "../src/read-similarity-preparation-settings";
import { selectNearLinePairs } from "../src/select-canary-matrix-cli";

export const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const urlKey = (name: string) => sha(`https://example.test/${name}`);
export const HOSTILE_TITLE = '"><img src=x onerror=alert(1)>';
export const HOSTILE_SUMMARY = "</script><script>alert(2)</script> A fire.";
export const HOSTILE_REASON = 'See <a href="https://evil.test">this</a> <img src=x>';

/** Scores 0.86, 0.83 and 0.81 are near the line; 0.95 is outside it, so no judge reads "sport". */
export const PAIRS = { fire: 0.86, vote: 0.83, match: 0.81, sport: 0.95 };
const CHANCES: Record<keyof typeof PAIRS, number> = { fire: 0.5, vote: 0.25, match: 0.5, sport: 0.1 };
export const chanceOf = (key: string) => CHANCES[(Object.keys(PAIRS) as (keyof typeof PAIRS)[]).find(name => sha(name) === key)!];

export const day = LineReplayDay.parse({
  version: LINE_REPLAY_VERSION, date: "2026-12-20", trusted: true, line_values: [0.85, 0.9],
  pairs: (Object.keys(PAIRS) as (keyof typeof PAIRS)[]).map(name => ({
    pair_key: sha(name), left_url_key: urlKey(`${name}-a`), right_url_key: urlKey(`${name}-b`), cosine: 0.9,
    rescaled_score: PAIRS[name], headline: false,
    judged: { sampling_chance: CHANCES[name], verdict: name === "sport" ? "YES" : "NO", verdict_swapped: name === "sport" ? "YES" : "NO" },
    together: { rules: [true, false], one_line: [false, false] },
  })),
  folded_items: { rules: [3, 1], one_line: [1, 0] },
});

const published: PublishedDay = {
  date: "2026-12-20",
  items: Object.keys(PAIRS).flatMap(name => ["a", "b"].map(side => ({
    source_url: `https://example.test/${name}-${side}`, title: `${HOSTILE_TITLE} ${name}`,
    summary: `${HOSTILE_SUMMARY} ${name}`, published_at: "2026-12-20T08:00:00Z",
  }))),
};
export const readDay = async (date: string) => date === published.date ? published : null;

/** The real known-answer cases and two of the three near-line pairs, frozen as a full run freezes them. */
export async function frozenInput(): Promise<MatrixInput> {
  const { near_line } = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const limited = { ...near_line, pairs: 2 };
  const input = await readMatrixInput({ configRoot: DEFAULT_CONFIG_DIR, gitSha: "a".repeat(40),
    casesText: JSON.stringify(selectNearLinePairs([day], limited)), readDay });
  // The fixtures write llama results, so only the llama judges are asked.
  const models = input.settings.models.filter(model => "models_file" in model);
  return { ...input, settings: { ...input.settings, near_line: limited, models } };
}

const measured = { request_sha256: "e".repeat(64), wall_ms: 1000, finish: "stop", prompt_tokens: 1,
  completion_tokens: 1, thought_tokens: null, timings: null, thinking: "" };
export const accepted = (verdict: "YES" | "NO", reason = "Different dates."): MatrixReading => ({
  state: "accepted", ...measured, answer: JSON.stringify({ verdict, reason }), verdict, reason,
  reason_cleaned: false, reason_other_characters: false,
});
export const refused = (verdict: "YES" | "NO", reason: string): MatrixReading =>
  ({ state: "invalid", ...measured, answer: JSON.stringify({ verdict, reason }), refusal: "reason_characters" });

export type Answering = (judge: number, caseId: string, slice: number) => MatrixReading;

/** One result file per judge and slice; `slices` names the files a half-finished run has written. */
export function runFolder(
  input: MatrixInput, answer: Answering,
  options: { runId?: string; slices?: number[]; cpu?: (judge: number, slice: number) => string } = {},
): ReportRunFolder {
  const { runId = "1", slices = [...Array(input.slices).keys()], cpu = () => "AMD EPYC 7763 64-Core Processor" } = options;
  const results = input.settings.models.flatMap((model, at) => slices.map((slice): MatrixResult => admitMatrixResult(input, {
    version: MATRIX_VERSION, input_sha256: matrixInputDigest(input), git_sha: input.git_sha, run_id: runId, attempt: 1,
    model: model.key, slice, slices: input.slices, model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: matrixModelFile(model), model_id: model.key, preset_sha256: "b".repeat(64),
      files: [{ repo: "example/model", file: "weights.gguf", revision: "a".repeat(40), byte_count: 1,
        content_id: { kind: "sha256", digest: "c".repeat(64) } }],
    },
    runtime: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "d".repeat(64) },
    host: { version: HOST_HARDWARE_VERSION, date: "2026-12-29", run_id: `2026-12-29-${runId}`, job: "measure",
      pipeline_name: "test", task_name: "case-matrix", shard: slice, cpu_model: cpu(at, slice) },
    runner_image: null, server: { "--ctx-size": 16384 }, context_tokens: 16384, reasoning: input.settings.reasoning,
    reason_max_chars: 140, max_tokens: 1022, proof: "proved",
    slots: matrixSchedule(input, slice).map(one => ({ model: model.key, case_id: one.id, cohort: one.cohort,
      reading_order: one.reading_order, host: cpu(at, slice), reading: answer(at, one.id, slice) })),
  })));
  return { folder: `run-${runId}`, input, results };
}

export const rulingsOf = (rulings: Record<string, "same" | "different" | "skip">): Rulings => ({
  version: RULINGS_VERSION, rulings: Object.entries(rulings).map(([pair_key, ruling]) => ({ pair_key, ruling })),
});

export async function reportSources(runs: ReportRunFolder[], rulings: Rulings | null = null): Promise<ReportSources> {
  const settings = await readMatrixSettings(DEFAULT_CONFIG_DIR);
  const canaries = SimilarityCanariesSchema.parse(await Bun.file(`${DEFAULT_CONFIG_DIR}/${CANARY_FILE}`).json());
  return {
    runs, days: [day], rulings, settings: settings.report!, planted_case: settings.instruction_check,
    current_models_file: matrixModelFile(runs[0]!.input.settings.models[0]!), today: 0.85, window_hours: 36, readDay,
    canaries: canaries.pairs,
    prompts: { trial: null, live: { file: "config/prompts/compare-articles.txt", system: "YES: same\nNO: different" } },
  };
}

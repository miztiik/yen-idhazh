/** Which judges, prompts, cases and readings do several run folders hold together? */
import { matrixModelFile, type MatrixCase, type MatrixInput, type MatrixReading, type MatrixResult } from "../declare-canary-matrix";
import { matrixSchedule } from "../read-canary-matrix";
import { shaText } from "../similarity-digests";
import type { ReportRunFolder } from "./read-report-runs";

export type MergedJudge = { key: string; name: string; models_file: string; weights: string | null };
export type MergedArm = {
  /** The first 12 hex characters of the prompt's digest: one workflow run may ask two prompts. */
  id: string; run_ids: string[]; system: string; reask: string; reason_max_chars: number; judges: number[];
};
export type MergedCase = MatrixCase & { other_text_runs: string[] };
export type MergedReading = { arm: number; judge: number; case_id: string; reading: MatrixReading; cpu: string | null };
export type MergedRun = { run_id: string; arm: number; git_sha: string; runtime: string; judges: string[]; folder: string };
export type MergedRuns = {
  judges: MergedJudge[]; arms: MergedArm[]; cases: MergedCase[]; readings: MergedReading[]; runs: MergedRun[];
  /** Readings asked again under the same prompt: the first is shown, the second kept beside it. */
  repeats: { judge: number; first: MatrixReading; again: MatrixReading }[];
};
type Prompt = MatrixInput["prompt"];

export const promptId = ({ system, reask }: Prompt) => shaText(JSON.stringify([system, reask])).slice(0, 12);

/** Run ids grow over time; a folder with no result files yet sorts last. */
const runOrder = (run: ReportRunFolder) =>
  run.results.map(result => BigInt(result.run_id)).sort((a, b) => a < b ? -1 : 1)[0] ?? null;
/** Oldest run first; folders of one workflow run put the next trial's prompt last. */
const byAge = (trial: Prompt | null) => (a: ReportRunFolder, b: ReportRunFolder) => {
  const [left, right] = [runOrder(a), runOrder(b)];
  if (left !== right) {
    if (left === null || right === null) return left === null ? 1 : -1;
    return left < right ? -1 : 1;
  }
  const isTrial = (run: ReportRunFolder) => trial !== null && promptId(run.input.prompt) === promptId(trial) ? 1 : 0;
  return isTrial(a) - isTrial(b);
};

const textOf = (one: MatrixCase) => JSON.stringify([one.left.summary, one.right.summary]);

/** The weights a result says it read, and the content digest that must not differ between runs. */
function observedWeights(result: MatrixResult) {
  if ("onnx" in result) {
    const { repo, files } = result.onnx;
    return { name: `${repo}/${files[0]!.path}`, digest: files.map(file => file.sha256).join(" ") };
  }
  const file = result.model_observation.files[0];
  return { name: `${file.repo}/${file.file}`, digest: file.content_id.digest };
}

const runtimeOf = (result: MatrixResult) => "onnx" in result
  ? `transformers.js ${result.onnx.runtime_versions.transformers_js} on onnxruntime ${result.onnx.runtime_versions.onnxruntime_node}`
  : result.runtime.build;

export function mergeReportRuns(folders: readonly ReportRunFolder[], trial: Prompt | null = null): MergedRuns {
  if (folders.length === 0) throw new Error("Name at least one --results folder");
  const ordered = [...folders].sort(byAge(trial));
  const judges: MergedJudge[] = [];
  const arms: MergedArm[] = [];
  const cases = new Map<string, MergedCase>();
  const readings = new Map<string, MergedReading>();
  const weights = new Map<string, { digest: string; folder: string }>();
  const runs: MergedRun[] = [];
  const repeats: MergedRuns["repeats"] = [];

  const judgeAt = (model: MatrixInput["settings"]["models"][number], folder: string) => {
    const modelsFile = matrixModelFile(model);
    const at = judges.findIndex(one => one.key === model.key);
    if (at < 0) return judges.push({ key: model.key, name: model.name, models_file: modelsFile, weights: null }) - 1;
    if (judges[at]!.models_file !== modelsFile) {
      throw new Error(`${folder}: judge ${model.key} names ${modelsFile}, another run ${judges[at]!.models_file}`);
    }
    return at;
  };

  for (const { folder, input, results } of ordered) {
    const runIds = [...new Set(results.map(result => result.run_id))].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);
    const id = promptId(input.prompt);
    let armAt = arms.findIndex(one => one.id === id);
    if (armAt < 0) {
      armAt = arms.push({ id, run_ids: [], judges: [],
        system: input.prompt.system, reask: input.prompt.reask, reason_max_chars: input.settings.reason_max_chars }) - 1;
    }
    const arm = arms[armAt]!;
    arm.run_ids.push(...runIds.filter(run => !arm.run_ids.includes(run)));

    for (const one of input.cases) {
      const held = cases.get(one.id);
      if (!held) cases.set(one.id, { ...one, other_text_runs: [] });
      else if (held.expected !== one.expected || (held.cohort === "known") !== (one.cohort === "known")) {
        throw new Error(`${folder}: case ${one.id} has another expected answer than in an earlier run`);
      } else if (textOf(held) !== textOf(one)) held.other_text_runs.push(runIds[0] ?? folder);
    }

    for (const model of input.settings.models) {
      const judge = judgeAt(model, folder);
      if (!arm.judges.includes(judge)) arm.judges.push(judge);
      for (let slice = 0; slice < input.slices; slice++) {
        const result = results.find(one => one.model === model.key && one.slice === slice);
        const observed = result && observedWeights(result);
        if (observed) {
          judges[judge]!.weights ??= observed.name;
          const seen = weights.get(`${armAt}:${judge}`);
          if (seen && seen.digest !== observed.digest) {
            throw new Error(`${folder}: judge ${model.key} was read with other weights than in ${seen.folder}`);
          }
          weights.set(`${armAt}:${judge}`, { digest: observed.digest, folder });
        }
        for (const one of matrixSchedule(input, slice)) {
          const slot = result?.slots.find(candidate => candidate.case_id === one.id);
          const reading: MatrixReading = slot?.reading ?? { state: "not_started" };
          const key = `${armAt}:${judge}:${one.id}`;
          const held = readings.get(key);
          if (!held || held.reading.state === "not_started") {
            readings.set(key, { arm: armAt, judge, case_id: one.id, reading, cpu: slot?.host ?? null });
          } else if (reading.state !== "not_started") repeats.push({ judge, first: held.reading, again: reading });
        }
      }
    }
    for (const id of runIds.length ? runIds : [`unread ${folder}`]) {
      const own = results.filter(result => result.run_id === id);
      runs.push({ run_id: id, arm: armAt, git_sha: input.git_sha, folder,
        runtime: own[0] ? runtimeOf(own[0]) : "not started", judges: [...new Set(own.map(result => result.model))] });
    }
  }
  return { judges, arms, cases: [...cases.values()], readings: [...readings.values()], runs, repeats };
}

/** Which named files and current settings does the comparison report read? */
import { join } from "node:path";
import type { z } from "zod";
import { LINE_REPLAY_FILE, LineReplayDay, LineReplaySettings } from "../../../cluster-stories/src/declare-line-replay";
import { loadClusterRecipe, loadClusterSettings, SETTINGS_FILE } from "../../../cluster-stories/src/load-cluster-settings";
import { RulingsSchema } from "../declare-canary-report";
import type { MatrixSettings } from "../declare-canary-matrix";
import { SimilarityCanariesSchema } from "../declare-similarity-canaries";
import { SimilarityJudgeSchema } from "../declare-similarity-settings";
import { readMatrixSettings, readTrialPrompt } from "../read-canary-matrix";
import { readPublishedDay, type PublishedDay } from "../read-published-sides";
import { decodeUtf8, readSimilaritySystemPrompt, SimilarityAppSchema } from "../read-similarity-config";
import { CANARY_FILE, JUDGE_FILE } from "../read-similarity-preparation-settings";
import type { ReportSources } from "./build-report-page";
import { readReportRun } from "./read-report-runs";

export type ReportPaths = { results: readonly string[]; replay: string; rulings?: string };
export type ReportRoots = { repo: string; config: string };

const readText = async (path: string) => decodeUtf8(await Bun.file(path).bytes());

/** The day files the committed replay settings name, one `<date>.json` each. */
async function readReplayDays(repoRoot: string, directory: string) {
  const { days } = LineReplaySettings.parse(await Bun.file(join(repoRoot, LINE_REPLAY_FILE)).json());
  return Promise.all(days.map(async date => {
    const day = LineReplayDay.parse(await Bun.file(join(directory, `${date}.json`)).json());
    if (day.date !== date) throw new Error(`The replay file for ${date} holds another date`);
    return day;
  }));
}

/** The next comparison's prompt and the one the nightly judge reads today. */
async function readPrompts(
  roots: ReportRoots, matrix: MatrixSettings, judge: z.infer<typeof SimilarityJudgeSchema>,
) {
  const app = SimilarityAppSchema.parse(JSON.parse(await readText(join(roots.config, "idhazh.json"))));
  const liveFile = `config/${app.prompt_files.compare_articles}`;
  const trial = readTrialPrompt(await readText(join(roots.config, matrix.prompt_file)), matrix.reason_max_chars);
  return {
    trial: { file: `config/${matrix.prompt_file}`, ...trial },
    live: { file: liveFile, system: await readSimilaritySystemPrompt(roots.repo, liveFile, judge.explanation) },
  };
}

export async function readReportSources(paths: ReportPaths, roots: ReportRoots): Promise<ReportSources> {
  const readConfig = async (file: string) => JSON.parse(await readText(join(roots.config, file))) as unknown;
  const matrix = await readMatrixSettings(roots.config);
  if (!matrix.report) throw new Error("The comparison settings declare no report section");
  const judge = SimilarityJudgeSchema.parse(await readConfig(JUDGE_FILE));
  const recipe = await loadClusterRecipe(roots.repo, await loadClusterSettings(join(roots.repo, SETTINGS_FILE)));
  const days = new Map<string, Promise<PublishedDay | null>>();
  const [runs, replay, rulings, canaries, prompts] = await Promise.all([
    Promise.all(paths.results.map(readReportRun)),
    readReplayDays(roots.repo, paths.replay),
    paths.rulings === undefined ? null : Bun.file(paths.rulings).json().then(raw => RulingsSchema.parse(raw)),
    readConfig(CANARY_FILE).then(raw => SimilarityCanariesSchema.parse(raw)),
    readPrompts(roots, matrix, judge),
  ]);
  return {
    runs, days: replay, rulings, settings: matrix.report, planted_case: matrix.instruction_check,
    current_models_file: judge.models_file, today: recipe.policy.floor_min, window_hours: recipe.window_hours,
    readDay: date => {
      if (!days.has(date)) days.set(date, readPublishedDay(roots.repo, date));
      return days.get(date)!;
    },
    canaries: canaries.pairs, prompts,
  };
}

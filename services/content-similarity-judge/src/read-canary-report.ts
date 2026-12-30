/** Which named files does the comparison report read, and do they belong together? */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { LINE_REPLAY_FILE, LineReplayDay, LineReplaySettings } from "../../cluster-stories/src/declare-line-replay";
import { loadClusterRecipe, loadClusterSettings, SETTINGS_FILE } from "../../cluster-stories/src/load-cluster-settings";
import { CanaryMatrixInputSchema, type MatrixCase, type MatrixInput } from "./declare-canary-matrix";
import { RulingsSchema } from "./declare-canary-report";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "./freeze-similarity-evaluation";
import { matrixInputDigest, readMatrixEvidence, readMatrixSettings } from "./read-canary-matrix";
import { findPublishedSides, readPublishedDay, type PublishedDay } from "./read-published-sides";
import { decodeUtf8 } from "./read-similarity-config";
import { CANARY_FILE } from "./read-similarity-preparation-settings";
import { unreadRuleFolds, type ReportFiles } from "./summarize-canary-report";

export type ReportPaths = { input: string; results: string; replay: string; rulings?: string };

/** One result file per model and slice; a file not there yet is a slice not read yet. */
async function readResults(input: MatrixInput, directory: string) {
  if (!(await stat(directory)).isDirectory()) throw new Error("--results must be the folder holding the result files");
  const names = input.settings.models.flatMap(model =>
    Array.from({ length: input.slices }, (_, slice) => `${model.key}-slice-${slice}.json`));
  const documents: unknown[] = [];
  for (const name of names) {
    const file = Bun.file(join(directory, name));
    if (await file.exists()) documents.push(await file.json());
  }
  return readMatrixEvidence(input, documents);
}

/** The day files the committed replay settings name, one `<date>.json` each. */
async function readReplayDays(repoRoot: string, directory: string) {
  const { days } = LineReplaySettings.parse(await Bun.file(join(repoRoot, LINE_REPLAY_FILE)).json());
  return Promise.all(days.map(async date => {
    const day = LineReplayDay.parse(await Bun.file(join(directory, `${date}.json`)).json());
    if (day.date !== date) throw new Error(`The replay file for ${date} holds another date`);
    return day;
  }));
}

/** Known-answer sides carry no title or time; their canary names the published item that has them. */
async function titleKnownCases(
  cases: readonly MatrixCase[], canaryText: string, readDay: (date: string) => Promise<PublishedDay | null>,
): Promise<MatrixCase[]> {
  const canaries = new Map(SimilarityCanariesSchema.parse(JSON.parse(canaryText)).pairs.map(pair => [pair.id, pair]));
  const published = async (side: MatrixCase["left"], named?: { date: string | null; item_id: string | null }) => {
    if ((side.title !== null && side.published_at !== null) || !named?.date || !named.item_id) return side;
    const item = (await readDay(named.date))?.items.find(one => one.item_id === named.item_id);
    return item ? { ...side, title: item.title, published_at: item.published_at } : side;
  };
  return Promise.all(cases.map(async one => {
    const canary = one.cohort === "known" ? canaries.get(one.id) : undefined;
    return canary
      ? { ...one, left: await published(one.left, canary.left), right: await published(one.right, canary.right) }
      : one;
  }));
}

export async function readCanaryReport(
  paths: ReportPaths, roots = { repo: REPO_ROOT, config: DEFAULT_CONFIG_DIR },
): Promise<ReportFiles> {
  const input = CanaryMatrixInputSchema.parse(await Bun.file(paths.input).json());
  if (input.cases_sha256 === null) throw new Error("The report needs a full-run input, not a thinking proof's");
  if (input.cases.some(one => one.cohort === "named")) {
    throw new Error("The report weighs a near-line sample, not a named list of pairs");
  }
  const { report } = await readMatrixSettings(roots.config);
  if (!report) throw new Error("The comparison settings declare no report section");
  const recipe = await loadClusterRecipe(roots.repo, await loadClusterSettings(join(roots.repo, SETTINGS_FILE)));
  const [results, days, rulings, canaryText] = await Promise.all([
    readResults(input, paths.results),
    readReplayDays(roots.repo, paths.replay),
    paths.rulings === undefined ? null : Bun.file(paths.rulings).json().then(raw => RulingsSchema.parse(raw)),
    Bun.file(join(roots.config, CANARY_FILE)).bytes().then(decodeUtf8),
  ]);
  const readDay = (date: string) => readPublishedDay(roots.repo, date);
  const outside = unreadRuleFolds(days, input.settings.near_line);
  return {
    input, input_sha256: matrixInputDigest(input), results, days, rulings, settings: report,
    today: recipe.policy.floor_min,
    cases: await titleKnownCases(input.cases, canaryText, readDay),
    outsideSides: new Map([...await findPublishedSides(outside, recipe.window_hours, readDay)]
      .map(([key, { left, right }]) => [key, [left, right] as const])),
  };
}

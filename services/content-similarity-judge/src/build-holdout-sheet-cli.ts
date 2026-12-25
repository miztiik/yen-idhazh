/** Choose the borderline pairs worth labelling, render the holdout sheet, and harvest marks into Parquet. */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  AccountingDaySchema,
  CommitShaSchema,
  createSimilarityHoldoutPair,
  deriveUrlKey,
  RunIdSchema,
  SIMILARITY_HOLDOUT_PAIR_VERSION,
  SimilarityHoldoutPairContract,
  type SimilarityHoldoutPair,
} from "@idhazh/common-contracts";
import { writeLogLine, writeLogText } from "@idhazh/common-contracts/write-log-line";
import {
  persistLedger,
  type LedgerRegistration,
  type LedgerSettings,
} from "@idhazh/ledger-file-writer";
import { compareText } from "./declare-similarity-preparation";
import {
  DEFAULT_CONFIG_DIR,
  isWithinDirectory,
  REPO_ROOT,
  resolveNamedEvaluationSource,
} from "./freeze-similarity-evaluation";
import { decodeUtf8 } from "./read-similarity-config";

export const DEFAULT_HOLDOUT_OUT_REL = "test-results/similarity-pairs-to-label";
export const DEFAULT_DIGEST_ROOT_REL = "frontend/public/digest";
export const PUBLISHED_TREES = ["frontend/public", "frontend/build"] as const;
export const HOLDOUT_PRODUCER = "services/content-similarity-judge/build-holdout-sheet-cli";
export const DEFAULT_CORRIDOR = 0.02;
export const DEFAULT_SHEET_TOTAL = 200;
export const EDGE_TOLERANCE = 1e-9;

export const BAND_ORDER = ["just-above", "just-below", "well-above", "well-below"] as const;
export type HoldoutBand = (typeof BAND_ORDER)[number];

export type HoldoutArticle = {
  url: string;
  title: string;
  summary: string;
  source: string;
  date: string;
};

export type ResolvedHoldoutPair = {
  date: string;
  pair_key: string;
  score: number;
  cosine: number;
  headline: boolean;
  band: HoldoutBand;
  left: HoldoutArticle;
  right: HoldoutArticle;
};

export type HoldoutRefusalCounts = {
  "no-article": number;
  "no-score": number;
  "already-drawn": number;
};

const LabelBatchSchema = z.strictObject({
  by_pair_key: z.record(z.string().min(1), z.boolean()),
});

const LedgerRegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string(),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string(),
      grain: z.string(),
      prefix: z.array(z.string()).nullable(),
    })),
  })),
});

const AppLedgerSettingsSchema = z.object({
  ledger: z.object({
    format: z.literal("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]),
    compression_compact: z.enum(["snappy", "zstd", "none"]),
  }),
});

export function bandOf(score: number, line: number, corridor = DEFAULT_CORRIDOR): HoldoutBand {
  if (score >= line) {
    return score - line <= corridor + EDGE_TOLERANCE ? "just-above" : "well-above";
  }
  return line - score <= corridor + EDGE_TOLERANCE ? "just-below" : "well-below";
}

export function spreadOrder<T>(items: readonly T[]): T[] {
  const out: T[] = [];
  const queue: [number, number][] = [[0, items.length - 1]];
  let head = 0;
  while (head < queue.length) {
    const [low, high] = queue[head++]!;
    if (low > high) continue;
    const mid = Math.floor((low + high) / 2);
    out.push(items[mid]!);
    queue.push([low, mid - 1]);
    queue.push([mid + 1, high]);
  }
  return out;
}

export function selectSheetPairs(
  pairs: readonly ResolvedHoldoutPair[],
  options: { line: number; total: number },
): ResolvedHoldoutPair[] {
  const queues: Record<HoldoutBand, ResolvedHoldoutPair[]> = {
    "just-above": [],
    "just-below": [],
    "well-above": [],
    "well-below": [],
  };
  for (const pair of pairs) {
    queues[pair.band].push(pair);
  }
  for (const band of BAND_ORDER) {
    queues[band].sort(
      (a, b) => Math.abs(a.score - options.line) - Math.abs(b.score - options.line)
        || compareText(a.pair_key, b.pair_key),
    );
    if (band === "well-above" || band === "well-below") {
      queues[band] = spreadOrder(queues[band]);
    }
  }

  const taken: ResolvedHoldoutPair[] = [];
  const cursors: Record<HoldoutBand, number> = {
    "just-above": 0,
    "just-below": 0,
    "well-above": 0,
    "well-below": 0,
  };
  while (taken.length < options.total) {
    let moved = false;
    for (const band of BAND_ORDER) {
      if (taken.length >= options.total) break;
      const cursor = cursors[band];
      const queue = queues[band];
      if (cursor < queue.length) {
        taken.push(queue[cursor]!);
        cursors[band] = cursor + 1;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return taken;
}

export function extractHoldoutArticles(dayPayload: unknown, date: string): Map<string, HoldoutArticle> {
  const found = new Map<string, HoldoutArticle>();
  if (typeof dayPayload !== "object" || dayPayload === null || Array.isArray(dayPayload)) {
    return found;
  }
  const items = (dayPayload as { items?: unknown }).items;
  if (!Array.isArray(items)) return found;
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const url = typeof entry.source_url === "string" ? entry.source_url : "";
    if (!url) continue;
    found.set(deriveUrlKey(url), {
      url,
      title: typeof entry.title === "string" ? entry.title : "",
      summary: typeof entry.summary === "string" ? entry.summary : "",
      source: typeof entry.source_name === "string" ? entry.source_name : "",
      date,
    });
  }
  return found;
}

export async function indexDigestArticles(digestRoot: string, days: readonly string[]): Promise<Map<string, HoldoutArticle>> {
  if (days.length === 0) throw new Error("name at least one UTC day");
  const sortedDays = [...new Set(days)].sort(compareText);
  const found = new Map<string, HoldoutArticle>();
  const base = resolve(digestRoot);
  for (const named of sortedDays) {
    if (!AccountingDaySchema.safeParse(named).success) {
      throw new Error(`UTC day must be YYYY-MM-DD: ${JSON.stringify(named)}`);
    }
    const [year, month, day] = named.split("-") as [string, string, string];
    const dayPath = await resolveNamedEvaluationSource(base, `${year}/${month}/${day}/digest.json`);
    const loaded: unknown = JSON.parse(decodeUtf8(await readFile(dayPath)));
    for (const [key, article] of extractHoldoutArticles(loaded, named)) {
      found.set(key, article);
    }
  }
  return found;
}

async function resolveNamedBatchFiles(root: string, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) throw new Error("name at least one input file");
  const sorted = [...new Set(names)].sort(compareText);
  const paths: string[] = [];
  for (const name of sorted) {
    const resolved = await resolveNamedEvaluationSource(root, name);
    const stats = await stat(resolved);
    if (!stats.isFile()) {
      throw new Error(`Named input ${name} is not a regular file`);
    }
    paths.push(resolved);
  }
  return paths;
}

export async function resolveHoldoutPopulation(input: {
  drawRoot: string;
  digestRoot: string;
  line: number;
  corridor: number;
  days: readonly string[];
  draws: readonly string[];
}): Promise<{ pairs: ResolvedHoldoutPair[]; refused: HoldoutRefusalCounts }> {
  const refused: HoldoutRefusalCounts = {
    "no-article": 0,
    "no-score": 0,
    "already-drawn": 0,
  };
  const resolvedPairs: ResolvedHoldoutPair[] = [];
  const seen = new Set<string>();
  const byKey = await indexDigestArticles(input.digestRoot, input.days);
  const drawFiles = await resolveNamedBatchFiles(input.drawRoot, input.draws);

  for (const filePath of drawFiles) {
    const records = parse(decodeUtf8(await readFile(filePath)), {
      columns: true,
      skip_empty_lines: true,
    }) as Record<string, string | undefined>[];
    for (const row of records) {
      const date = row.date ?? "";
      const key = row.pair_key ?? "";
      if (seen.has(key)) {
        refused["already-drawn"] += 1;
        continue;
      }
      const left = byKey.get(row.left_url_key ?? "");
      const right = byKey.get(row.right_url_key ?? "");
      if (left === undefined || right === undefined) {
        refused["no-article"] += 1;
        continue;
      }
      const rawScore = (row.similarity_score ?? "").trim();
      if (rawScore.length === 0) {
        refused["no-score"] += 1;
        continue;
      }
      const score = Number(rawScore);
      if (!Number.isFinite(score)) {
        refused["no-score"] += 1;
        continue;
      }
      const rawCosine = (row.cosine ?? "").trim();
      const cosine = rawCosine.length > 0 && Number.isFinite(Number(rawCosine)) ? Number(rawCosine) : 0;
      seen.add(key);
      resolvedPairs.push({
        date,
        pair_key: key,
        score,
        cosine,
        headline: (row.headline ?? "").toLowerCase() === "true",
        band: bandOf(score, input.line, input.corridor),
        left,
        right,
      });
    }
  }
  return { pairs: resolvedPairs, refused };
}

export function assertHoldoutOutNotPublished(outRoot: string, repoRoot = REPO_ROOT): void {
  const resolvedOut = resolve(outRoot);
  const resolvedRepo = resolve(repoRoot);
  for (const tree of PUBLISHED_TREES) {
    const published = join(resolvedRepo, ...tree.split("/"));
    if (isWithinDirectory(published, resolvedOut)) {
      const displayOut = resolvedOut.replaceAll("\\", "/");
      throw new Error(
        `--out is ${displayOut}, which is inside ${tree} - the sheet is a working artifact and a published one would put unlabelled pairs on the site`,
      );
    }
  }
}

export function renderHoldoutSheetJson(
  pairs: readonly ResolvedHoldoutPair[],
  options: { line: number; corridor: number },
): string {
  return JSON.stringify({
    line: options.line,
    corridor: options.corridor,
    instructions: "Set same_story to true where both articles report the SAME news event, and false where they are different events. A shared topic is not a shared story.",
    pairs: pairs.map(pair => ({
      pair_key: pair.pair_key,
      date: pair.date,
      score: Math.round(pair.score * 10_000) / 10_000,
      band: pair.band,
      left_url: pair.left.url,
      left_date: pair.left.date,
      left_title: pair.left.title,
      left_summary: pair.left.summary,
      right_url: pair.right.url,
      right_date: pair.right.date,
      right_title: pair.right.title,
      right_summary: pair.right.summary,
    })),
  }, null, 2);
}

export function renderHoldoutSheetMarkdown(
  pairs: readonly ResolvedHoldoutPair[],
  options: { line: number; refused: HoldoutRefusalCounts },
): string {
  const counts: Record<HoldoutBand, number> = {
    "just-above": 0,
    "just-below": 0,
    "well-above": 0,
    "well-below": 0,
  };
  for (const pair of pairs) counts[pair.band] += 1;

  const refusedSummary = `{'no-article': ${options.refused["no-article"]}, 'no-score': ${options.refused["no-score"]}, 'already-drawn': ${options.refused["already-drawn"]}}`;
  const lines = [
    "# Borderline pairs to label",
    "",
    `The line is ${options.line.toFixed(3)}. A pair at or above it is ELIGIBLE to merge - whether the day merged it depends on the whole group and on both items being on one day, neither of which a row here can see.`,
    "",
    "| Band | Pairs |",
    "| --- | --- |",
    ...BAND_ORDER.map(band => `| ${band} | ${counts[band]} |`),
    "",
    `Refused: ${refusedSummary}`,
    "",
  ];
  for (const [index, pair] of pairs.entries()) {
    lines.push(
      `## ${index + 1}. ${pair.score.toFixed(4)} - ${pair.band} - ${pair.date}`,
      "",
      `- **A** [${pair.left.title}](${pair.left.url}) (${pair.left.source})`,
      `  - ${pair.left.summary}`,
      `- **B** [${pair.right.title}](${pair.right.url}) (${pair.right.source})`,
      `  - ${pair.right.summary}`,
      "",
      `\`${pair.pair_key}\` cosine ${pair.cosine.toFixed(4)}, headline match ${pair.headline ? "True" : "False"}`,
      "",
    );
  }
  return `${lines.join("\n")}\n`;
}

export function asHoldoutRows(
  pairs: readonly ResolvedHoldoutPair[],
  labels: ReadonlyMap<string, boolean> | Readonly<Record<string, boolean>>,
  options: { labelledOn: string; labeller: string },
): SimilarityHoldoutPair[] {
  const labelMap = labels instanceof Map
    ? labels
    : new Map(Object.entries(labels as Readonly<Record<string, boolean>>));
  const sorted = [...pairs].sort((a, b) => compareText(a.pair_key, b.pair_key));
  const rows: SimilarityHoldoutPair[] = [];
  for (const pair of sorted) {
    const mark = labelMap.get(pair.pair_key);
    if (mark === undefined) continue;
    rows.push(createSimilarityHoldoutPair({
      version: SIMILARITY_HOLDOUT_PAIR_VERSION,
      left_url: pair.left.url,
      right_url: pair.right.url,
      left_date: pair.left.date,
      right_date: pair.right.date,
      left_title: pair.left.title,
      right_title: pair.right.title,
      same_story: mark,
      marked_on: options.labelledOn,
      note: `${options.labeller} at score ${pair.score.toFixed(4)}`,
    }));
  }
  return rows;
}

export async function writeHoldoutSheet(input: {
  drawRoot: string;
  digestRoot: string;
  outRoot: string;
  line: number;
  corridor: number;
  total: number;
  days: readonly string[];
  draws: readonly string[];
  repoRoot?: string;
  log?: (message: string) => void;
}): Promise<{ chosenCount: number; resolvedCount: number; refused: HoldoutRefusalCounts }> {
  assertHoldoutOutNotPublished(input.outRoot, input.repoRoot ?? REPO_ROOT);
  const { pairs, refused } = await resolveHoldoutPopulation(input);
  const chosen = selectSheetPairs(pairs, { line: input.line, total: input.total });
  const targetOut = resolve(input.outRoot);
  await mkdir(targetOut, { recursive: true });
  await writeFile(join(targetOut, "pairs.json"), renderHoldoutSheetJson(chosen, input), "utf8");
  await writeFile(join(targetOut, "pairs.md"), renderHoldoutSheetMarkdown(chosen, { line: input.line, refused }), "utf8");
  const relOut = relative(resolve(input.repoRoot ?? REPO_ROOT), targetOut).replaceAll("\\", "/") || ".";
  (input.log ?? writeLogLine)(
    `build-holdout-sheet resolved ${pairs.length} pairs, refused ${JSON.stringify(refused)}, wrote ${chosen.length} to ${relOut}`,
  );
  return { chosenCount: chosen.length, resolvedCount: pairs.length, refused };
}

async function loadHoldoutLedgerTargets(configDir: string): Promise<{
  registration: LedgerRegistration;
  settings: LedgerSettings;
}> {
  const root = resolve(configDir);
  const [ledgersRaw, appRaw] = await Promise.all([
    readFile(join(root, "ledgers.json")),
    readFile(join(root, "idhazh.json")),
  ]);
  const registry = LedgerRegistrySchema.parse(JSON.parse(decodeUtf8(ledgersRaw)));
  const family = registry.families.find(entry => entry.name === "content-similarity-judge");
  const entry = family?.ledgers.find(item => item.name === "holdout-pairs");
  if (!family || !entry || entry.grain !== "raw-and-compact" || entry.prefix === null) {
    throw new Error("holdout-pairs must have one raw-and-compact registration under content-similarity-judge");
  }
  const app = AppLedgerSettingsSchema.parse(JSON.parse(decodeUtf8(appRaw)));
  return {
    registration: {
      name: "holdout-pairs",
      family: family.name,
      lifecycle_status: family.lifecycle_status,
      grain: "raw-and-compact",
      prefix: entry.prefix,
    },
    settings: app.ledger,
  };
}

export async function harvestHoldoutMarks(input: {
  sheetRoot: string;
  stateDir: string;
  pairs: readonly ResolvedHoldoutPair[];
  labeller: string;
  labelledOn: string;
  batches: readonly string[];
  runId: string;
  commitSha: string;
  configDir?: string;
  log?: (message: string) => void;
}): Promise<{ filed: number; missing: number; writtenPath: string | null }> {
  const batchPaths = await resolveNamedBatchFiles(input.sheetRoot, input.batches);
  const labels = new Map<string, boolean>();
  for (const batchPath of batchPaths) {
    const parsed = LabelBatchSchema.parse(JSON.parse(decodeUtf8(await readFile(batchPath))));
    for (const [key, mark] of Object.entries(parsed.by_pair_key)) {
      labels.set(key, mark);
    }
  }
  const marks = asHoldoutRows(input.pairs, labels, {
    labelledOn: input.labelledOn,
    labeller: input.labeller,
  });
  const missing = labels.size - marks.length;
  const emit = input.log ?? writeLogLine;

  if (marks.length === 0) {
    emit(`build-holdout-sheet harvested 0 labelled pairs into no file, ${missing} labels matched no drawn pair`);
    return { filed: 0, missing, writtenPath: null };
  }

  const { registration, settings } = await loadHoldoutLedgerTargets(input.configDir ?? DEFAULT_CONFIG_DIR);
  const persisted = await persistLedger({
    ledger: "holdout-pairs",
    rowContract: SimilarityHoldoutPairContract,
    period: { tier: "raw", covers: input.labelledOn },
    rows: marks,
    writerContext: {
      run_id: input.runId,
      attempt: 1,
      job: "operator",
      pipeline_name: null,
      task_name: null,
      shard: 0,
      producer: HOLDOUT_PRODUCER,
      git_sha: input.commitSha,
    },
    registryEntry: registration,
    ledgerSettings: settings,
    outputRoot: resolve(input.stateDir),
  });

  const writtenPaths = persisted.status === "written" ? persisted.files.map(entry => entry.path) : [];
  const writtenPath = writtenPaths.length > 0 ? writtenPaths.join(", ") : null;
  const filed = writtenPath !== null ? marks.length : 0;
  emit(
    `build-holdout-sheet harvested ${filed} labelled pairs into ${writtenPath ?? "no file"}, ${missing} labels matched no drawn pair`,
  );
  return { filed, missing, writtenPath };
}

const USAGE = [
  "Usage: build-holdout-sheet-cli --draw-root <path> --line <score> --draw <csv> --day <YYYY-MM-DD> [options]",
  "  Sheet options:   [--digest-root <path>] [--out <path>] [--corridor <width>] [--total <count>]",
  "  Harvest options: --harvest --labels <batch.json> --labeller <id> --labelled-on <YYYY-MM-DD> --run-id <YYYY-MM-DD-n> --commit <sha40> [--state-root <path>] [--config-dir <path>]",
].join("\n");

export async function runBuildHoldoutSheetCli(
  argv: readonly string[],
  io: {
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    repoRoot?: string;
  } = {},
): Promise<number> {
  const writeOut = io.stdout ?? (text => process.stdout.write(text));
  const writeErr = io.stderr ?? writeLogText;
  const repoRoot = resolve(io.repoRoot ?? REPO_ROOT);

  if (argv.includes("--help") || argv.includes("-h")) {
    writeOut(`${USAGE}\n`);
    return 0;
  }

  let drawRoot: string | null = null;
  let digestRoot = join(repoRoot, ...DEFAULT_DIGEST_ROOT_REL.split("/"));
  let outRoot = join(repoRoot, ...DEFAULT_HOLDOUT_OUT_REL.split("/"));
  let lineRaw: string | null = null;
  let corridor = DEFAULT_CORRIDOR;
  let total = DEFAULT_SHEET_TOTAL;
  const days: string[] = [];
  const draws: string[] = [];
  const labelBatches: string[] = [];
  let harvestMode = false;
  let stateRoot = join(repoRoot, "state");
  let configDir = join(repoRoot, "config");
  let labeller = "";
  let labelledOn: string | null = null;
  let runId: string | null = null;
  let commitSha: string | null = null;

  const takeValue = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return next;
  };

  try {
    for (let i = 0; i < argv.length; i++) {
      const token = argv[i]!;
      switch (token) {
        case "--draw-root":
          drawRoot = takeValue(i++, token);
          break;
        case "--digest-root":
          digestRoot = takeValue(i++, token);
          break;
        case "--out":
          outRoot = takeValue(i++, token);
          break;
        case "--line":
          lineRaw = takeValue(i++, token);
          break;
        case "--corridor": {
          const val = Number(takeValue(i++, token));
          if (!Number.isFinite(val) || val < 0) throw new Error("--corridor must be nonnegative");
          corridor = val;
          break;
        }
        case "--total": {
          const val = Number(takeValue(i++, token));
          if (!Number.isInteger(val) || val < 1) throw new Error("--total must be a positive integer");
          total = val;
          break;
        }
        case "--day":
          days.push(takeValue(i++, token));
          break;
        case "--draw":
          draws.push(takeValue(i++, token));
          break;
        case "--labels":
          labelBatches.push(takeValue(i++, token));
          break;
        case "--harvest":
          if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) {
            throw new Error("--harvest takes no path argument");
          }
          harvestMode = true;
          break;
        case "--state-root":
          stateRoot = takeValue(i++, token);
          break;
        case "--config-dir":
          configDir = takeValue(i++, token);
          break;
        case "--labeller":
          labeller = takeValue(i++, token);
          break;
        case "--labelled-on":
          labelledOn = takeValue(i++, token);
          if (!AccountingDaySchema.safeParse(labelledOn).success) {
            throw new Error(`${JSON.stringify(labelledOn)} is not a UTC day written YYYY-MM-DD`);
          }
          break;
        case "--run-id":
          runId = takeValue(i++, token);
          if (!RunIdSchema.safeParse(runId).success) {
            throw new Error(`${JSON.stringify(runId)} is not a run id written <YYYY-MM-DD>-<number>`);
          }
          break;
        case "--commit":
          commitSha = takeValue(i++, token);
          if (!CommitShaSchema.safeParse(commitSha).success) {
            throw new Error(`${JSON.stringify(commitSha)} is not a full commit id: pass what git rev-parse HEAD prints`);
          }
          break;
        default:
          throw new Error(`Unknown argument ${JSON.stringify(token)}`);
      }
    }

    if (drawRoot === null || lineRaw === null || draws.length === 0 || days.length === 0) {
      throw new Error("--draw-root, --line, --draw, and --day are always required");
    }
    const line = Number(lineRaw);
    if (!Number.isFinite(line)) {
      throw new Error("--line must be a finite score");
    }

    if (harvestMode) {
      if (!labeller.trim() || labelledOn === null || labelBatches.length === 0) {
        throw new Error("--harvest needs --labeller, --labelled-on and --labels");
      }
      if (runId === null) {
        throw new Error("--harvest needs --run-id: written <YYYY-MM-DD>-<number>");
      }
      if (commitSha === null) {
        throw new Error("--harvest needs --commit: pass what git rev-parse HEAD prints");
      }
      const { pairs } = await resolveHoldoutPopulation({
        drawRoot,
        digestRoot,
        line,
        corridor,
        days,
        draws,
      });
      await harvestHoldoutMarks({
        sheetRoot: outRoot,
        stateDir: stateRoot,
        pairs,
        labeller,
        labelledOn,
        batches: labelBatches,
        runId,
        commitSha,
        configDir,
        log: msg => writeErr(`${msg}\n`),
      });
      return 0;
    }

    await writeHoldoutSheet({
      drawRoot,
      digestRoot,
      outRoot,
      line,
      corridor,
      total,
      days,
      draws,
      repoRoot,
      log: msg => writeErr(`${msg}\n`),
    });
    return 0;
  } catch (error) {
    writeErr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

if (import.meta.main) {
  runBuildHoldoutSheetCli(process.argv.slice(2)).then(
    code => process.exit(code),
    () => process.exit(2),
  );
}

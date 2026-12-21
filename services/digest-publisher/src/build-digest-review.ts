/** Build a bounded visual review from one published day and its named worker decisions. */
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { DateStampSchema, readDigestSelection } from "@idhazh/common-contracts";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { VisualDataSchema } from "@idhazh/common-contracts/schemas/visual-data";
import { deriveVisualId, VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { expectedDigestChartPath } from "../../../backend/digest-publication/src/digest-chart-path";
import { DigestReviewQueueSchema, ReviewPopulationSchema } from "./digest-review-queue";
import type { ReviewPopulation, ReviewRow } from "./digest-review-queue";
import { readBoundedWorkerFile } from "./read-bounded-worker-file";
import { renderDigestReview, renderReviewBars } from "./render-digest-review";
import { resolvePublisherWorkspace } from "./resolve-publisher-workspace";

type Candidate = { row: ReviewRow; bars: string; asset: Buffer | null };
const populations = ReviewPopulationSchema.options;
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function plainDirectory(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    if (!info.isDirectory() || await realpath(path) !== path) throw new Error("Review directory is not plain");
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

function populationOf(visual: VisualDecision): ReviewPopulation {
  if (visual.visual_state === "rendered") return "published";
  return visual.kind !== "none" || visual.drafted_chart ? "rejected" : "none";
}

function selectReview(candidates: ReadonlyMap<ReviewPopulation, Candidate[]>, date: string, budget: number) {
  const count = (population: ReviewPopulation) => candidates.get(population)?.length ?? 0;
  const largest = Math.max(1, ...populations.map(count));
  const openedAt = `${new Date().toISOString().slice(0, 19)}Z`;
  const select = (scale: number) => {
    const census = populations.map(population => {
      const seen = count(population);
      return { population, seen, kept: seen ? Math.max(1, Math.floor(seen * scale / largest)) : 0 };
    });
    const rows = census.flatMap(({ population, kept }) => candidates.get(population)?.slice(0, kept) ?? []);
    const sheet = Buffer.from(renderDigestReview({ date, census, rows }));
    const queue = DigestReviewQueueSchema.parse({
      date, built_at: openedAt, budget_bytes: budget, census, rows: rows.map(({ row }) => row),
      bytes_written: sheet.byteLength + rows.reduce((bytes, { asset }) => bytes + (asset?.byteLength ?? 0), 0),
    });
    const bytes = Buffer.from(`${JSON.stringify(queue)}\n`);
    return { queue, bytes, sheet, rows, total: queue.bytes_written + bytes.byteLength };
  };
  const full = select(largest);
  if (full.total <= budget) return full;
  let fit = select(0);
  if (fit.total > budget) throw new Error("Review budget cannot hold its minimum sample");
  let lo = 0;
  let hi = largest;
  while (hi - lo > 1) {
    const scale = Math.floor((lo + hi) / 2);
    const draft = select(scale);
    if (draft.total <= budget) {
      lo = scale;
      fit = draft;
    } else hi = scale;
  }
  return fit;
}

export async function buildDigestReview(input: {
  root: string;
  date: string;
  budgetBytes: number;
  limits: { maxFileBytes: number; maxTotalBytes: number; maxMembers: number };
  current?: { workspace: string; dispatchCount: number };
  signal: AbortSignal;
}) {
  const date = DateStampSchema.parse(input.date);
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error("Invalid review day");
  const root = await realpath(input.root);
  const { maxFileBytes, maxTotalBytes, maxMembers } = input.limits;
  const signal = input.signal;
  let bytesRead = 0;
  const read = async (path: string, optional = false) => {
    try {
      const bytes = await readBoundedWorkerFile(path, Math.min(maxFileBytes, maxTotalBytes - bytesRead), signal);
      bytesRead += bytes.byteLength;
      return bytes;
    } catch (error) {
      if (optional && missing(error)) return null;
      throw error;
    }
  };
  const readRequired = async (path: string) => {
    const bytes = await read(path);
    if (bytes === null) throw new Error("Required review input is absent");
    return decode(bytes);
  };
  const publicRoot = join(root, "frontend", "public");
  const dayDirectory = join(publicRoot, "digest", ...date.split("-"));
  if (!await plainDirectory(dayDirectory)) throw new Error("Review requires a published day");
  const day = DigestDaySchema.parse(await readRequired(join(dayDirectory, "digest.json")));
  if (day.date !== date || day.items.length > maxMembers) throw new Error("Review day is outside its input bounds");
  const items = new Map(day.items.map(item => [item.item_id, item]));
  const candidates = new Map<ReviewPopulation, Candidate[]>();
  const directories = new Map<string, boolean>();
  const review = async (directory: string, itemId: string, urlKey?: string) => {
    if (!directories.has(directory)) directories.set(directory, await plainDirectory(directory));
    const item = items.get(itemId);
    if (item === undefined || directories.get(directory) !== true) return;
    const bytes = await read(join(directory, `${itemId}.visual.json`), true);
    if (bytes === null) return;
    const decision = VisualDecisionSchema.parse(decode(bytes));
    if (decision.item_id !== itemId || (urlKey !== undefined && decision.url_key !== urlKey)) {
      throw new Error("Review decision identifies another article");
    }
    const population = populationOf(decision);
    let asset: Buffer | null = null;
    let bars = "";
    if (decision.data_path !== null) {
      const path = expectedDigestChartPath(date, itemId);
      if (decision.data_path !== path) throw new Error("Review decision names a foreign drawing");
      if (item.visual?.data_path === path) {
        asset = await read(join(dayDirectory, `${itemId}.json`), true);
        if (asset !== null) {
          const data = VisualDataSchema.parse(decode(asset));
          if (data.item_id !== itemId) throw new Error("Review drawing identifies another article");
          bars = renderReviewBars(data);
        }
      }
    }
    const row: ReviewRow = {
      item_id: itemId, url_key: decision.url_key, population, title: item.title, source_url: item.source_url,
      visual_state: decision.visual_state, none_reason: decision.none_reason, rationale: decision.rationale,
      alt_text: decision.alt_text, asset_relpath: asset === null ? null : `assets/${itemId}.json`,
      visual_id: deriveVisualId(decision), planned_type: decision.planned_type, rendered_type: decision.rendered_type,
    };
    const list = candidates.get(population) ?? [];
    list.push({ row, bars, asset });
    candidates.set(population, list);
  };

  if (input.current === undefined) {
    const directory = join(root, "backend", "var", "run", date, "items");
    for (const itemId of [...items.keys()].sort()) await review(directory, itemId);
    if (!directories.has(directory)) directories.set(directory, await plainDirectory(directory));
  } else {
    const { workspace, dispatchCount } = input.current;
    if (!Number.isSafeInteger(dispatchCount) || dispatchCount < 1 || dispatchCount > maxMembers) {
      throw new Error("Review worker count is outside its input bounds");
    }
    const source = await resolvePublisherWorkspace(root, workspace);
    const selectionRoot = join(source, "selection");
    if (!await plainDirectory(selectionRoot)) throw new Error("Review selection directory is absent");
    const selection = readDigestSelection(await readRequired(join(selectionRoot, "selected-articles.json")), dispatchCount);
    if (selection.date !== date || selection.articles.length > maxMembers) throw new Error("Review selection is outside its input bounds");
    const workers = join(source, "worker-artifacts");
    const articles = selection.articles.map(article => {
      if (article.worker_assignment === null) throw new Error("Review selection lacks a worker assignment");
      return { ...article, shard: article.worker_assignment };
    }).sort((a, b) => a.shard - b.shard
      || (a.item_id < b.item_id ? -1 : a.item_id === b.item_id ? 0 : 1));
    for (const article of articles) {
      await review(join(workers, `items-${article.shard}`), article.item_id, article.url_key);
    }
  }
  if (![...directories.values()].some(Boolean)) throw new Error("Review requires materialized worker decisions");

  const artifact = selectReview(candidates, date, input.budgetBytes);
  signal.throwIfAborted();
  const privateRoot = join(root, "backend", "var");
  if (!await plainDirectory(privateRoot)) throw new Error("Review requires a private output directory");
  const reviewRoot = join(privateRoot, "review");
  if (!await plainDirectory(reviewRoot)) await mkdir(reviewRoot, { mode: 0o700 });
  const output = join(reviewRoot, date);
  await mkdir(output, { mode: 0o700 });
  const assets = join(output, "assets");
  await mkdir(assets, { mode: 0o700 });
  for (const { row, asset } of artifact.rows) {
    signal.throwIfAborted();
    if (asset !== null) await writeAtomically(join(assets, `${row.item_id}.json`), asset);
  }
  signal.throwIfAborted();
  await writeAtomically(join(output, "index.html"), artifact.sheet);
  await writeAtomically(join(output, "queue.json"), artifact.bytes);
  return artifact.queue;
}

/** What does one sitting hold: the drawn rows, the evidence for each, and what the report says about them? */
import { basename, join, resolve } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { AppConfigSchema } from "@idhazh/common-contracts/config-files/app-config";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { FeedIngestConfigSchema } from "@idhazh/common-contracts";
import { readOperatorLedgerHistory } from "../../../backend/digest-publication/src/read-operator-ledger";
import { DECILES, drawLabelQueue, shortfalls } from "./draw-label-queue";
import type { DrawnRow } from "./draw-label-queue";
import { EVIDENCE_ROOT, findLabelEvidence } from "./find-label-evidence";
import type { Evidence } from "./find-label-evidence";
import { RefusedError } from "./format-report";
import { readJson } from "./read-reference-files";
import { pathUnder } from "./write-reference-files";

export const RULE = "-".repeat(72);

export type LabelQueue = Readonly<{
  drawId: string; scorer: string; labellers: readonly string[]; queue: readonly DrawnRow[];
  evidence: ReadonlyMap<string, Evidence>; lines: string[];
}>;

/** Every row the ledger holds now, oldest day first; no month is out of reach for a draw. */
async function readEvalLedger(root: string): Promise<EvalRow[]> {
  const read = await readOperatorLedgerHistory({
    stateRoot: join(root, "state"), configRoot: join(root, "config"), ledger: "summary-quality-evals",
  });
  for (const warning of read.warnings) writeEventLine({ event: "label_ledger_notice", ...warning });
  return read.rows.map(row => EvalRowSchema.parse(row));
}

export async function openLabelQueue(
  input: { root: string; drawId?: string | undefined; evidence?: string | undefined },
): Promise<LabelQueue> {
  const { evaluation } = AppConfigSchema.parse(await readJson(join(input.root, "config", "idhazh.json")));
  const planner = FeedIngestConfigSchema.parse(await readJson(join(input.root, "config", "feed-ingest-plan.json")));
  const rows = await readEvalLedger(input.root);
  const newest = rows.at(-1);
  if (newest === undefined) throw new RefusedError("the summary-quality-evals ledger holds no row");
  const scorer = newest.scorer_version;
  const perDecile = evaluation.label_draw_per_decile;
  const drawId = input.drawId || `${newest.date}-decile-${perDecile}`;
  const queue = drawLabelQueue(rows, { drawId, scorer, perDecile });
  const pool = rows.filter(row => row.scorer_version === scorer);
  const days = [...new Set(pool.map(row => row.date))].sort();
  const missing = shortfalls(queue, perDecile);

  const directory = resolve(input.root, input.evidence || EVIDENCE_ROOT);
  const evidence = new Map<string, Evidence>();
  for (const row of queue) {
    evidence.set(row.label_id, await findLabelEvidence(directory, row, planner.partition.max_shards));
  }
  const refused = new Map<string, number>();
  for (const { refusal } of evidence.values()) if (refusal !== null) refused.set(refusal, (refused.get(refusal) ?? 0) + 1);
  const blocked = [...refused.values()].reduce((total, count) => total + count, 0);
  let where: string;
  try {
    where = pathUnder(input.root, directory);
  } catch {
    where = basename(directory);
  }
  const wanted = evaluation.label_min_run_days - days.length;
  const lines = [
    RULE,
    `scorer_version   ${scorer}`,
    `eligible rows    ${pool.length}`,
    `run-days         ${days.length} of ${evaluation.label_min_run_days} -> ${days.join(", ")}`,
    `drawn            ${queue.length} of ${perDecile * DECILES}`,
    ...(missing.length > 0 ? [`shortfall        ${missing.map(([decile, short]) => `decile ${decile}: ${short} short`).join(", ")}`] : []),
    RULE,
    // Stated, not blocked: early labelling is fine, reading a one-day draw as the whole corpus is not.
    ...(wanted > 0 ? [`NOT YET RECALIBRATABLE: ${wanted} more run-days needed at this scorer. A day at another scorer does not count.`] : []),
    `evidence         ${where}`,
    `labellable       ${queue.length - blocked} of ${queue.length}`,
    ...[...refused].sort(([a], [b]) => a < b ? -1 : 1).map(([refusal, count]) => `  ${count} skipped: ${refusal}`),
    RULE,
  ];
  return { drawId, scorer, labellers: evaluation.labellers, queue, evidence, lines };
}

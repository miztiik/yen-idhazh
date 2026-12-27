/** Which rows of the evaluation ledger does one label draw put in front of a person, and in what order? */
import { createHash } from "node:crypto";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";

/** Ten faithfulness buckets, [0.0, 0.1) up to [0.9, 1.0]. */
export const DECILES = 10;
export type DrawnRow = EvalRow & { label_id: string };

export const decileOf = (hhem: number) => Math.min(Math.trunc(hhem * DECILES), DECILES - 1);

/** The draw key and the shuffle key in one: the address, the words, the instrument and the draw. */
export function labelId(row: Pick<EvalRow, "url_key" | "output_digest" | "scorer_version">, drawId: string): string {
  return createHash("sha256")
    .update([drawId, row.url_key, row.output_digest, row.scorer_version].join("|"), "utf8").digest("hex").slice(0, 16);
}

const byLabelId = (a: DrawnRow, b: DrawnRow) => a.label_id < b.label_id ? -1 : a.label_id > b.label_id ? 1 : 0;

/**
 * `perDecile` rows from each decile of one scorer's rows, a short decile giving all it has. The whole pick is
 * sorted by label_id, so the order says nothing about which decile a row came from.
 */
export function drawLabelQueue(
  rows: readonly EvalRow[], draw: { drawId: string; scorer: string; perDecile: number },
): DrawnRow[] {
  const pool = rows.filter(row => row.scorer_version === draw.scorer)
    .map(row => ({ ...row, label_id: labelId(row, draw.drawId) }));
  return Array.from({ length: DECILES }, (_, decile) =>
    pool.filter(row => decileOf(row.hhem) === decile).sort(byLabelId).slice(0, draw.perDecile),
  ).flat().sort(byLabelId);
}

/** Deciles the ledger could not fill, and by how many. */
export function shortfalls(queue: readonly DrawnRow[], perDecile: number): [number, number][] {
  return Array.from({ length: DECILES }, (_, decile): [number, number] =>
    [decile, perDecile - queue.filter(row => decileOf(row.hhem) === decile).length],
  ).filter(([, short]) => short > 0);
}

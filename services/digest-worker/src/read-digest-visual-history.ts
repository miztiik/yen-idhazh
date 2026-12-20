/** Read the trusted, settled prior-day rows used by visual downgrade. */
import { readFile } from "node:fs/promises";
import { DateStampSchema } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualTypeSchema } from "@idhazh/common-contracts/schemas/visual-data";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import type { VisualType, VisualsConfig } from "@idhazh/visuals";

export type DigestPublishedMarks = Readonly<Partial<Record<VisualType, readonly number[]>>>;

export function previousDigestVisualHistoryDays(on: string, lookbackDays: number): string[] {
  const day = DateStampSchema.parse(on);
  const end = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(end.valueOf()) || end.toISOString().slice(0, 10) !== day
    || !Number.isSafeInteger(lookbackDays) || lookbackDays < 1) {
    throw new Error("Digest visual history requires a real UTC day and positive lookback");
  }
  return Array.from({ length: lookbackDays }, (_, index) => {
    const previous = new Date(end);
    previous.setUTCDate(previous.getUTCDate() - index - 1);
    return DateStampSchema.parse(previous.toISOString().slice(0, 10));
  });
}

export function buildDigestVisualMarks(rows: readonly ItemHealthRow[], maxSamples: number): DigestPublishedMarks {
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 1) {
    throw new Error("Digest visual history sample limit must be a positive whole number");
  }
  const sorted = [...rows].sort((left, right) =>
    right.date.localeCompare(left.date)
    || (right.item_ended_at ?? "").localeCompare(left.item_ended_at ?? "")
    || right.run_id.localeCompare(left.run_id)
    || right.item_id.localeCompare(left.item_id),
  );
  const counts = new Map<VisualType, number[]>();
  for (const row of sorted) {
    if (row.outcome !== "ok" || row.planned_type === null
      || row.planned_type !== row.rendered_type || row.downgrade_depth !== 0 || row.marks === null) continue;
    const type = VisualTypeSchema.safeParse(row.planned_type);
    if (!type.success) continue;
    const samples = counts.get(type.data) ?? [];
    if (samples.length < maxSamples) {
      samples.push(row.marks);
      counts.set(type.data, samples);
    }
  }
  return Object.fromEntries(counts) as DigestPublishedMarks;
}

export async function readDigestVisualHistory(input: {
  root: string;
  visualHistoryPath?: string;
  on: string;
  visuals: Pick<VisualsConfig,
    "downgrade_enabled" | "downgrade_lookback_days" | "downgrade_max_samples_per_type">;
}): Promise<DigestPublishedMarks | undefined> {
  if (!input.visuals.downgrade_enabled) return undefined;
  if (input.visualHistoryPath === undefined) {
    throw new Error("Digest visual downgrade requires its private settled history input");
  }
  const days = new Set(previousDigestVisualHistoryDays(input.on, input.visuals.downgrade_lookback_days));
  const path = await regularLedgerPath(
    input.root, input.visualHistoryPath, "file",
    () => new Error("Digest visual history input is not a regular file"),
  );
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)));
  const rows = ItemHealthRowSchema.array().parse(value);
  if (rows.some(row => !days.has(row.date))) {
    throw new Error("Digest visual history includes a day outside the configured lookback");
  }
  return buildDigestVisualMarks(rows, input.visuals.downgrade_max_samples_per_type);
}

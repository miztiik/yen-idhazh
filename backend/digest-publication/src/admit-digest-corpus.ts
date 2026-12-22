/** Does a completed corpus seal describe the exact changes allowed on this base? */
import { isDeepStrictEqual } from "node:util";
import { CorpusFault, CorpusObservationSchema } from "@idhazh/harvest-corpus/contracts";
import type { CorpusObservation, CorpusSeal } from "@idhazh/harvest-corpus/contracts";
import type { CorpusSettings } from "@idhazh/harvest-corpus/config";
import { describeCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot-reading";
import { hashBytes, verifyCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot";
import type { VerifiedCorpus, VerifiedPart } from "@idhazh/harvest-corpus/snapshot";

type Readings = ReturnType<typeof describeCorpusSnapshot>;
type Reading = keyof Readings;
type Outcome = Exclude<CorpusObservation["status"], "prepared"> | "applied";
type AdmittedUpdate = { manifest: Uint8Array; additions: VerifiedPart[]; deletions: string[] };

function compareReadings(observation: CorpusObservation, readings: Readings, allowUnknown: boolean): void {
  for (const key of Object.keys(readings) as Reading[]) {
    if ((!allowUnknown || observation[key] !== null) && observation[key] !== readings[key]) {
      throw new CorpusFault("invalid_snapshot");
    }
  }
}

function changed(observation: CorpusObservation) {
  return {
    status: "corpus_changed" as const,
    observation: CorpusObservationSchema.parse({ ...observation, ...describeCorpusSnapshot(null), status: "corpus_changed" }),
    update: null,
  };
}

function verifyRotation(input: {
  before: VerifiedCorpus; after: VerifiedCorpus; settings: CorpusSettings; month: string;
}) {
  const { before, after, settings, month } = input;
  const baseline = before.snapshot;
  const proposed = after.snapshot;
  const beforeRows = before.parts.flatMap(part => part.rows);
  const afterRows = after.parts.flatMap(part => part.rows);
  const afterKeys = new Set(afterRows.map(row => row.url_key));
  const evicted = beforeRows.filter(row => !afterKeys.has(row.url_key));
  const retained = beforeRows.slice(evicted.length);
  const newRows = afterRows.length - retained.length;
  const sameMonth = baseline.rotation_month === month;
  const priorEvictions = sameMonth ? baseline.evicted_keys_this_month : [];
  const opening = sameMonth ? baseline.opening_rows_remaining : baseline.rows;
  const capacity = sameMonth ? baseline.month_capacity_rows : settings.capacity_rows;
  const refresh = sameMonth ? baseline.month_refresh_percent : settings.monthly_refresh_percent;
  if ((baseline.rotation_month !== null && baseline.rotation_month > month) || proposed.rotation_month !== month
    || proposed.month_capacity_rows !== capacity || proposed.month_refresh_percent !== refresh
    || newRows <= 0 || newRows > settings.max_items_per_run || evicted.length > opening
    || baseline.rows > settings.capacity_rows || proposed.rows > settings.capacity_rows
    || evicted.length !== Math.max(0, newRows - (settings.capacity_rows - baseline.rows))
    || !isDeepStrictEqual(proposed.evicted_keys_this_month, [...priorEvictions, ...evicted.map(row => row.url_key)])
    || proposed.opening_rows_remaining !== opening - evicted.length
    || !retained.every((row, index) => isDeepStrictEqual(row, afterRows[index]))) {
    throw new CorpusFault("invalid_snapshot");
  }
  return { newRows, evictedRows: evicted.length };
}

export async function admitDigestCorpus(input: {
  seal: CorpusSeal;
  baseline: VerifiedCorpus | null;
  unchanged: boolean;
  settings: CorpusSettings;
  currentMonth: () => string;
  readManifest: () => Promise<Uint8Array>;
  readPart: (sha256: string, bytes: number) => Promise<Uint8Array>;
  signal: AbortSignal;
}): Promise<{ observation: CorpusObservation; status: Outcome; update: AdmittedUpdate | null }> {
  const { seal, baseline, settings, signal } = input;
  const observation = seal.observation;
  if ((baseline?.manifestSha256 ?? null) !== seal.baseline_manifest_sha256) throw new CorpusFault("invalid_snapshot");
  if (baseline === null) {
    if (observation.status !== "failed") throw new CorpusFault("invalid_snapshot");
    compareReadings(observation, describeCorpusSnapshot(null), false);
    return { observation, status: "failed", update: null };
  }
  const beforeReading = describeCorpusSnapshot(baseline);
  const update = seal.update;
  if (update === null) {
    if (observation.status === "prepared") throw new CorpusFault("invalid_snapshot");
    compareReadings(observation, beforeReading, true);
    return input.unchanged ? { observation, status: observation.status, update: null } : changed(observation);
  }

  const month = update.prepared_month;
  const manifest = await input.readManifest();
  if (month !== observation.observed_at_utc.slice(0, 7) || hashBytes(manifest) !== update.manifest_sha256) {
    throw new CorpusFault("invalid_snapshot");
  }
  const priorParts = new Map(baseline.parts.map(part => [part.sha256, part]));
  const writeKeys = new Set(update.write_part_sha256s);
  const proposed = await verifyCorpusSnapshot(manifest, (sha256, bytes) => {
    if (writeKeys.has(sha256)) return input.readPart(sha256, bytes);
    const held = priorParts.get(sha256);
    if (held === undefined) throw new CorpusFault("invalid_snapshot");
    return Promise.resolve(held.bytes);
  }, settings, signal);
  const additions = proposed.parts.filter(part => !priorParts.has(part.sha256));
  const proposedKeys = new Set(proposed.parts.map(part => part.sha256));
  const deletions = [...priorParts.keys()].filter(sha256 => !proposedKeys.has(sha256));
  const deleteKeys = new Set(update.delete_part_sha256s);
  if (additions.length !== writeKeys.size || additions.some(part => !writeKeys.has(part.sha256))
    || deletions.length !== deleteKeys.size || deletions.some(sha256 => !deleteKeys.has(sha256))) {
    throw new CorpusFault("invalid_snapshot");
  }
  const { newRows, evictedRows } = verifyRotation({ before: baseline, after: proposed, settings, month });
  compareReadings(observation, {
    ...describeCorpusSnapshot(proposed), rows_before: baseline.snapshot.rows, new_rows: newRows, evicted_rows: evictedRows,
  }, false);
  signal.throwIfAborted();
  return input.unchanged && month === input.currentMonth()
    ? { observation, status: "applied", update: { manifest, additions, deletions } }
    : changed(observation);
}

/** Fail-closed TypeScript reader, lifecycle settler, and Parquet writer for story-clusters. */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  CandidateClusterIdsSchema, CompactIndexSchema, compactPeriods, compareClusterIdentities,
  DateStampSchema, DigestItemIdSchema, FileIdNameSchema, instantMicros,
  RowIdentitySchema, SchemaVersionSchema, Sha256Schema, STORY_CLUSTERS_ROW_VERSION,
  StoryClustersRollupSchema, StoryClustersRowContract, StoryClustersRowSchema,
  WriterIdentitySchema,
} from "@idhazh/common-contracts";
import type {
  CandidateClusterIds, CompactIndex, FileEnvelope, LifecycleChange,
  RowIdentity, StoryClustersRollup, StoryClustersRow, WriterIdentity,
} from "@idhazh/common-contracts";
import { z } from "zod";
import { checkParquetFields, readVerifiedParquetRows } from "./parquet/read-verified-table";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { initializeParquetWasm } from "./parquet/wasm-serializer";
import { persistLedger } from "./persist-ledger";
import type { LedgerRegistration, LedgerSettings } from "./ledger-types";
import { isMaintenanceJob } from "./registration";
import { buildIdentityCells } from "./row-identity";
import { appendIdentityColumns } from "./row-schema";
import { readVerifiedLedgerJson } from "./read-verified-ledger-json";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";

export class StoryClustersLedgerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StoryClustersLedgerError";
  }
}

const PERIODS = ["yearly", "monthly", "daily"] as const;
const FORMATS = [".parquet", ".json"] as const;
const IDENTITY_NAMES = new Set(Object.keys(RowIdentitySchema.shape));
const DAY_MS = 86_400_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const EPHEMERAL_ROLLUP_KEYS = new Set([
  "observed_at_utc",
  "encode_elapsed_ms",
  "cluster_elapsed_ms",
  "verify_elapsed_ms",
  "vector_cache_hits",
  "vector_cache_misses",
]);

type Period = CompactIndex["period"];
type CompactEntry = CompactIndex["entries"][number];

export type StoredVerifiedLedgerRow<T> = {
  identity: RowIdentity;
  day: string;
  row: T;
};

const RegistryFamilySchema = z.object({
  families: z.array(z.object({
    name: z.string(),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    onboarded: DateStampSchema,
    ledgers: z.array(z.object({
      name: z.string(),
      grain: z.string(),
      prefix: z.array(z.string()),
    })),
  })),
});

const CompactionPolicySchema = z.object({
  ledger: z.string(),
  yearly_prune_enable: z.boolean(),
  yearly_keep_months: z.int().positive().nullable(),
});

const AppLedgerSettingsSchema = z.object({
  ledger: z.object({
    format: z.enum(["parquet", "jsonl"]).default("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]).default("snappy"),
    compression_compact: z.enum(["snappy", "zstd", "none"]).default("zstd"),
  }).optional(),
});

export const DigestDayObservationInputSchema = z.object({
  date: DateStampSchema,
  runs: z.array(z.object({
    n: z.int().positive(),
    run_id: z.string().nullable().optional(),
  })).min(1),
  items: z.array(z.object({
    item_id: DigestItemIdSchema,
    same_story_as: DigestItemIdSchema.nullable().default(null),
  })),
});
export type DigestDayObservationInput = z.infer<typeof DigestDayObservationInputSchema>;

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function fail(message: string, cause?: unknown): never {
  throw new StoryClustersLedgerError(message, cause === undefined ? undefined : { cause });
}

function canonicalString(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalString).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => compareClusterIdentities(left, right));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonicalString(child)}`).join(",")}}`;
}

export function parseStoryClusterUtcDayMs(day: string): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day || day.startsWith("0000-")) {
    fail(`Invalid UTC calendar date ${day}`);
  }
  return ms;
}

export function daysAscending(firstDay: string, throughDay: string): string[] {
  const start = parseStoryClusterUtcDayMs(firstDay);
  const end = parseStoryClusterUtcDayMs(throughDay);
  if (start > end) return [];
  const days: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    days.push(new Date(ms).toISOString().slice(0, 10));
  }
  return days;
}

function lastDayOfMonth(monthStem: string): string {
  const [yearText, monthText] = monthStem.split("-");
  const last = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate();
  return `${monthStem}-${String(last).padStart(2, "0")}`;
}

function oldestMonthKept(todayDay: string, months: number): string {
  if (months < 1) fail("keeping fewer than one month would delete the month being written");
  const year = Number(todayDay.slice(0, 4));
  const month = Number(todayDay.slice(5, 7));
  const total = year * 12 + (month - 1) - (months - 1);
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

async function readStoryClustersRegistration(configDir: string): Promise<{
  onboarded: string;
  registration: LedgerRegistration;
}> {
  const registry = RegistryFamilySchema.parse(
    JSON.parse(utf8.decode(await readFile(join(configDir, "ledgers.json")))),
  );
  const family = registry.families.find(entry => entry.name === "story-clusters");
  const ledger = family?.ledgers.find(entry => entry.name === "story-clusters");
  if (!family || !ledger || ledger.grain !== "raw-and-compact") {
    fail("story-clusters is missing from config/ledgers.json");
  }
  return {
    onboarded: family.onboarded,
    registration: {
      name: "story-clusters",
      family: family.name,
      lifecycle_status: family.lifecycle_status,
      grain: "raw-and-compact",
      prefix: ledger.prefix,
    },
  };
}

async function readLedgerWriteSettings(configDir: string): Promise<LedgerSettings> {
  try {
    const parsed = AppLedgerSettingsSchema.parse(
      JSON.parse(utf8.decode(await readFile(join(configDir, "idhazh.json")))),
    );
    const format = parsed.ledger?.format ?? "parquet";
    if (format !== "parquet") fail("story-clusters writer requires parquet ledger format");
    return {
      format: "parquet",
      compression_raw: parsed.ledger?.compression_raw ?? "snappy",
      compression_compact: parsed.ledger?.compression_compact ?? "zstd",
    };
  } catch (error) {
    if (isMissing(error)) {
      return { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" };
    }
    if (error instanceof StoryClustersLedgerError) throw error;
    fail("story-clusters: cannot read config/idhazh.json ledger settings", error);
  }
}

export async function acceptedStoryClusterDays(throughDay: string, configDir: string): Promise<string[]> {
  parseStoryClusterUtcDayMs(throughDay);
  const { onboarded } = await readStoryClustersRegistration(configDir);
  const policy = CompactionPolicySchema.parse(
    JSON.parse(utf8.decode(await readFile(join(configDir, "gardener", "compact-story-clusters.json")))),
  );
  if (policy.ledger !== "story-clusters" || !policy.yearly_prune_enable || policy.yearly_keep_months === null) {
    fail("story-clusters: accepted evidence requires finite yearly retention");
  }
  const oldestMonth = oldestMonthKept(throughDay, policy.yearly_keep_months + 1);
  const floorYear = Math.max(1, Number(oldestMonth.slice(0, 4)));
  const retentionFloor = `${String(floorYear).padStart(4, "0")}-01-01`;
  const first = onboarded > retentionFloor ? onboarded : retentionFloor;
  return daysAscending(first, throughDay);
}

export function compactLedgerStem(stateDir: string, ledger: string, period: Period, covers: string): string {
  const parts = period === "daily"
    ? [covers.slice(0, 4), covers.slice(5, 7), covers.slice(8, 10)]
    : period === "monthly"
      ? [covers.slice(0, 4), covers.slice(5, 7)]
      : [covers, covers];
  return join(stateDir, "compact", ledger, period, ...parts);
}

export async function existingRegularLedgerFiles(stem: string): Promise<string[]> {
  const found: string[] = [];
  for (const suffix of FORMATS) {
    const candidate = `${stem}${suffix}`;
    try {
      const info = await lstat(candidate);
      if (!info.isFile()) fail(`Ledger file ${candidate} must be a regular file`);
      found.push(candidate);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return found;
}

export async function decodeVerifiedLedgerContainer<T>(
  path: string,
  ledger: "story-clusters" | "published",
  expected: { covers: string; period: Period | null; fileId?: string; maxSchemaVersion: string },
  parseRow: (cells: Record<string, unknown>, day: string, envelope: FileEnvelope, identity: RowIdentity) => T,
): Promise<{ path: string; envelope: FileEnvelope; bytes: Uint8Array; sha256: string; rows: StoredVerifiedLedgerRow<T>[] }> {
  const info = await lstat(path);
  if (!info.isFile()) fail(`${ledger}: ledger container cannot be read because it is not a regular file`);
  const bytes = await readFile(path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let envelope: FileEnvelope;
  let records: Record<string, unknown>[];
  try {
    if (bytes[0] === 0x7b) {
      ({ envelope, rows: records } = readVerifiedLedgerJson(bytes));
    } else {
      await initializeParquetWasm();
      envelope = readLedgerParquetEnvelope(bytes, (msg, cause) => new StoryClustersLedgerError(`${msg} (cannot be read)`, { cause }));
      const table = readVerifiedParquetRows(
        bytes,
        envelope.content_sha256,
        (msg, cause) => new StoryClustersLedgerError(`${msg} (cannot be read)`, { cause }),
      );
      checkParquetFields(
        table.fields.filter(field => IDENTITY_NAMES.has(field.name)),
        appendIdentityColumns([], envelope.version),
        (msg, cause) => new StoryClustersLedgerError(`${msg} (cannot be read)`, { cause }),
      );
      records = table.rows;
    }
  } catch (error) {
    if (error instanceof StoryClustersLedgerError) throw error;
    fail(`${ledger}: ledger container cannot be read`, error);
  }

  const raw = expected.period === null;
  const writer = envelope.identity;
  const unit = createUnitId({
    ledger,
    covers: expected.covers,
    runId: writer.run_id,
    job: writer.job,
    pipelineName: writer.pipeline_name,
    taskName: writer.task_name,
    shard: writer.shard,
    producer: writer.producer,
  });
  const fileId = createFileId({ unit, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms });
  if (
    envelope.ledger !== ledger
    || envelope.covers !== expected.covers
    || envelope.period !== expected.period
    || envelope.tier !== (raw ? "raw" : "compact")
    || envelope.row_schema_version > expected.maxSchemaVersion
    || envelope.unit_id !== unit
    || envelope.file_id !== fileId
    || (raw && expected.fileId !== undefined && envelope.file_id !== expected.fileId)
    || (ledger === "story-clusters" && (records.length === 0 || (raw && records.length !== 1)))
  ) {
    fail(`${ledger}: file envelope cannot be read or disagrees with its registered location`);
  }

  const rawIdentity = raw ? buildIdentityCells(ledger, envelope.covers, writer, envelope.unit_id) : undefined;
  const rows = records.map(cells => {
    let identity: RowIdentity;
    try {
      identity = RowIdentitySchema.parse(
        Object.fromEntries([...IDENTITY_NAMES].map(name => [name, cells[name]])),
      );
    } catch (error) {
      fail(`${ledger}: stored row has invalid identity cells`, error);
    }
    const day = identity.covers;
    parseStoryClusterUtcDayMs(day);
    const version = SchemaVersionSchema.safeParse(cells.version);
    if (
      !version.success
      || identity.ledger !== ledger
      || (day !== envelope.covers && !day.startsWith(`${envelope.covers}-`))
      || version.data > envelope.row_schema_version
      || (rawIdentity !== undefined && Object.entries(identity).some(([name, value]) => value !== rawIdentity[name]))
    ) {
      fail(`${ledger}: stored row does not belong to its container`);
    }
    const payloadCells = Object.fromEntries(
      Object.entries(cells).filter(([name]) => !IDENTITY_NAMES.has(name)),
    );
    try {
      return { identity, day, row: parseRow(payloadCells, day, envelope, identity) };
    } catch (error) {
      if (error instanceof StoryClustersLedgerError) throw error;
      fail(`${ledger}: stored row failed contract validation`, error);
    }
  });
  return { path, envelope, bytes, sha256, rows };
}

export async function loadVerifiedCompactIndexes(
  stateDir: string,
  ledger: "story-clusters" | "published",
): Promise<{
  yearly: CompactIndex | undefined;
  monthly: CompactIndex | undefined;
  daily: CompactIndex | undefined;
}> {
  const loaded: Partial<Record<Period, CompactIndex | undefined>> = {};
  let presentCount = 0;
  for (const period of PERIODS) {
    const indexPath = join(stateDir, "compact", ledger, "index", `${period}.json`);
    try {
      const info = await lstat(indexPath);
      if (!info.isFile()) fail(`${ledger}: compact index must be a regular file`);
      presentCount++;
      const parsed = CompactIndexSchema.parse(JSON.parse(utf8.decode(await readFile(indexPath))));
      if (parsed.ledger !== ledger || parsed.period !== period) {
        fail(`${ledger}: compact index declares another ledger or period`);
      }
      loaded[period] = parsed;
    } catch (error) {
      if (isMissing(error)) {
        loaded[period] = undefined;
        continue;
      }
      if (error instanceof StoryClustersLedgerError) throw error;
      fail(`${ledger}: compact indexes are incomplete`, error);
    }
  }
  if (presentCount > 0 && presentCount < PERIODS.length) {
    fail(`${ledger}: compact indexes are incomplete`);
  }
  return { yearly: loaded.yearly, monthly: loaded.monthly, daily: loaded.daily };
}

export async function readVerifiedRawDayContainers<T>(
  stateDir: string,
  ledger: "story-clusters" | "published",
  day: string,
  maxSchemaVersion: string,
  parseRow: (cells: Record<string, unknown>, rowDay: string, envelope: FileEnvelope, identity: RowIdentity) => T,
): Promise<{ path: string; envelope: FileEnvelope; bytes: Uint8Array; sha256: string; rows: StoredVerifiedLedgerRow<T>[] }[]> {
  const [year, month, datePart] = day.split("-");
  const folder = join(stateDir, "raw", ledger, year!, month!, datePart!);
  let entries;
  try {
    const info = await lstat(folder);
    if (!info.isDirectory()) fail(`${ledger} ${day}: expected a raw day folder`);
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return [];
    if (error instanceof StoryClustersLedgerError) throw error;
    fail(`${ledger} ${day}: raw day folder cannot be read`, error);
  }

  const decoded: Awaited<ReturnType<typeof decodeVerifiedLedgerContainer<T>>>[] = [];
  for (const entry of entries) {
    if (entry.name === "index.json" && ledger === "published") continue;
    if (!entry.isFile() || !FileIdNameSchema.safeParse(entry.name).success) {
      fail(`${ledger} ${day}: raw folder contains an unregistered member ${entry.name} that cannot be read`);
    }
    const fileId = entry.name.slice(0, entry.name.lastIndexOf("."));
    const container = await decodeVerifiedLedgerContainer(
      join(folder, entry.name),
      ledger,
      { covers: day, period: null, fileId, maxSchemaVersion },
      parseRow,
    );
    decoded.push(container);
  }
  decoded.sort((left, right) =>
    left.envelope.written_at_ms - right.envelope.written_at_ms
    || compareClusterIdentities(left.envelope.file_id, right.envelope.file_id));
  return decoded;
}

function parseStoryClustersCellRow(
  cells: Record<string, unknown>,
  rowDay: string,
  envelope: FileEnvelope,
): StoryClustersRow {
  const row = StoryClustersRowSchema.parse(cells);
  if (row.date !== rowDay) fail("story-clusters: row date disagrees with covers");
  if (envelope.tier === "raw" && row.assembly_git_sha !== envelope.identity.git_sha) {
    fail("story-clusters: cluster observation differs from its raw writer");
  }
  return row;
}

export function settleAllStoryClusterRevisions(
  files: readonly (readonly StoredVerifiedLedgerRow<StoryClustersRow>[])[],
): StoredVerifiedLedgerRow<StoryClustersRow>[] {
  const revisions = new Map<string, string>();
  const kept = new Map<string, StoredVerifiedLedgerRow<StoryClustersRow>>();
  for (const rows of files) {
    for (const held of rows) {
      const { row } = held;
      const revisionKey = `${row.date}:${row.observation_revision}`;
      const serialized = canonicalString(row);
      const incumbent = revisions.get(revisionKey);
      if (incumbent !== undefined && incumbent !== serialized) {
        fail(`story-clusters ${row.date} has conflicting observations at revision ${row.observation_revision}`);
      }
      revisions.set(revisionKey, serialized);
      if (!kept.has(revisionKey)) {
        kept.set(revisionKey, held);
      }
    }
  }
  return [...kept.values()].sort(
    (left, right) =>
      left.row.date.localeCompare(right.row.date)
      || left.row.observation_revision - right.row.observation_revision,
  );
}

export function settleStoryClusterObservations(
  files: readonly (readonly StoredVerifiedLedgerRow<StoryClustersRow>[])[],
): StoryClustersRow[] {
  const newest = new Map<string, StoryClustersRow>();
  for (const { row } of settleAllStoryClusterRevisions(files)) {
    newest.set(row.date, row);
  }
  return [...newest.values()];
}

async function loadVerifiedStoryClusterDaySources(
  stateDir: string,
  throughDay: string,
  configDir: string,
): Promise<(readonly StoredVerifiedLedgerRow<StoryClustersRow>[])[][]> {
  const wanted = await acceptedStoryClusterDays(throughDay, configDir);
  if (wanted.length === 0) return [];
  const { yearly, monthly, daily } = await loadVerifiedCompactIndexes(stateDir, "story-clusters");
  const years = new Map((yearly ? compactPeriods(yearly) : []).map(entry => [entry.covers, entry]));
  const months = new Map((monthly ? compactPeriods(monthly) : []).map(entry => [entry.covers, entry]));
  const compactDays = new Map((daily ? compactPeriods(daily) : []).map(entry => [entry.covers, entry]));

  const firsts = [
    ...(years.size ? [`${[...years.keys()].sort()[0]!}-01-01`] : []),
    ...(months.size ? [`${[...months.keys()].sort()[0]!}-01`] : []),
    ...(compactDays.size ? [[...compactDays.keys()].sort()[0]!] : []),
  ];
  const edges = [
    ...(years.size ? [`${[...years.keys()].sort().at(-1)!}-12-31`] : []),
    ...(months.size ? [lastDayOfMonth([...months.keys()].sort().at(-1)!)] : []),
    ...(compactDays.size ? [[...compactDays.keys()].sort().at(-1)!] : []),
  ];

  for (const [period, known, requested] of [
    ["yearly", years, new Set(wanted.map(day => day.slice(0, 4)))] as const,
    ["monthly", months, new Set(wanted.map(day => day.slice(0, 7)))] as const,
    ["daily", compactDays, new Set(wanted)] as const,
  ]) {
    for (const covers of [...requested].sort()) {
      if (!known.has(covers)) {
        const unindexed = await existingRegularLedgerFiles(
          compactLedgerStem(stateDir, "story-clusters", period, covers),
        );
        if (unindexed.length > 0) fail(`story-clusters ${covers}: compact file has no index entry`);
      }
    }
  }

  const compactCache = new Map<string, StoredVerifiedLedgerRow<StoryClustersRow>[]>();
  async function readAcceptedCompact(period: Period, entry: CompactEntry) {
    const cacheKey = `${period}:${entry.covers}`;
    const existing = compactCache.get(cacheKey);
    if (existing !== undefined) return existing;
    const candidates = await existingRegularLedgerFiles(
      compactLedgerStem(stateDir, "story-clusters", period, entry.covers),
    );
    const expectedCount = entry.state === "packed" ? 1 : 0;
    if (candidates.length !== expectedCount) {
      fail(`story-clusters ${entry.covers}: compact files disagree with the index`);
    }
    if (candidates.length === 0) {
      compactCache.set(cacheKey, []);
      return [];
    }
    const container = await decodeVerifiedLedgerContainer(
      candidates[0]!,
      "story-clusters",
      { covers: entry.covers, period, maxSchemaVersion: STORY_CLUSTERS_ROW_VERSION },
      parseStoryClustersCellRow,
    );
    if (
      container.bytes.byteLength !== entry.bytes
      || (entry.file_sha256 != null && container.sha256 !== entry.file_sha256)
    ) {
      fail(`story-clusters ${entry.covers}: compact bytes disagree with the index`);
    }
    const distinctRevisions = new Set(
      container.rows.map(held => `${held.day}:${held.row.observation_revision}`),
    );
    if (container.rows.length !== entry.rows || distinctRevisions.size !== entry.rows) {
      fail(`story-clusters ${entry.covers}: compact rows disagree with the index`);
    }
    compactCache.set(cacheKey, container.rows);
    return container.rows;
  }

  const minFirst = firsts.length > 0 ? [...firsts].sort()[0]! : undefined;
  const maxEdge = edges.length > 0 ? [...edges].sort().at(-1)! : undefined;
  const perDaySources: (readonly StoredVerifiedLedgerRow<StoryClustersRow>[])[][] = [];

  for (const day of wanted) {
    const rawFiles = (await readVerifiedRawDayContainers(
      stateDir, "story-clusters", day, STORY_CLUSTERS_ROW_VERSION, parseStoryClustersCellRow,
    )).map(entry => entry.rows);
    const yearEntry = years.get(day.slice(0, 4));
    const monthEntry = months.get(day.slice(0, 7));
    const dayEntry = compactDays.get(day);
    const match = yearEntry !== undefined ? { period: "yearly" as const, entry: yearEntry }
      : monthEntry !== undefined ? { period: "monthly" as const, entry: monthEntry }
      : dayEntry !== undefined ? { period: "daily" as const, entry: dayEntry }
      : undefined;
    if (match === undefined) {
      if (
        (yearly?.expired_through != null && day.slice(0, 4) <= yearly.expired_through)
        || (minFirst !== undefined && maxEdge !== undefined && minFirst <= day && day <= maxEdge)
      ) {
        fail(`story-clusters ${day}: compact coverage is incomplete`);
      }
      perDaySources.push(rawFiles);
      continue;
    }
    const dayLost = match.entry.state === "lost" || match.entry.lost_days.includes(day);
    if (dayLost || match.entry.set_aside > 0) {
      fail(`story-clusters ${day}: compact evidence was lost or set aside`);
    }
    const packedRows = (await readAcceptedCompact(match.period, match.entry)).filter(held => held.day === day);
    perDaySources.push([packedRows, ...rawFiles]);
  }
  return perDaySources;
}

export async function readStoryClusterRevisions(
  stateDir: string,
  throughDay: string,
  configDir: string,
): Promise<StoryClustersRow[]> {
  const perDaySources = await loadVerifiedStoryClusterDaySources(stateDir, throughDay, configDir);
  const revisions: StoryClustersRow[] = [];
  for (const files of perDaySources) {
    revisions.push(...settleAllStoryClusterRevisions(files).map(held => held.row));
  }
  return revisions;
}

export async function readAcceptedStoryClusters(
  stateDir: string,
  throughDay: string,
  configDir: string,
): Promise<StoryClustersRow | null> {
  const perDaySources = await loadVerifiedStoryClusterDaySources(stateDir, throughDay, configDir);
  const settled: StoryClustersRow[] = [];
  for (const files of perDaySources) {
    settled.push(...settleStoryClusterObservations(files));
  }
  return settled.at(-1) ?? null;
}

export function settleStoryClustersLifecycle(
  candidate: CandidateClusterIds,
  previous: StoryClustersRow | null,
  day: string,
  maxLifecycleEntries: number,
): LifecycleChange[] {
  if (maxLifecycleEntries < 1) fail("cluster lifecycle limit must be positive");
  const prior = new Map((previous?.active.clusters ?? []).map(cluster => [cluster.cluster_id, cluster]));
  const active = new Set(candidate.active.clusters.map(cluster => cluster.cluster_id));
  const changes = new Map(candidate.lifecycle.map(change => [change.cluster_id, change]));

  for (const clusterId of active) {
    if (!prior.has(clusterId) && !changes.has(clusterId)) {
      fail("new active UUIDs must have lifecycle evidence");
    }
  }
  const cutoffMicros = instantMicros(candidate.cutoff);
  for (const [clusterId, cluster] of prior) {
    const expired = instantMicros(cluster.expires_at) <= cutoffMicros;
    if (active.has(clusterId)) {
      if (expired) fail("an expired UUID cannot return to the active slice");
      continue;
    }
    const change = changes.get(clusterId);
    const expectedState = expired ? "expired" : "merged";
    if (
      change === undefined
      || change.state !== expectedState
      || change.last_report_at !== cluster.last_report_at
      || change.expires_at !== cluster.expires_at
    ) {
      fail("retired UUIDs must retain their last accepted report and expiry");
    }
  }

  const history = new Map<string, LifecycleChange>(
    previous !== null && previous.date === day
      ? previous.lifecycle.map(change => [change.cluster_id, change])
      : [],
  );
  for (const [clusterId, change] of history) {
    if (change.state !== "active" && active.has(clusterId)) {
      fail("a terminal UUID cannot return to the active slice");
    }
  }
  for (const change of candidate.lifecycle) {
    const held = history.get(change.cluster_id);
    if (held !== undefined && held.state !== "active") {
      if (
        held.state !== change.state
        || held.changed_at !== change.changed_at
        || held.last_report_at !== change.last_report_at
        || held.expires_at !== change.expires_at
        || held.survivor_id !== change.survivor_id
      ) {
        fail("a terminal lifecycle entry cannot change");
      }
      continue;
    }
    if (change.state !== "active" && !prior.has(change.cluster_id)) {
      fail("only an accepted active UUID may be retired");
    }
    history.set(change.cluster_id, change);
  }
  if (history.size > maxLifecycleEntries) {
    fail(`story-clusters ${day}: settled lifecycle exceeds the per-day limit`);
  }
  return [...history.keys()].sort(compareClusterIdentities).map(id => history.get(id)!);
}

function defaultRollupForDigest(
  itemsPublished: number,
  itemsEligible: number,
  itemsFolded: number,
  groupsWithFolds: number,
): StoryClustersRollup {
  return {
    multi_outlet_groups_today: groupsWithFolds,
    same_outlet_only_groups_today: 0,
    faithful_outlet_coverage_sum: itemsFolded + groupsWithFolds,
    total_outlet_coverage_sum: itemsFolded + groupsWithFolds,
    groups_with_earlier_outlets_36h: 0,
    items_linked_earlier_36h: 0,
    grouped_centroid_mean_cosine: groupsWithFolds >= 1 ? 1.0 : null,
    worst_group_centroid_min_cosine: groupsWithFolds >= 1 ? 1.0 : null,
    p10_group_centroid_min_cosine: groupsWithFolds >= 1 ? 1.0 : null,
    boilerplate_collapsed_groups: 0,
    grouped_median_summary_words: groupsWithFolds >= 1 ? 20 : null,
    silhouette_grouped: null,
    silhouette_all: null,
    davies_bouldin_index: null,
    calinski_harabasz_index: null,
    dbcv_index: null,
    hubness_skewness_k10: null,
    items_skipped_missing_time: 0,
    items_skipped_other: Math.max(0, itemsPublished - itemsEligible),
    merges_by_headline: itemsFolded,
    merges_by_singleton_cosine: 0,
    merges_by_centroid_guard: 0,
    merges_by_title_relax: 0,
    merges_vetoed_anchor: 0,
    merges_vetoed_same_outlet: 0,
    merges_vetoed_diameter: 0,
    merges_verified_same_event: 0,
    merges_rejected_different_event: 0,
    merges_deferred_stage2: 0,
    encode_elapsed_ms: 0,
    cluster_elapsed_ms: 0,
    verify_elapsed_ms: 0,
    vector_cache_hits: 0,
    vector_cache_misses: 0,
  };
}

function comparableRowCells(row: StoryClustersRow): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => !EPHEMERAL_ROLLUP_KEYS.has(key)),
  );
}

export type RecordStoryClustersInput = {
  stateDir: string;
  configDir: string;
  day: DigestDayObservationInput;
  digestJson: string;
  candidate: CandidateClusterIds;
  previous: StoryClustersRow | null;
  recipeSha256: string;
  identity: WriterIdentity;
  maxLifecycleEntries: number;
  completedItemIds: readonly string[];
  rollup?: StoryClustersRollup | null;
  observedAtUtc?: string;
  reuseDraft?: boolean;
};

export type RecordStoryClustersResult =
  | { status: "written" | "reused"; path: string; sha256: string; row: StoryClustersRow }
  | { status: "unchanged" | "skipped"; path: null; sha256: null; row: null };

export async function recordStoryClustersObservation(
  rawInput: RecordStoryClustersInput,
): Promise<RecordStoryClustersResult> {
  if (!Number.isSafeInteger(rawInput.maxLifecycleEntries) || rawInput.maxLifecycleEntries < 1) {
    fail("cluster lifecycle limit must be positive");
  }
  const day = DigestDayObservationInputSchema.parse(rawInput.day);
  const candidate = CandidateClusterIdsSchema.parse(rawInput.candidate);
  const previous = rawInput.previous === null ? null : StoryClustersRowSchema.parse(rawInput.previous);
  const identity = WriterIdentitySchema.parse(rawInput.identity);
  const recipeSha256 = Sha256Schema.parse(rawInput.recipeSha256);

  let parsedDigest: DigestDayObservationInput;
  try {
    parsedDigest = DigestDayObservationInputSchema.parse(JSON.parse(rawInput.digestJson));
  } catch (error) {
    fail("cluster candidate does not describe the exact digest and source delivery", error);
  }
  if (
    candidate.cutoff.slice(0, 10) !== day.date
    || !day.runs.some(run => run.run_id === candidate.source_delivery)
    || !isDeepStrictEqual(parsedDigest, day)
  ) {
    fail("cluster candidate does not describe the exact digest and source delivery");
  }
  if (
    previous !== null
    && (previous.date > day.date || instantMicros(candidate.cutoff) < instantMicros(previous.active.cutoff))
  ) {
    fail("cluster candidate cannot precede its accepted base");
  }

  const sameDay = previous !== null && previous.date === day.date ? previous : null;
  const digestSha256 = createHash("sha256").update(rawInput.digestJson, "utf8").digest("hex");
  const digestRevision = day.runs.at(-1)!.n;
  if (sameDay !== null) {
    if (digestRevision < sameDay.digest_revision) {
      fail("cluster observation cannot roll back its digest revision");
    }
    const delivered = sameDay.source_delivery === candidate.source_delivery;
    const unchanged = sameDay.digest_sha256 === digestSha256;
    if ((delivered || unchanged) && candidate.admitted_fresh_keys.length > 0) {
      fail("an already accepted delivery cannot admit fresh reports");
    }
    if (unchanged) {
      return { status: "unchanged", path: null, sha256: null, row: null };
    }
  }

  const completed = new Set(rawInput.completedItemIds);
  const itemsById = new Map(day.items.map(item => [item.item_id, item]));
  for (const id of completed) {
    if (!itemsById.has(id)) fail("completed articles must come from the digest");
  }
  const foldCounts = new Map<string, number>();
  for (const item of day.items) {
    if (item.same_story_as !== null) {
      if (!completed.has(item.item_id) || !completed.has(item.same_story_as)) {
        fail("folds must only link articles whose full representation completed");
      }
      foldCounts.set(item.same_story_as, (foldCounts.get(item.same_story_as) ?? 0) + 1);
    }
  }
  const itemsPublished = day.items.length;
  const itemsEligible = completed.size;
  const itemsFolded = [...foldCounts.values()].reduce((sum, count) => sum + count, 0);
  const groupsWithFolds = foldCounts.size;
  const largestGroupSize = groupsWithFolds > 0 ? Math.max(...foldCounts.values()) + 1 : 0;

  const lifecycle = settleStoryClustersLifecycle(
    candidate, previous, day.date, rawInput.maxLifecycleEntries,
  );
  const rollup = rawInput.rollup != null
    ? StoryClustersRollupSchema.parse(rawInput.rollup)
    : defaultRollupForDigest(itemsPublished, itemsEligible, itemsFolded, groupsWithFolds);
  const observedAtUtc = rawInput.observedAtUtc ?? new Date().toISOString();

  const row = StoryClustersRowSchema.parse({
    version: STORY_CLUSTERS_ROW_VERSION,
    date: day.date,
    observation_revision: sameDay === null ? 1 : sameDay.observation_revision + 1,
    digest_revision: digestRevision,
    digest_sha256: digestSha256,
    assembly_git_sha: identity.git_sha,
    accepted_base: candidate.accepted_base,
    source_delivery: candidate.source_delivery,
    recipe_sha256: recipeSha256,
    items_published: itemsPublished,
    items_grouping_eligible: itemsEligible,
    items_folded: itemsFolded,
    groups_with_folds: groupsWithFolds,
    largest_group_size: largestGroupSize,
    active: candidate.active,
    lifecycle,
    observed_at_utc: observedAtUtc,
    ...rollup,
    active_cluster_count: candidate.active.clusters.length,
    lifecycle_merged_count: lifecycle.filter(change => change.state === "merged").length,
    lifecycle_expired_count: lifecycle.filter(change => change.state === "expired").length,
  });

  const [{ registration }, ledgerSettings] = await Promise.all([
    readStoryClustersRegistration(rawInput.configDir),
    readLedgerWriteSettings(rawInput.configDir),
  ]);
  const acceptsNewRows = registration.lifecycle_status === "active"
    || isMaintenanceJob(identity.job ?? null);

  if (rawInput.reuseDraft && acceptsNewRows) {
    const heldContainers = await readVerifiedRawDayContainers(
      rawInput.stateDir,
      "story-clusters",
      day.date,
      STORY_CLUSTERS_ROW_VERSION,
      parseStoryClustersCellRow,
    );
    const comparableTarget = comparableRowCells(row);
    for (const held of [...heldContainers].reverse()) {
      if (!isDeepStrictEqual(held.envelope.identity, identity)) continue;
      if (held.rows.length === 1 && isDeepStrictEqual(comparableRowCells(held.rows[0]!.row), comparableTarget)) {
        const currentBytes = await readFile(held.path);
        if (Buffer.compare(currentBytes, held.bytes) !== 0) {
          fail("cluster draft bytes changed during receipt validation");
        }
        return {
          status: "reused",
          path: held.path,
          sha256: held.sha256,
          row: held.rows[0]!.row,
        };
      }
    }
  }

  const persisted = await persistLedger({
    ledger: "story-clusters",
    registryEntry: registration,
    rowContract: StoryClustersRowContract,
    rows: [row],
    outputRoot: rawInput.stateDir,
    period: { tier: "raw", covers: day.date },
    writerContext: identity,
    ledgerSettings,
  });
  if (persisted.status !== "written" || persisted.files.length === 0) {
    return { status: "skipped", path: null, sha256: null, row: null };
  }
  const writtenFile = persisted.files[0]!;
  const writtenPath = join(rawInput.stateDir, ...writtenFile.path.split("/"));
  const writtenBytes = await readFile(writtenPath);
  const writtenSha256 = createHash("sha256").update(writtenBytes).digest("hex");
  return { status: "written", path: writtenPath, sha256: writtenSha256, row };
}

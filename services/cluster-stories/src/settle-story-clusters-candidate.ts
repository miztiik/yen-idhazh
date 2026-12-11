/** How does the cluster service read accepted ledger state and settle candidate UUID lifecycle changes? */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CompactIndexSchema, compactPeriods, DateStampSchema,
  DigestItemIdSchema, FileIdNameSchema, RowIdentitySchema,
  SchemaVersionSchema, Sha256Schema,
} from "@idhazh/common-contracts";
import type { CompactIndex, FileEnvelope, RowIdentity } from "@idhazh/common-contracts";
import {
  appendIdentityColumns, buildIdentityCells, checkParquetFields, createFileId,
  createUnitId, initializeParquetWasm, readLedgerParquetEnvelope,
  readVerifiedLedgerJson, readVerifiedParquetRows,
} from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { ClusterInputError } from "./cluster-errors";
import { formatInstantMicros, instantMicros } from "./cluster-utc";
import {
  AcceptedStoryClustersObservation, SettledStoryClusterState, STORY_CLUSTERS_ROW_VERSION,
} from "./declare-cluster-contracts";
import type { ProjectedStoryItem } from "./declare-cluster-contracts";
import {
  AcceptedActiveSlice, CandidateClusterIds, compareIdentities,
} from "./declare-cluster-identity";
import type { LifecycleChange } from "./declare-cluster-identity";

export { AcceptedStoryClustersObservation as AcceptedStoryClustersRowSchema, STORY_CLUSTERS_ROW_VERSION };
export type { AcceptedStoryClustersObservation };
const PUBLISHED_MAX_VERSION = "2026-09-12T18:40";
const PERIODS = ["yearly", "monthly", "daily"] as const;
const FORMATS = [".parquet", ".json"] as const;
const IDENTITY_NAMES = new Set(Object.keys(RowIdentitySchema.shape));
const DAY_MS = 86_400_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });

const PublishedLedgerRowSchema = z.strictObject({
  version: SchemaVersionSchema,
  url_key: Sha256Schema,
  published_on: DateStampSchema,
  item_id: DigestItemIdSchema,
});
type PublishedLedgerRow = z.infer<typeof PublishedLedgerRowSchema>;

const RegistryFamilySchema = z.object({
  families: z.array(z.object({
    name: z.string(),
    onboarded: DateStampSchema,
  })),
});

const CompactionPolicySchema = z.object({
  ledger: z.string(),
  yearly_prune_enable: z.boolean(),
  yearly_keep_months: z.int().positive().nullable(),
});

const GardenerSettingsSchema = z.object({
  first_ledger_year: z.union([z.int().positive(), z.string().regex(/^\d{4}$/)]),
});

export type ResolvedStoryBase = {
  revision: string;
  date: string;
  cutoff: string;
  previous: AcceptedStoryClustersObservation | null;
  priorKeys: ReadonlySet<string>;
  maySettle: boolean;
  active: AcceptedActiveSlice;
};

type StoredVerifiedRow<T> = {
  identity: RowIdentity;
  day: string;
  row: T;
};

type Period = CompactIndex["period"];
type CompactEntry = CompactIndex["entries"][number];

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function fail(message: string, cause?: unknown): never {
  throw new ClusterInputError(message, cause === undefined ? undefined : { cause });
}

function parseUtcDayMs(day: string): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day || day.startsWith("0000-")) {
    fail(`Invalid UTC calendar date ${day}`);
  }
  return ms;
}

export function daysAscending(firstDay: string, throughDay: string): string[] {
  const start = parseUtcDayMs(firstDay);
  const end = parseUtcDayMs(throughDay);
  if (start > end) return [];
  const days: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    days.push(new Date(ms).toISOString().slice(0, 10));
  }
  return days;
}

function lastDayOfMonth(monthStem: string): string {
  const [yearText, monthText] = monthStem.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${monthStem}-${String(last).padStart(2, "0")}`;
}

function oldestMonthKept(todayDay: string, months: number): string {
  if (months < 1) fail("keeping fewer than one month would delete the month being written");
  const year = Number(todayDay.slice(0, 4));
  const month = Number(todayDay.slice(5, 7));
  const total = year * 12 + (month - 1) - (months - 1);
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export async function acceptedStoryClusterDays(throughDay: string, configDir: string): Promise<string[]> {
  parseUtcDayMs(throughDay);
  const registry = RegistryFamilySchema.parse(
    JSON.parse(utf8.decode(await readFile(join(configDir, "ledgers.json")))),
  );
  const family = registry.families.find(entry => entry.name === "story-clusters");
  if (!family) fail("story-clusters is missing from config/ledgers.json");
  const policy = CompactionPolicySchema.parse(
    JSON.parse(utf8.decode(await readFile(join(configDir, "gardener", "compact-story-clusters.json")))),
  );
  if (policy.ledger !== "story-clusters" || !policy.yearly_prune_enable || policy.yearly_keep_months === null) {
    fail("story-clusters: accepted evidence requires finite yearly retention");
  }
  const oldestMonth = oldestMonthKept(throughDay, policy.yearly_keep_months + 1);
  const floorYear = Math.max(1, Number(oldestMonth.slice(0, 4)));
  const retentionFloor = `${String(floorYear).padStart(4, "0")}-01-01`;
  const first = family.onboarded > retentionFloor ? family.onboarded : retentionFloor;
  return daysAscending(first, throughDay);
}

function compactStem(stateDir: string, ledger: string, period: Period, covers: string): string {
  if (period === "yearly") return join(stateDir, "compact", ledger, "yearly", covers, covers);
  if (period === "monthly") {
    const [year] = covers.split("-");
    return join(stateDir, "compact", ledger, "monthly", year!, covers);
  }
  const [year, month] = covers.split("-");
  return join(stateDir, "compact", ledger, "daily", year!, month!, covers);
}

async function existingRegularFiles(stem: string): Promise<string[]> {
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

async function decodeLedgerContainer<T>(
  path: string,
  ledger: "story-clusters" | "published",
  expected: { covers: string; period: Period | null; fileId?: string; maxSchemaVersion: string },
  parseRow: (cells: Record<string, unknown>, day: string) => T,
): Promise<{ envelope: FileEnvelope; bytes: number; sha256: string; rows: StoredVerifiedRow<T>[] }> {
  const info = await lstat(path);
  if (!info.isFile()) fail(`${ledger}: ledger container must be a regular file`);
  const bytes = await readFile(path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let envelope: FileEnvelope;
  let records: Record<string, unknown>[];
  try {
    if (bytes[0] === 0x7b) {
      ({ envelope, rows: records } = readVerifiedLedgerJson(bytes));
    } else {
      await initializeParquetWasm();
      envelope = readLedgerParquetEnvelope(bytes, (msg, cause) => new ClusterInputError(msg, { cause }));
      const table = readVerifiedParquetRows(
        bytes,
        envelope.content_sha256,
        (msg, cause) => new ClusterInputError(msg, { cause }),
      );
      checkParquetFields(
        table.fields.filter(field => IDENTITY_NAMES.has(field.name)),
        appendIdentityColumns([], envelope.version),
        (msg, cause) => new ClusterInputError(msg, { cause }),
      );
      records = table.rows;
    }
  } catch (error) {
    if (error instanceof ClusterInputError) throw error;
    fail(`${ledger}: unreadable or corrupt ledger container`, error);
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
  ) {
    fail(`${ledger}: file envelope disagrees with its registered location or writer identity`);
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
    parseUtcDayMs(day);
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
      return { identity, day, row: parseRow(payloadCells, day) };
    } catch (error) {
      if (error instanceof ClusterInputError) throw error;
      fail(`${ledger}: stored row failed contract validation`, error);
    }
  });
  return { envelope, bytes: bytes.byteLength, sha256, rows };
}

async function loadCompactIndexes(stateDir: string, ledger: "story-clusters" | "published"): Promise<{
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
      if (error instanceof ClusterInputError) throw error;
      fail(`${ledger}: compact indexes are incomplete`, error);
    }
  }
  if (presentCount > 0 && presentCount < PERIODS.length) {
    fail(`${ledger}: compact indexes are incomplete`);
  }
  return { yearly: loaded.yearly, monthly: loaded.monthly, daily: loaded.daily };
}

async function readRawDayFiles<T>(
  stateDir: string,
  ledger: "story-clusters" | "published",
  day: string,
  maxSchemaVersion: string,
  parseRow: (cells: Record<string, unknown>, rowDay: string) => T,
): Promise<StoredVerifiedRow<T>[][]> {
  const [year, month, datePart] = day.split("-");
  const folder = join(stateDir, "raw", ledger, year!, month!, datePart!);
  let entries;
  try {
    const info = await lstat(folder);
    if (!info.isDirectory()) fail(`${ledger} ${day}: expected a raw day folder`);
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return [];
    if (error instanceof ClusterInputError) throw error;
    fail(`${ledger} ${day}: cannot read raw day folder`, error);
  }

  const decoded: { envelope: FileEnvelope; rows: StoredVerifiedRow<T>[] }[] = [];
  for (const entry of entries) {
    if (entry.name === "index.json" && ledger === "published") continue;
    if (!entry.isFile() || !FileIdNameSchema.safeParse(entry.name).success) {
      fail(`${ledger} ${day}: raw folder contains an unregistered member ${entry.name}`);
    }
    const fileId = entry.name.slice(0, entry.name.lastIndexOf("."));
    const container = await decodeLedgerContainer(
      join(folder, entry.name),
      ledger,
      { covers: day, period: null, fileId, maxSchemaVersion },
      parseRow,
    );
    decoded.push({ envelope: container.envelope, rows: container.rows });
  }
  decoded.sort((left, right) =>
    left.envelope.written_at_ms - right.envelope.written_at_ms
    || compareIdentities(left.envelope.file_id, right.envelope.file_id));
  return decoded.map(entry => entry.rows);
}

function settleStoryClusterObservations(
  files: readonly (readonly StoredVerifiedRow<AcceptedStoryClustersObservation>[])[],
): AcceptedStoryClustersObservation[] {
  const revisions = new Map<string, string>();
  const newest = new Map<string, { revision: number; row: AcceptedStoryClustersObservation }>();
  for (const rows of files) {
    for (const { row } of rows) {
      const revisionKey = `${row.date}:${row.observation_revision}`;
      const serialized = JSON.stringify(row);
      const incumbent = revisions.get(revisionKey);
      if (incumbent !== undefined && incumbent !== serialized) {
        fail(`story-clusters ${row.date} has conflicting observations at revision ${row.observation_revision}`);
      }
      revisions.set(revisionKey, serialized);
      const latest = newest.get(row.date);
      if (latest === undefined || row.observation_revision > latest.revision) {
        newest.set(row.date, { revision: row.observation_revision, row });
      }
    }
  }
  return [...newest.values()].map(entry => entry.row);
}

export async function readAcceptedStoryClustersRow(
  stateDir: string,
  throughDay: string,
  configDir: string,
): Promise<AcceptedStoryClustersObservation | null> {
  const wanted = await acceptedStoryClusterDays(throughDay, configDir);
  if (wanted.length === 0) return null;
  const { yearly, monthly, daily } = await loadCompactIndexes(stateDir, "story-clusters");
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
        const unindexed = await existingRegularFiles(compactStem(stateDir, "story-clusters", period, covers));
        if (unindexed.length > 0) fail(`story-clusters ${covers}: compact file has no index entry`);
      }
    }
  }

  const parseObservation = (cells: Record<string, unknown>, rowDay: string): AcceptedStoryClustersObservation => {
    const row = AcceptedStoryClustersObservation.parse(cells);
    if (row.date !== rowDay) fail("story-clusters: row date disagrees with covers");
    return row;
  };

  const compactCache = new Map<string, StoredVerifiedRow<AcceptedStoryClustersObservation>[]>();
  async function readAcceptedCompact(period: Period, entry: CompactEntry) {
    const cacheKey = `${period}:${entry.covers}`;
    const existing = compactCache.get(cacheKey);
    if (existing !== undefined) return existing;
    const candidates = await existingRegularFiles(compactStem(stateDir, "story-clusters", period, entry.covers));
    const expectedCount = entry.state === "packed" ? 1 : 0;
    if (candidates.length !== expectedCount) {
      fail(`story-clusters ${entry.covers}: compact files disagree with the index`);
    }
    if (candidates.length === 0) {
      compactCache.set(cacheKey, []);
      return [];
    }
    const container = await decodeLedgerContainer(
      candidates[0]!,
      "story-clusters",
      { covers: entry.covers, period, maxSchemaVersion: STORY_CLUSTERS_ROW_VERSION },
      parseObservation,
    );
    if (
      container.bytes !== entry.bytes
      || (entry.file_sha256 != null && container.sha256 !== entry.file_sha256)
    ) {
      fail(`story-clusters ${entry.covers}: compact bytes disagree with the index`);
    }
    const distinctDays = new Set(container.rows.map(held => held.day));
    if (container.rows.length !== entry.rows || distinctDays.size !== entry.rows) {
      fail(`story-clusters ${entry.covers}: compact rows disagree with the index`);
    }
    compactCache.set(cacheKey, container.rows);
    return container.rows;
  }

  const minFirst = firsts.length > 0 ? [...firsts].sort()[0]! : undefined;
  const maxEdge = edges.length > 0 ? [...edges].sort().at(-1)! : undefined;
  const settled: AcceptedStoryClustersObservation[] = [];

  for (const day of wanted) {
    const rawFiles = await readRawDayFiles(
      stateDir, "story-clusters", day, STORY_CLUSTERS_ROW_VERSION, parseObservation,
    );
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
      settled.push(...settleStoryClusterObservations(rawFiles));
      continue;
    }
    const dayLost = match.entry.state === "lost" || match.entry.lost_days.includes(day);
    if (dayLost || match.entry.set_aside > 0) {
      fail(`story-clusters ${day}: compact evidence was lost or set aside`);
    }
    const packedRows = (await readAcceptedCompact(match.period, match.entry)).filter(held => held.day === day);
    settled.push(...settleStoryClusterObservations([packedRows, ...rawFiles]));
  }
  return settled.at(-1) ?? null;
}

function settlePublishedDayRows(
  files: readonly (readonly StoredVerifiedRow<PublishedLedgerRow>[])[],
): PublishedLedgerRow[] {
  const bestRank = new Map<string, [number, number]>();
  for (const [position, rows] of files.entries()) {
    for (const held of rows) {
      const prev = bestRank.get(held.identity.unit_id);
      if (
        prev === undefined
        || held.identity.attempt > prev[0]
        || (held.identity.attempt === prev[0] && position > prev[1])
      ) {
        bestRank.set(held.identity.unit_id, [held.identity.attempt, position]);
      }
    }
  }
  const kept = new Map<string, PublishedLedgerRow>();
  for (const [position, rows] of files.entries()) {
    for (const held of rows) {
      const rank = bestRank.get(held.identity.unit_id)!;
      if (rank[0] !== held.identity.attempt || rank[1] !== position) continue;
      const key = `${held.row.url_key}\0${held.row.published_on}\0${held.row.item_id}`;
      if (!kept.has(key)) kept.set(key, held.row);
    }
  }
  return [...kept.values()];
}

export async function readPublishedUrlKeys(
  stateDir: string,
  throughDay: string,
  publishedWindowDays: number,
  configDir: string,
): Promise<Set<string>> {
  const endMs = parseUtcDayMs(throughDay);
  let firstDay: string;
  if (publishedWindowDays === -1) {
    const gardener = GardenerSettingsSchema.parse(
      JSON.parse(utf8.decode(await readFile(join(configDir, "gardener", "config", "idhazh_gardener.json")))),
    );
    firstDay = `${String(gardener.first_ledger_year).padStart(4, "0")}-01-01`;
    if (firstDay > throughDay) fail("configured first ledger year is after the input day");
  } else if (publishedWindowDays >= 1) {
    firstDay = new Date(endMs - publishedWindowDays * DAY_MS).toISOString().slice(0, 10);
  } else {
    fail("Story admissions require a finite published-ledger window");
  }
  const wanted = daysAscending(firstDay, throughDay);
  const { yearly, monthly, daily } = await loadCompactIndexes(stateDir, "published");
  const years = new Map((yearly ? compactPeriods(yearly) : []).map(entry => [entry.covers, entry]));
  const months = new Map((monthly ? compactPeriods(monthly) : []).map(entry => [entry.covers, entry]));
  const compactDays = new Map((daily ? compactPeriods(daily) : []).map(entry => [entry.covers, entry]));

  const parsePublished = (cells: Record<string, unknown>, rowDay: string): PublishedLedgerRow => {
    const row = PublishedLedgerRowSchema.parse(cells);
    if (row.published_on !== rowDay) fail("published: row published_on disagrees with covers");
    return row;
  };

  const compactCache = new Map<string, StoredVerifiedRow<PublishedLedgerRow>[]>();
  async function readPublishedCompact(period: Period, entry: CompactEntry) {
    const cacheKey = `${period}:${entry.covers}`;
    const existing = compactCache.get(cacheKey);
    if (existing !== undefined) return existing;
    if (entry.state !== "packed") {
      compactCache.set(cacheKey, []);
      return [];
    }
    const candidates = await existingRegularFiles(compactStem(stateDir, "published", period, entry.covers));
    if (candidates.length === 0) {
      fail("Story admissions require complete compact published evidence");
    }
    const container = await decodeLedgerContainer(
      candidates[0]!,
      "published",
      { covers: entry.covers, period, maxSchemaVersion: PUBLISHED_MAX_VERSION },
      parsePublished,
    );
    if (
      container.bytes !== entry.bytes
      || container.rows.length !== entry.rows
      || (entry.file_sha256 != null && container.sha256 !== entry.file_sha256)
    ) {
      fail("Story admissions require complete compact published evidence");
    }
    compactCache.set(cacheKey, container.rows);
    return container.rows;
  }

  const keys = new Set<string>();
  for (const day of wanted) {
    const yearEntry = years.get(day.slice(0, 4));
    const monthEntry = months.get(day.slice(0, 7));
    const dayEntry = compactDays.get(day);
    const match = yearEntry !== undefined ? { period: "yearly" as const, entry: yearEntry }
      : monthEntry !== undefined ? { period: "monthly" as const, entry: monthEntry }
      : dayEntry !== undefined ? { period: "daily" as const, entry: dayEntry }
      : undefined;
    if (match !== undefined) {
      if (match.entry.state === "lost" || match.entry.lost_days.includes(day)) {
        fail("Story admissions require complete compact published evidence");
      }
      const packed = (await readPublishedCompact(match.period, match.entry)).filter(held => held.day === day);
      for (const row of settlePublishedDayRows([packed])) keys.add(row.url_key);
    }
    const rawFiles = await readRawDayFiles(stateDir, "published", day, PUBLISHED_MAX_VERSION, parsePublished);
    for (const row of settlePublishedDayRows(rawFiles)) keys.add(row.url_key);
  }
  return keys;
}

export async function resolveStoryBase(input: {
  stateDir: string;
  configDir: string;
  revision: string;
  day: string;
  publishedWindowDays: number;
  now: string;
  preparedCutoff: string | null;
  publish: boolean;
}): Promise<ResolvedStoryBase> {
  parseUtcDayMs(input.day);
  const nowMicros = instantMicros(input.now);
  const nowDay = formatInstantMicros(nowMicros).slice(0, 10);
  if (input.day > nowDay) {
    fail("Assembly requires a trusted UTC clock at or after its edition date");
  }
  if (input.preparedCutoff !== null) {
    const preparedMicros = instantMicros(input.preparedCutoff);
    const preparedDay = formatInstantMicros(preparedMicros).slice(0, 10);
    if (preparedDay !== input.day || preparedMicros > nowMicros) {
      fail("Prepared story cutoff is outside its trusted edition");
    }
  }
  const requested = input.preparedCutoff !== null
    ? formatInstantMicros(instantMicros(input.preparedCutoff))
    : formatInstantMicros(nowMicros);

  if (input.publish && requested.slice(0, 10) === input.day) {
    const latest = await readAcceptedStoryClustersRow(input.stateDir, nowDay, input.configDir);
    if (latest === null || latest.active.cutoff.slice(0, 10) <= input.day) {
      const cutoff = latest !== null && instantMicros(latest.active.cutoff) > instantMicros(requested)
        ? latest.active.cutoff
        : requested;
      const priorKeys = await readPublishedUrlKeys(
        input.stateDir, input.day, input.publishedWindowDays, input.configDir,
      );
      const active = latest !== null
        ? latest.active
        : AcceptedActiveSlice.parse({ cutoff, clusters: [] });
      return {
        revision: input.revision,
        date: input.day,
        cutoff,
        previous: latest,
        priorKeys,
        maySettle: true,
        active,
      };
    }
  }

  const endOfDay = `${input.day}T23:59:59.999999Z`;
  const cutoff = instantMicros(requested) <= instantMicros(endOfDay) ? requested : endOfDay;
  return {
    revision: input.revision,
    date: input.day,
    cutoff,
    previous: null,
    priorKeys: new Set(),
    maySettle: false,
    active: AcceptedActiveSlice.parse({ cutoff, clusters: [] }),
  };
}

export function settleLifecycleChanges(
  candidate: CandidateClusterIds,
  previous: AcceptedStoryClustersObservation | null,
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
  return [...history.keys()].sort(compareIdentities).map(clusterId => history.get(clusterId)!);
}

export function settleStoryClustersCandidate(input: {
  base: ResolvedStoryBase;
  candidate: CandidateClusterIds;
  recipeSha256: string;
  maxLifecycleEntries: number;
  groupingEligibleItemIds: readonly string[];
  projectedItems: readonly ProjectedStoryItem[];
}): SettledStoryClusterState | null {
  if (!input.base.maySettle) return null;
  const candidate = CandidateClusterIds.parse(input.candidate);
  if (candidate.cutoff.slice(0, 10) !== input.base.date) {
    fail("cluster candidate cutoff does not fall on the edition's UTC date");
  }
  const previous = input.base.previous;
  if (
    previous !== null
    && (previous.date > input.base.date || instantMicros(candidate.cutoff) < instantMicros(previous.active.cutoff))
  ) {
    fail("cluster candidate cannot precede its accepted base");
  }
  const eligible = new Set(input.groupingEligibleItemIds);
  for (const item of input.projectedItems) {
    if (
      item.same_story_as !== null
      && (!eligible.has(item.item_id) || !eligible.has(item.same_story_as))
    ) {
      fail("folds must only link articles whose full representation completed");
    }
  }
  const sameDay = previous !== null && previous.date === input.base.date ? previous : null;
  const settledLifecycle = settleLifecycleChanges(
    candidate, previous, input.base.date, input.maxLifecycleEntries,
  );
  return SettledStoryClusterState.parse({
    accepted_base: candidate.accepted_base,
    source_delivery: candidate.source_delivery,
    recipe_sha256: input.recipeSha256,
    max_lifecycle_entries: input.maxLifecycleEntries,
    observation_revision: sameDay === null ? 1 : sameDay.observation_revision + 1,
    previous,
    candidate,
    grouping_eligible_item_ids: [...eligible].sort(compareIdentities),
    settled_lifecycle: settledLifecycle,
  });
}

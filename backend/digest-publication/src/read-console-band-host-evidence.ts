/** Which named-day host and packed serving rows can supply machine readings? */
import { readFile, readdir } from "node:fs/promises";
import {
  CompactIndexSchema, DateStampSchema, FileEnvelopeSchema, HOST_HARDWARE_VERSION,
  HostFingerprintRowSchema, HostHardwareRowSchema, LegacyHostFingerprintRowSchema,
  LEGACY_HOST_FINGERPRINT_VERSIONS, normalizeLegacyHostFingerprintRow,
  projectRetainedHostClockCell, ReadTaskPerformanceRowSchema, RowIdentitySchema,
  SERVING_SERIES, TaskPerformanceRowSchema, compactPeriods,
} from "@idhazh/common-contracts";
import type {
  FileEnvelope, HostFingerprintRow, HostHardwareRow, RowIdentity, TaskPerformanceRow,
} from "@idhazh/common-contracts";
import {
  initializeParquetWasm, readLedgerParquetEnvelope, readVerifiedLedgerJson,
  readVerifiedParquetRows, regularLedgerPath,
} from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { z } from "zod";
import type { ConsoleBandHostReading } from "./console-band-machine";
import type { ConsoleBandHostWarningSchema } from "./declare-publication-warnings";

type EvidenceLedger = "host-fingerprint" | "task-performance";
type CompactPeriod = "yearly" | "monthly" | "daily";
type EvidenceFile = { envelope: FileEnvelope; rows: { identity: RowIdentity; row: Record<string, unknown> }[] };

export type ConsoleBandHostEvidenceWarning = Readonly<Omit<z.infer<typeof ConsoleBandHostWarningSchema>, "event">>;

export type ConsoleBandHostEvidence = Readonly<{
  hostReadings: ConsoleBandHostReading[];
  warnings: ConsoleBandHostEvidenceWarning[];
}>;

const periods: readonly CompactPeriod[] = ["yearly", "monthly", "daily"];
const identityNames = Object.keys(RowIdentitySchema.shape);
const legacyHostVersions = new Set<string>(LEGACY_HOST_FINGERPRINT_VERSIONS);
const hostKnownCells = new Set([
  ...Object.keys(HostFingerprintRowSchema.shape),
  ...Object.keys(HostHardwareRowSchema.shape),
  ...Object.keys(LegacyHostFingerprintRowSchema.shape),
  ...identityNames,
  "job_seconds",
]);
const hostHistoricalCells = new Set([
  "model_load_ms", "server_prompt_tokens", "server_prompt_seconds",
  "cores", "threads", "mhz_max", "mhz_at_probe",
]);
const legacyIdentityCells = ["pipeline_name", "task_name"] as const;
const digestPipeline = "digest";
const workTask = "work";
const servingTask = "serve-summarizer";
const parquetMagic = [0x50, 0x41, 0x52, 0x31] as const;

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function dayStamp(day: string): string {
  const parsed = DateStampSchema.parse(day);
  if (new Date(`${parsed}T00:00:00Z`).toISOString().slice(0, 10) !== parsed) {
    throw new Error("Console host evidence requires real UTC days");
  }
  return parsed;
}

function coversFor(day: string, period: CompactPeriod): string {
  return period === "yearly" ? day.slice(0, 4)
    : period === "monthly" ? day.slice(0, 7) : day;
}

function inside(day: string, covers: string, period: CompactPeriod): boolean {
  return period === "daily" ? day === covers : day.startsWith(`${covers}-`);
}

function compactPath(prefix: string, period: CompactPeriod, covers: string): string {
  const pieces = period === "yearly" ? [covers, `${covers}.parquet`]
    : period === "monthly" ? [covers.slice(0, 4), `${covers.slice(5, 7)}.parquet`]
      : [covers.slice(0, 4), covers.slice(5, 7), `${covers.slice(8, 10)}.parquet`];
  return ["compact", prefix, period, ...pieces].join("/");
}

function rawDayPath(prefix: string, day: string): string {
  return ["raw", prefix, day.slice(0, 4), day.slice(5, 7), day.slice(8, 10)].join("/");
}

function indexPath(prefix: string, period: CompactPeriod): string {
  return ["compact", prefix, "index", `${period}.json`].join("/");
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(message: string, cause?: unknown): Error {
  return new Error(`Console host evidence ${message}`, { cause });
}

function readHostJsonRows(bytes: Uint8Array): Record<string, unknown>[] {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  lines.shift();
  return lines.map(line => JSON.parse(line, (key, value, context?: { source?: string }) => {
    if (key !== "job_seconds" || value === null) return value;
    const source = context?.source;
    return source !== undefined && /^-?(?:0|[1-9]\d*)$/.test(source)
      ? BigInt(source)
      : { invalidRetiredHostClock: true };
  }) as Record<string, unknown>);
}

function rowCells(row: Record<string, unknown>, schema: { shape: Record<string, unknown> }): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([name]) =>
    !identityNames.includes(name) || Object.hasOwn(schema.shape, name),
  ));
}

function storedIdentity(row: Record<string, unknown>, envelope: FileEnvelope): RowIdentity {
  const identity = RowIdentitySchema.parse(Object.fromEntries(
    identityNames.map(name => [name, row[name]]),
  ));
  if (identity.ledger !== envelope.ledger || !inside(identity.covers, envelope.covers, envelope.period ?? "daily")) {
    throw failure("row identity is outside its registered file");
  }
  return identity;
}

function validateEnvelope(envelope: FileEnvelope, ledger: EvidenceLedger, tier: "raw" | "compact", covers: string, period: CompactPeriod | null): void {
  if (envelope.ledger !== ledger || envelope.tier !== tier || envelope.covers !== covers || envelope.period !== period) {
    throw failure("file differs from its registered ledger location");
  }
}

function prepareHostRowCells(
  cells: Record<string, unknown>,
  envelope: FileEnvelope,
  schema: { shape: Record<string, unknown> },
  historicalLayout: boolean,
  legacy: boolean,
): Record<string, unknown> {
  const payload = projectRetainedHostClockCell({ ...cells }, {
    rowSchemaVersion: envelope.row_schema_version,
    tier: envelope.tier,
  });
  for (const [name, value] of Object.entries(payload)) {
    if (Object.hasOwn(schema.shape, name)) continue;
    if (identityNames.includes(name)) {
      if (legacy && (legacyIdentityCells as readonly string[]).includes(name) && value !== null) {
        throw failure("legacy host row carries non-null pipeline or task identity padding");
      }
      delete payload[name];
      continue;
    }
    if (hostKnownCells.has(name) && envelope.tier === "compact" && historicalLayout && value === null) {
      delete payload[name];
    }
  }
  return payload;
}

function validateHostRow(
  cells: Record<string, unknown>,
  envelope: FileEnvelope,
  historicalLayout: boolean,
): HostFingerprintRow | HostHardwareRow {
  const stamp = cells.version;
  if (typeof stamp !== "string" || stamp > envelope.row_schema_version
    || (envelope.tier === "raw" && (stamp === HOST_HARDWARE_VERSION)
      !== (envelope.row_schema_version === HOST_HARDWARE_VERSION))) {
    throw failure("host row stamp differs from its file");
  }
  const isHardware = stamp === HOST_HARDWARE_VERSION;
  if (legacyHostVersions.has(stamp)) {
    const payload = prepareHostRowCells(
      cells, envelope, LegacyHostFingerprintRowSchema, historicalLayout, true,
    );
    return normalizeLegacyHostFingerprintRow(payload);
  }
  const schema = isHardware ? HostHardwareRowSchema : HostFingerprintRowSchema;
  return schema.parse(prepareHostRowCells(
    cells, envelope, schema, historicalLayout, false,
  )) as HostFingerprintRow | HostHardwareRow;
}

function compactHostLayoutIsHistorical(rows: readonly Record<string, unknown>[]): boolean {
  return rows.some(row => Object.keys(row).some(name => hostHistoricalCells.has(name)));
}

function validateTaskRow(cells: Record<string, unknown>, envelope: FileEnvelope): TaskPerformanceRow {
  if (envelope.row_schema_version > "2026-12-11") throw failure("task row schema is newer than this reader");
  return ReadTaskPerformanceRowSchema.parse(rowCells(cells, TaskPerformanceRowSchema)) as TaskPerformanceRow;
}

async function decodeFile(bytes: Uint8Array, ledger: EvidenceLedger): Promise<{ envelope: FileEnvelope; rows: Record<string, unknown>[] }> {
  let envelope: FileEnvelope;
  let rows: Record<string, unknown>[];
  if (bytes.length >= 4 && parquetMagic.every((value, index) => bytes[index] === value)) {
    await initializeParquetWasm();
    envelope = readLedgerParquetEnvelope(bytes, failure);
    rows = readVerifiedParquetRows(bytes, envelope.content_sha256, failure).rows;
  } else {
    const decoded = readVerifiedLedgerJson(bytes);
    envelope = decoded.envelope;
    rows = ledger === "host-fingerprint" ? readHostJsonRows(bytes) : decoded.rows;
  }
  if (envelope.ledger !== ledger) throw failure("file names another ledger");
  return { envelope: FileEnvelopeSchema.parse(envelope), rows };
}

async function optionalFile(root: string, path: string): Promise<string | undefined> {
  try {
    return await regularLedgerPath(root, path, "file", () => failure("path is not a regular file"));
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

async function compactIndexes(
  root: string, prefix: string, ledger: EvidenceLedger, day: string,
  warn: (warning: ConsoleBandHostEvidenceWarning) => void,
) {
  const indexes = new Map<CompactPeriod, ReturnType<typeof CompactIndexSchema.parse>>();
  for (const period of periods) {
    const path = indexPath(prefix, period);
    try {
      const file = await optionalFile(root, path);
      if (file === undefined) continue;
      const index = CompactIndexSchema.parse(JSON.parse(await readFile(file, "utf8")));
      if (index.ledger !== ledger || index.period !== period) throw failure("index names a different ledger or period");
      indexes.set(period, index);
    } catch (error) {
      if (!missing(error)) warn({ ledger, day, path, kind: "index" });
    }
  }
  if (indexes.has("daily")) for (const period of ["yearly", "monthly"] as const) {
    if (!indexes.has(period)) warn({ ledger, day, path: indexPath(prefix, period), kind: "index-missing" });
  }
  return indexes;
}

function indexedSource(
  day: string, indexes: Awaited<ReturnType<typeof compactIndexes>>,
): { period: CompactPeriod; covers: string; state: string; lostDays: readonly string[] } | undefined {
  for (const period of periods) {
    const covers = coversFor(day, period);
    const index = indexes.get(period);
    const entry = index === undefined ? undefined : compactPeriods(index).find(candidate => candidate.covers === covers);
    if (entry !== undefined) return { period, covers, state: entry.state, lostDays: entry.lost_days };
  }
  return undefined;
}

async function readFileRows(
  root: string, ledger: EvidenceLedger, path: string, expected: {
    tier: "raw" | "compact"; covers: string; period: CompactPeriod | null;
  },
): Promise<EvidenceFile> {
  const file = await optionalFile(root, path);
  if (file === undefined) throw failure("file named by its index is missing");
  const decoded = await decodeFile(await readFile(file), ledger);
  validateEnvelope(decoded.envelope, ledger, expected.tier, expected.covers, expected.period);
  const historicalLayout = ledger === "host-fingerprint"
    && decoded.envelope.tier === "compact"
    && compactHostLayoutIsHistorical(decoded.rows);
  const rows = decoded.rows.map(cells => {
    if (!object(cells)) throw failure("row is not an object");
    const identity = storedIdentity(cells, decoded.envelope);
    const row = ledger === "host-fingerprint"
      ? validateHostRow(cells, decoded.envelope, historicalLayout)
      : validateTaskRow(cells, decoded.envelope);
    return { identity, row: row as unknown as Record<string, unknown> };
  });
  return { envelope: decoded.envelope, rows };
}

async function readRawDay(
  root: string, prefix: string, day: string,
  warn: (warning: ConsoleBandHostEvidenceWarning) => void,
): Promise<EvidenceFile[]> {
  const ledger: EvidenceLedger = "host-fingerprint";
  const directory = rawDayPath(prefix, day);
  let local: string | undefined;
  try { local = await regularLedgerPath(root, directory, "directory", () => failure("raw day is not a regular directory")); }
  catch (error) {
    if (!missing(error)) warn({ ledger, day, path: directory, kind: "raw" });
    return [];
  }
  const files: EvidenceFile[] = [];
  for (const name of (await readdir(local)).sort()) {
    const path = `${directory}/${name}`;
    try {
      const file = await optionalFile(root, path);
      if (file === undefined) throw failure("raw member is not a regular file");
      const decoded = await decodeFile(await readFile(file), ledger);
      validateEnvelope(decoded.envelope, ledger, "raw", day, null);
      const rows = decoded.rows.map(cells => {
        if (!object(cells)) throw failure("row is not an object");
        const identity = storedIdentity(cells, decoded.envelope);
        const row = validateHostRow(cells, decoded.envelope, false);
        return { identity, row: row as unknown as Record<string, unknown> };
      });
      files.push({ envelope: decoded.envelope, rows });
    } catch {
      warn({ ledger, day, path: directory, kind: "raw" });
    }
  }
  return files.sort((left, right) =>
    left.envelope.written_at_ms - right.envelope.written_at_ms
      || left.envelope.file_id.localeCompare(right.envelope.file_id),
  );
}

async function compactRowsForDay(
  root: string, prefix: string, ledger: EvidenceLedger, day: string,
  indexes: Awaited<ReturnType<typeof compactIndexes>>,
  warn: (warning: ConsoleBandHostEvidenceWarning) => void,
): Promise<EvidenceFile[]> {
  const source = indexedSource(day, indexes);
  if (source === undefined) return [];
  if (source.state === "lost" || source.lostDays.includes(day)) {
    warn({ ledger, day, path: indexPath(prefix, source.period), kind: "lost" });
  }
  if (source.state !== "packed") return [];
  const stem = compactPath(prefix, source.period, source.covers);
  const jsonPath = stem.slice(0, -".parquet".length) + ".json";
  try {
    const parquet = await optionalFile(root, stem);
    const path = parquet === undefined ? jsonPath : stem;
    if (parquet === undefined && await optionalFile(root, jsonPath) === undefined) {
      throw failure("compact file named by its index is missing");
    }
    return [await readFileRows(root, ledger, path, {
      tier: "compact", covers: source.covers, period: source.period,
    })];
  } catch {
    warn({ ledger, day, path: stem, kind: "compact" });
    return [];
  }
}

function settledRows(files: readonly EvidenceFile[], ledger: EvidenceLedger, day: string) {
  type Stored = { identity: RowIdentity; row: Record<string, unknown>; file: number };
  const all: Stored[] = [];
  files.forEach((file, fileIndex) => file.rows.forEach(held => {
    if (held.identity.covers === day) all.push({ ...held, file: fileIndex });
  }));
  const current = new Map<string, { attempt: number; file: number }>();
  const recordKeys = new Map<Stored, string>();
  for (const held of all) {
    const row = held.row;
    const key = ledger === "host-fingerprint"
      ? JSON.stringify([
        row.date, row.run_id,
        row.pipeline_name !== null && row.pipeline_name !== undefined
          ? row.pipeline_name : row.job,
        row.task_name !== null && row.task_name !== undefined ? row.task_name : "",
        row.shard,
      ])
      : JSON.stringify([row.date, row.run_id, row.pipeline_name, row.task_name, row.shard]);
    recordKeys.set(held, key);
    const rank = { attempt: held.identity.attempt, file: held.file };
    const previous = current.get(`${key}\0${held.identity.unit_id}`);
    if (previous === undefined || rank.attempt > previous.attempt
      || rank.attempt === previous.attempt && rank.file > previous.file) {
      current.set(`${key}\0${held.identity.unit_id}`, rank);
    }
  }
  const output = new Map<string, Stored>();
  for (const held of all) {
    const key = recordKeys.get(held)!;
    const rank = current.get(`${key}\0${held.identity.unit_id}`)!;
    if (rank.attempt !== held.identity.attempt || rank.file !== held.file) continue;
    if (!output.has(key)) output.set(key, held);
  }
  return [...output.values()];
}

function promptPair(tokens: unknown, seconds: unknown): { tokens: number; seconds: number } | null {
  if (typeof tokens !== "number" || !Number.isSafeInteger(tokens) || tokens < 0
    || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  return { tokens, seconds };
}

/** Reads only the supplied days, using host raw fallback and packed serving evidence. */
export async function readConsoleBandHostEvidence(input: {
  stateRoot: string;
  configRoot: string;
  days: readonly string[];
  runId?: string;
}): Promise<ConsoleBandHostEvidence> {
  const days = [...new Set(input.days.map(dayStamp))].sort();
  const warnings: ConsoleBandHostEvidenceWarning[] = [];
  const warn = (warning: ConsoleBandHostEvidenceWarning) => {
    warnings.push(warning);
    writeEventLine({ event: "console-band-host-evidence", ...warning });
  };
  if (days.length === 0) return { hostReadings: [], warnings };

  const registryPath = await regularLedgerPath(
    input.configRoot, "ledgers.json", "file", () => failure("ledger registry is not a regular file"),
  );
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(registryPath, "utf8")));
  const hostPrefix = catalog.require("host-fingerprint").prefix;
  const taskPrefix = catalog.require("task-performance").prefix;
  const servingRows: { row: TaskPerformanceRow; identity: RowIdentity }[] = [];
  const hostRowsByDay = new Map<string, { identity: RowIdentity; row: HostFingerprintRow | HostHardwareRow }[]>();

  for (const ledger of ["host-fingerprint", "task-performance"] as const) {
    const prefix = ledger === "host-fingerprint" ? hostPrefix : taskPrefix;
    const indexes = await compactIndexes(input.stateRoot, prefix, ledger, days[0]!, warn);
    const compactCache = new Map<string, Promise<EvidenceFile[]>>();
    for (const day of days) {
      const source = indexedSource(day, indexes);
      let packed: EvidenceFile[] = [];
      if (source !== undefined) {
        const cacheKey = `${source.period}/${source.covers}`;
        let cached = compactCache.get(cacheKey);
        if (cached === undefined) {
          cached = compactRowsForDay(input.stateRoot, prefix, ledger, day, indexes, warn);
          compactCache.set(cacheKey, cached);
        }
        packed = await cached;
      }
      const files = ledger === "host-fingerprint"
        ? source === undefined ? await readRawDay(input.stateRoot, prefix, day, warn) : packed
        : packed;
      const settled = settledRows(files, ledger, day);
      if (ledger === "host-fingerprint") {
        const hosts = settled.filter(held => {
          const row = held.row;
          const digestWork = row.pipeline_name == null
            ? row.job === workTask
            : row.pipeline_name === digestPipeline && row.task_name === workTask;
          return digestWork && (input.runId === undefined || held.identity.run_id === input.runId);
        });
        hostRowsByDay.set(day, hosts as unknown as { identity: RowIdentity; row: HostFingerprintRow | HostHardwareRow }[]);
      } else {
        for (const held of settled) {
          const row = held.row;
          if (row.pipeline_name !== digestPipeline || row.task_name !== servingTask
            || row.task_kind !== "model-serving" || row.host_unit_id == null
            || (input.runId !== undefined && held.identity.run_id !== input.runId)) continue;
          servingRows.push({ row: row as unknown as TaskPerformanceRow, identity: held.identity });
        }
      }
    }
  }

  const totalsByHost = new Map<string, { totals: { tokens: number; seconds: number } | null }>();
  for (const { row, identity } of servingRows) {
    const key = JSON.stringify([row.host_unit_id, identity.run_id, identity.attempt]);
    if (totalsByHost.has(key)) {
      warn({ ledger: "task-performance", day: row.date, path: `compact/${taskPrefix}`, kind: "duplicate-serving" });
      totalsByHost.set(key, { totals: null });
      continue;
    }
    totalsByHost.set(key, {
      totals: promptPair(row[SERVING_SERIES.promptTokens], row[SERVING_SERIES.promptSeconds]),
    });
  }

  const hostReadings: ConsoleBandHostReading[] = [];
  for (const day of days) {
    for (const held of hostRowsByDay.get(day) ?? []) {
      const host = held.row;
      const key = JSON.stringify([held.identity.unit_id, held.identity.run_id, held.identity.attempt]);
      const recorded = totalsByHost.get(key);
      const totals = recorded !== undefined ? recorded.totals
        : host.version === HOST_HARDWARE_VERSION ? null
          : promptPair(host.server_prompt_tokens, host.server_prompt_seconds);
      hostReadings.push({ host, totals });
    }
  }
  return { hostReadings, warnings };
}

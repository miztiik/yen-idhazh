import {
  lstatSync, readFileSync, readdirSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION,
  HostFingerprintRowSchema, HostHardwareRowSchema,
  PLANNER_ROW_SCHEMA_VERSIONS, ServerJobSchema,
  RowIdentitySchema,
} from "@idhazh/common-contracts";
import {
  PLANNER_FILE_VALIDATION_VERSION,
  type PlannerFileValidationRequest,
} from "@idhazh/common-contracts/schemas/planner-file-validation";
import {
  PublicationInventoryDefaults, PublicationInventorySchema,
} from "@idhazh/common-contracts/schemas/publication-inventory";
import {
  createFileId, createUnitId, decodeParquetTable, initializeParquetWasm, parquetFieldMismatch, parquetHistoricalFieldMismatch,
  readLedgerParquetEnvelope, readVerifiedParquetRows, validatePlannerFiles, writeAtomically,
  type LogicalField,
} from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  fieldsForEnvelope, fieldsFromSchema, fieldsToLogical, publishedContractForLedger,
  taskPerformanceLayout, typeToLogical,
} from "./published-ledger-contracts";
import type { PublishedField } from "./python-owned-ledger-projections";
import { z } from "zod";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/** Same-day builds share a stamp; older threshold files can still carry these cells. */
const RETIRED_THRESHOLD_COLUMNS = new Set([
  "above_upper_pairs_available", "above_upper_pairs_usable", "above_upper_same_story_estimated",
  "below_lower_pairs_available", "below_lower_pairs_usable", "below_lower_different_story_estimated",
  "lower_move", "upper_move", "lower_pull_spread", "upper_pull_spread",
  "pairs_timed_out", "decode_seconds_total", "decode_seconds_slowest_runner", "merge_floor_support",
]);
const BYTES_PER_MEGABYTE = 1024 * 1024;
const DEFAULT_SITE_BUDGET_MB = 800;
const PAGES_HARD_CAP_MB = 1024;
const DEFAULT_SITE_LIMITS = {
  site_budget_mb: DEFAULT_SITE_BUDGET_MB,
  pages_hard_cap_mb: PAGES_HARD_CAP_MB,
};
export const SiteLimitsSchema = z.object({
  site_budget_mb: z.int().min(1).default(DEFAULT_SITE_BUDGET_MB),
  pages_hard_cap_mb: z.int().min(1).max(PAGES_HARD_CAP_MB).default(PAGES_HARD_CAP_MB),
});
const SiteConfigSchema = z.object({
  retention: SiteLimitsSchema.default(DEFAULT_SITE_LIMITS),
});
type SiteLimits = z.infer<typeof SiteLimitsSchema>;
type JsonRecord = Record<string, unknown>;
type InventoryEntry = {
  root: "public";
  path: string;
  bytes: number;
  items: number;
};
type Inventory = {
  version: string;
  changelog: readonly { version: string; change: string; why: string }[];
  dates: string[];
  entries: InventoryEntry[];
  total_bytes: number;
  total_items: number;
};
type HostLayout = { historical: boolean; legacyCpu: boolean; retiredClock: boolean };
type FileInfo = { absolutePath: string; relativePath: string; bytes: number };
type LedgerCatalogEntry = ReturnType<typeof parseLedgerCatalog>["entries"][number];

const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

export const LEGACY_HOST_VERSIONS = [
  "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20",
] as const;
export const HOST_READ_VERSIONS = [
  "2026-10-10", "2026-10-12", "2026-10-14", "2026-10-26", HOST_FINGERPRINT_VERSION,
] as const;
export const LEGACY_CPU_FIELDS = ["cores", "threads", "mhz_max", "mhz_at_probe"] as const;
export const HOST_MODEL_FIELDS = ["model_load_ms", "server_prompt_tokens", "server_prompt_seconds"] as const;
export const RETIRED_HOST_CLOCK = "job_seconds";
const WORK_JOB = ServerJobSchema.enum.work;
const HOST_STAMPS = new Set<string>([
  ...LEGACY_HOST_VERSIONS, ...HOST_READ_VERSIONS, HOST_HARDWARE_VERSION,
]);
export const hostCompatibilityBindings = {
  fingerprintVersion: HOST_FINGERPRINT_VERSION,
  hardwareVersion: HOST_HARDWARE_VERSION,
  legacyVersions: LEGACY_HOST_VERSIONS,
  fingerprintReadVersions: HOST_READ_VERSIONS,
  legacyCpuFields: [...LEGACY_CPU_FIELDS].sort(),
  modelFields: [...HOST_MODEL_FIELDS].sort(),
  retiredClock: RETIRED_HOST_CLOCK,
} as const;
const HOST_KNOWN_CELLS = new Set<string>([
  ...Object.keys(RowIdentitySchema.shape),
  ...Object.keys(HostFingerprintRowSchema.shape),
  ...Object.keys(HostHardwareRowSchema.shape),
  ...LEGACY_CPU_FIELDS, RETIRED_HOST_CLOCK,
]);
const LEGACY_HOST_ROW_SCHEMA = z.strictObject({
  version: z.enum(LEGACY_HOST_VERSIONS),
  date: HostFingerprintRowSchema.shape.date,
  run_id: HostFingerprintRowSchema.shape.run_id,
  job: ServerJobSchema.default(WORK_JOB),
  shard: HostFingerprintRowSchema.shape.shard,
  fingerprint: HostFingerprintRowSchema.shape.fingerprint,
  cpu_model: HostFingerprintRowSchema.shape.cpu_model,
  cpu_vendor: HostFingerprintRowSchema.shape.cpu_vendor,
  cpu_family: HostFingerprintRowSchema.shape.cpu_family,
  cpu_model_number: HostFingerprintRowSchema.shape.cpu_model_number,
  cpu_stepping: HostFingerprintRowSchema.shape.cpu_stepping,
  microcode: HostFingerprintRowSchema.shape.microcode,
  cores: z.int().positive().nullable().default(null),
  threads: z.int().positive().nullable().default(null),
  l3_cache_bytes: HostFingerprintRowSchema.shape.l3_cache_bytes,
  mhz_max: z.number().finite().positive().nullable().default(null),
  mhz_at_probe: z.number().finite().positive().nullable().default(null),
  flags: HostFingerprintRowSchema.shape.flags,
  boot_seconds: HostFingerprintRowSchema.shape.boot_seconds,
  memcpy_gib_s: HostFingerprintRowSchema.shape.memcpy_gib_s,
  memcpy_probe_mib: HostFingerprintRowSchema.shape.memcpy_probe_mib,
  vm_size: HostFingerprintRowSchema.shape.vm_size,
  vm_location: HostFingerprintRowSchema.shape.vm_location,
  vm_zone: HostFingerprintRowSchema.shape.vm_zone,
  vm_fault_domain: HostFingerprintRowSchema.shape.vm_fault_domain,
  runner_name: HostFingerprintRowSchema.shape.runner_name,
  measured_at: HostFingerprintRowSchema.shape.measured_at,
  model_load_ms: HostFingerprintRowSchema.shape.model_load_ms,
  server_prompt_tokens: HostFingerprintRowSchema.shape.server_prompt_tokens,
  server_prompt_seconds: HostFingerprintRowSchema.shape.server_prompt_seconds,
});

function fail(message: string, cause?: unknown): Error {
  return new Error(message, cause === undefined ? undefined : { cause });
}

export function isSupportedHostStamp(stamp: string): boolean {
  return HOST_STAMPS.has(stamp);
}

function parseJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw fail(`Unable to read JSON file ${path}`, error);
  }
}

function parseObject(value: unknown, label: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail(`${label} must be a JSON object`);
  }
  return value as JsonRecord;
}

function walkBuiltSite(directory: string, root: string, output: FileInfo[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink()) throw fail(`Published site contains a symbolic link: ${absolutePath}`);
    if (stat.isDirectory()) {
      walkBuiltSite(absolutePath, root, output);
      continue;
    }
    if (!stat.isFile()) throw fail(`Published site contains an unsupported filesystem entry: ${absolutePath}`);
    output.push({
      absolutePath,
      relativePath: relative(root, absolutePath).split(sep).join("/"),
      bytes: stat.size,
    });
  }
}

function utcDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function digestDate(relativePath: string): string | undefined {
  const match = /^digest\/(\d{4})\/(\d{2})\/(\d{2})\/digest\.json$/.exec(relativePath);
  if (!match) return undefined;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (!utcDate(date)) throw fail(`Digest path contains an invalid UTC date: ${relativePath}`);
  return date;
}

function buildInventory(files: readonly FileInfo[]): Inventory {
  const entries: InventoryEntry[] = [];
  const dates = new Set<string>();
  let totalItems = 0;
  let totalBytes = 0;

  for (const file of files) {
    const entry: InventoryEntry = {
      root: "public",
      path: file.relativePath,
      bytes: file.bytes,
      items: 0,
    };
    const date = digestDate(file.relativePath);
    if (date) {
      const digest = parseObject(parseJsonFile(file.absolutePath), file.relativePath);
      if (digest.date !== date) {
        throw fail(`Digest date does not match its published path: ${file.relativePath}`);
      }
      if (!Array.isArray(digest.items)) {
        throw fail(`Digest items must be an array: ${file.relativePath}`);
      }
      entry.items = digest.items.length;
      totalItems += digest.items.length;
      dates.add(date);
    }
    entries.push(entry);
    totalBytes += file.bytes;
  }

  entries.sort((left, right) => compareText(left.root, right.root) || compareText(left.path, right.path));
  const inventory: Inventory = {
    version: PublicationInventoryDefaults.version,
    changelog: PublicationInventoryDefaults.changelog,
    dates: [...dates].sort().reverse(),
    entries,
    total_bytes: totalBytes,
    total_items: totalItems,
  };
  validateInventory(inventory, "Publication inventory");
  validateInventoryInvariants(inventory);
  return inventory;
}

function validateInventoryInvariants(inventory: Inventory): void {
  const paths = new Set<string>();
  let bytes = 0;
  let items = 0;
  let previousPath = "";
  const dates = new Set<string>();

  for (const date of inventory.dates) {
    if (!utcDate(date) || dates.has(date)) throw fail(`Publication inventory has an invalid or duplicate date: ${date}`);
    dates.add(date);
  }
  for (const entry of inventory.entries) {
    if (entry.root !== "public" || entry.path.startsWith("/") || entry.path.includes("\\")) {
      throw fail(`Publication inventory has an invalid path: ${entry.path}`);
    }
    if (paths.has(entry.path)) throw fail(`Publication inventory contains a duplicate path: ${entry.path}`);
    if (compareText(entry.path, previousPath) < 0) throw fail("Publication inventory entries are not sorted");
    previousPath = entry.path;
    paths.add(entry.path);
    bytes += entry.bytes;
    items += entry.items;
  }
  if (bytes !== inventory.total_bytes || items !== inventory.total_items) {
    throw fail("Publication inventory totals do not match its entries");
  }
  if (inventory.dates.some((date, index) => index > 0 && inventory.dates[index - 1]! < date)) {
    throw fail("Publication inventory dates are not sorted newest first");
  }
  if (!inventory.changelog.length || inventory.changelog[0]?.version !== inventory.version) {
    throw fail("Publication inventory version does not match its newest changelog entry");
  }
  const pathsInInventory = new Set(inventory.entries.map((entry) => entry.path));
  const digestDates = new Set(
    inventory.entries.map((entry) => digestDate(entry.path)).filter((date): date is string => date !== undefined),
  );
  if (digestDates.size !== dates.size || [...dates].some((date) => !digestDates.has(date))) {
    throw fail("Publication inventory dates do not match its digest entries");
  }
  for (const entry of inventory.entries) {
    if (entry.path === "publication.json") throw fail("Publication inventory cannot include itself");
    const date = digestDate(entry.path);
    if (entry.items > 0 && date === undefined) {
      throw fail(`Only a published digest can count items: ${entry.path}`);
    }
  }
  for (const date of dates) {
    const path = `digest/${date.replaceAll("-", "/")}/digest.json`;
    if (!pathsInInventory.has(path)) throw fail(`Publication inventory is missing ${path}`);
  }
}

function validateInventory(value: unknown, label: string): Inventory {
  const parsed = PublicationInventorySchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) =>
      `${issue.path.join(".") || "/"} ${issue.message}`,
    ).join("; ");
    throw fail(`${label} failed schema validation: ${issues}`);
  }
  return parsed.data as Inventory;
}

function readPageConfig(repositoryRoot: string): SiteLimits {
  const path = join(repositoryRoot, "config", "idhazh.json");
  const parsed = SiteConfigSchema.safeParse(parseJsonFile(path));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) =>
      `${issue.path.join(".") || "/"} ${issue.message}`,
    ).join("; ");
    throw fail(`App config retention failed schema validation: ${issues}`);
  }
  return parsed.data.retention;
}

function checkParquetFields(
  file: FileInfo,
  ledger: string,
  schemaVersion: string | null,
  expectedFields: readonly PublishedField[],
  historical: boolean,
): void {
  const bytes = readFileSync(file.absolutePath);
  const envelope = readLedgerParquetEnvelope(bytes, fail);
  if (envelope.ledger !== ledger) {
    throw fail(`Ledger identity does not match the published path: ${file.relativePath}`);
  }
  const table = decodeParquetTable(bytes, fail);
  if (schemaVersion !== null && envelope.row_schema_version !== schemaVersion) {
    throw fail(`Schema version does not match the selected published layout: ${file.relativePath}`);
  }
  const actual = ledger === "threshold-history"
    ? table.schema.fields.filter(field => !RETIRED_THRESHOLD_COLUMNS.has(field.name))
    : table.schema.fields;
  const actualByName = new Map(actual.map((field) => [field.name, field]));
  const compatibleFields = expectedFields.map((field) => {
    const stored = actualByName.get(field.name);
    if (stored !== undefined && field.nullable && !stored.nullable) {
      return { ...field, nullable: false, type: { ...field.type, nullable: false } };
    }
    return field;
  });
  const expected = fieldsToLogical(compatibleFields);
  const mismatch = historical
    ? checkHistoricalFields(actual, compatibleFields, file.relativePath)
    : parquetFieldMismatch(actual, expected);
  if (mismatch) throw fail(`${file.relativePath}: ${mismatch}`);
}

function checkHistoricalFields(
  actual: readonly import("apache-arrow").Field[],
  expected: readonly PublishedField[],
  filePath: string,
): string | undefined {
  if (new Set(actual.map((field) => field.name)).size !== actual.length) {
    return "Parquet columns repeat a name";
  }
  const physical = new Map(actual.map((field) => [field.name, field]));
  for (const descriptor of expected) {
    const field: LogicalField = {
      name: descriptor.name,
      nullable: descriptor.nullable,
      type: typeToLogical(descriptor.type),
    };
    const stored = physical.get(field.name);
    if (!stored) continue;
    if (stored.nullable && !field.nullable) {
      return `${filePath}: Arrow nullability differs at ${field.name}`;
    }
    const compatibleField = field.nullable && !stored.nullable
      ? { ...field, nullable: false, type: { ...field.type, nullable: false } }
      : field;
    const mismatch = descriptor.type.columnType
      ? parquetFieldMismatch([stored], [compatibleField])
      : parquetHistoricalFieldMismatch(stored, compatibleField.type);
    if (mismatch) return `${filePath}: ${mismatch}`;
  }
  return undefined;
}

function hostLayoutForFooter(
  envelope: ReturnType<typeof readLedgerParquetEnvelope>,
  names: ReadonlySet<string>,
): HostLayout {
  const legacyCpu = LEGACY_CPU_FIELDS.some((name) => names.has(name));
  const retiredClock = names.has(RETIRED_HOST_CLOCK);
  if (envelope.row_schema_version === HOST_HARDWARE_VERSION && envelope.tier === "raw") {
    return { historical: false, legacyCpu: false, retiredClock: false };
  }
  if (
    envelope.row_schema_version === HOST_HARDWARE_VERSION
    || envelope.row_schema_version === HOST_FINGERPRINT_VERSION
  ) {
    const historical = legacyCpu || HOST_MODEL_FIELDS.some((name) => names.has(name));
    return {
      historical,
      legacyCpu,
      retiredClock: envelope.row_schema_version === HOST_HARDWARE_VERSION && retiredClock,
    };
  }
  return { historical: true, legacyCpu, retiredClock };
}

function hostFieldsForLayout(
  layout: HostLayout,
): PublishedField[] {
  const useFingerprint = layout.historical;
  const schema = useFingerprint ? HostFingerprintRowSchema : HostHardwareRowSchema;
  const fields = fieldsFromSchema(schema);
  if (layout.legacyCpu) {
    fields.push(
      { name: "cores", nullable: true, type: { kind: "scalar", nullable: true, columnType: true, scalar: "int64" } },
      { name: "threads", nullable: true, type: { kind: "scalar", nullable: true, columnType: true, scalar: "int64" } },
      { name: "mhz_max", nullable: true, type: { kind: "scalar", nullable: true, columnType: true, scalar: "float64" } },
      { name: "mhz_at_probe", nullable: true, type: { kind: "scalar", nullable: true, columnType: true, scalar: "float64" } },
    );
  }
  if (layout.retiredClock) {
    fields.push({
      name: RETIRED_HOST_CLOCK,
      nullable: true,
      type: { kind: "scalar", nullable: true, columnType: true, scalar: "int64" },
    });
  }
  return fields;
}

function hostRowFailure(file: FileInfo, rowIndex: number, message: string): Error {
  return fail(`${file.relativePath}: host row ${rowIndex} ${message}`);
}

function projectRetiredHostClock(row: JsonRecord, file: FileInfo, rowIndex: number): void {
  if (!Object.hasOwn(row, RETIRED_HOST_CLOCK)) return;
  const version = row.version;
  const value = row[RETIRED_HOST_CLOCK];
  if (typeof version !== "string" || version === HOST_FINGERPRINT_VERSION || !HOST_STAMPS.has(version)) {
    throw hostRowFailure(file, rowIndex, "has a retired clock column outside its declared stamp");
  }
  if (
    value !== null
    && (
      LEGACY_HOST_VERSIONS.slice(0, 2).includes(version as (typeof LEGACY_HOST_VERSIONS)[number])
      || version === HOST_HARDWARE_VERSION
      || typeof value !== "number"
      || !Number.isSafeInteger(value)
      || value < 0
    )
  ) {
    throw hostRowFailure(file, rowIndex, "has an invalid retired clock value");
  }
  delete row[RETIRED_HOST_CLOCK];
}

function validateHostPayload(
  source: JsonRecord,
  envelope: ReturnType<typeof readLedgerParquetEnvelope>,
  layout: HostLayout,
  file: FileInfo,
  rowIndex: number,
): void {
  const version = source.version;
  if (typeof version !== "string" || !HOST_STAMPS.has(version)) {
    throw hostRowFailure(file, rowIndex, "has an unrecognized row schema stamp");
  }
  if (version > envelope.row_schema_version) {
    throw hostRowFailure(file, rowIndex, "has a row stamp newer than its file");
  }
  const legacy = LEGACY_HOST_VERSIONS.includes(version as (typeof LEGACY_HOST_VERSIONS)[number]);
  const hardware = version === HOST_HARDWARE_VERSION;
  if (
    envelope.tier === "raw"
    && ((version === HOST_HARDWARE_VERSION) !== (envelope.row_schema_version === HOST_HARDWARE_VERSION))
  ) {
    throw hostRowFailure(file, rowIndex, "does not match its raw file stamp");
  }

  const identityKeys = new Set(Object.keys(RowIdentitySchema.shape));
  const writerOnlyKeys = new Set(
    [...identityKeys].filter((key) => !Object.hasOwn(HostFingerprintRowSchema.shape, key)),
  );
  const payload = Object.fromEntries(Object.entries(source).filter(([key]) => !writerOnlyKeys.has(key)));
  projectRetiredHostClock(payload, file, rowIndex);

  if (legacy) {
    const forbidden = [
      ...(version < "2026-09-18" ? HOST_MODEL_FIELDS : []),
      ...(version < "2026-09-19" ? ["server_prompt_tokens", "server_prompt_seconds"] : []),
    ];
    for (const key of forbidden) {
      if (payload[key] !== undefined && payload[key] !== null) {
        throw hostRowFailure(file, rowIndex, `carries ${key} before its row stamp introduced it`);
      }
      delete payload[key];
    }
    for (const key of Object.keys(payload)) {
      if (!Object.hasOwn(LEGACY_HOST_ROW_SCHEMA.shape, key)) {
        const identityPadding = identityKeys.has(key) && payload[key] === null;
        const compactPadding = envelope.tier === "compact" && layout.historical
          && HOST_KNOWN_CELLS.has(key) && payload[key] === null;
        if (!identityPadding && !compactPadding) {
          throw hostRowFailure(file, rowIndex, `carries ${key} outside its legacy row stamp`);
        }
        delete payload[key];
      }
    }
    const parsed = LEGACY_HOST_ROW_SCHEMA.safeParse(payload);
    if (!parsed.success) {
      throw hostRowFailure(file, rowIndex, `fails its legacy row contract: ${parsed.error.issues[0]?.message ?? "invalid row"}`);
    }
    if (version === "2026-09-16" && parsed.data.job !== WORK_JOB) {
      throw hostRowFailure(file, rowIndex, "uses a job not declared by the initial row stamp");
    }
    const normalized: JsonRecord = {
      ...parsed.data,
      version: "2026-10-26",
      fingerprint_version: parsed.data.fingerprint === null ? null : 1,
      cpu_observed_mhz: parsed.data.mhz_at_probe,
      pipeline_name: null,
      task_name: null,
    };
    for (const key of LEGACY_CPU_FIELDS) delete normalized[key];
    const result = HostFingerprintRowSchema.safeParse(normalized);
    if (!result.success) {
      throw hostRowFailure(file, rowIndex, `fails normalized host validation: ${result.error.issues[0]?.message ?? "invalid row"}`);
    }
    return;
  }

  const allowed = hardware
    ? new Set(Object.keys(HostHardwareRowSchema.shape))
    : new Set(Object.keys(HostFingerprintRowSchema.shape));
  for (const key of Object.keys(payload)) {
    if (allowed.has(key)) continue;
    const knownPadding = envelope.tier === "compact" && layout.historical && HOST_KNOWN_CELLS.has(key);
    if (!knownPadding || payload[key] !== null) {
      throw hostRowFailure(file, rowIndex, `carries ${key} outside its host row stamp`);
    }
    delete payload[key];
  }
  const parsed = hardware
    ? HostHardwareRowSchema.safeParse(payload)
    : HostFingerprintRowSchema.safeParse(payload);
  if (!parsed.success) {
    throw hostRowFailure(file, rowIndex, `fails host row validation: ${parsed.error.issues[0]?.message ?? "invalid row"}`);
  }
}

function checkHostRows(
  file: FileInfo,
  bytes: Uint8Array,
  envelope: ReturnType<typeof readLedgerParquetEnvelope>,
  layout: HostLayout,
): number {
  const verified = readVerifiedParquetRows(bytes, envelope.content_sha256, fail);
  const identityKeys = Object.keys(RowIdentitySchema.shape);
  const hardwareKeys = new Set([
    ...Object.keys(HostHardwareRowSchema.shape),
    ...identityKeys,
  ]);
  for (const [rowIndex, row] of verified.rows.entries()) {
    const identity = RowIdentitySchema.safeParse(
      Object.fromEntries(identityKeys.map((key) => [key, row[key]])),
    );
    if (!identity.success) {
      throw hostRowFailure(file, rowIndex, `has invalid writer identity: ${identity.error.issues[0]?.message ?? "invalid identity"}`);
    }
    if (
      identity.data.ledger !== envelope.ledger
      || identity.data.covers !== row.date
      || !(
        identity.data.covers === envelope.covers
        || identity.data.covers.startsWith(`${envelope.covers}-`)
      )
    ) {
      throw hostRowFailure(file, rowIndex, "does not match its file identity");
    }
    if (
      envelope.tier === "raw"
      && identity.data.ledger === "host-fingerprint"
      && (row.version === HOST_HARDWARE_VERSION || envelope.writer.startsWith("idhazh_rust."))
    ) {
      const writer = envelope.identity;
      const unit = createUnitId({
        ledger: envelope.ledger,
        covers: identity.data.covers,
        runId: identity.data.run_id,
        job: identity.data.pipeline_name === null ? identity.data.job : null,
        pipelineName: identity.data.pipeline_name,
        taskName: identity.data.task_name,
        shard: identity.data.shard,
        producer: writer.producer,
      });
      if (identity.data.unit_id !== unit) {
        throw hostRowFailure(file, rowIndex, "has a mismatched unit identity");
      }
      if (row.version === HOST_HARDWARE_VERSION && (
        identity.data.run_id !== writer.run_id
        || identity.data.attempt !== writer.attempt
        || identity.data.job !== writer.job
        || identity.data.pipeline_name !== writer.pipeline_name
        || identity.data.task_name !== writer.task_name
        || identity.data.shard !== writer.shard
        || unit !== envelope.unit_id
        || createFileId({
          unit,
          attempt: writer.attempt,
          writtenAtMs: envelope.written_at_ms,
        }) !== envelope.file_id
      )) {
        throw hostRowFailure(file, rowIndex, "does not match its original hardware writer");
      }
    }
    for (const key of Object.keys(row)) {
      if (!HOST_KNOWN_CELLS.has(key)) {
        throw hostRowFailure(file, rowIndex, `contains unknown cell ${key}`);
      }
    }
    if (row.version === HOST_HARDWARE_VERSION && envelope.tier === "raw") {
      const actualKeys = new Set(Object.keys(row));
      if (actualKeys.size !== hardwareKeys.size || [...hardwareKeys].some((key) => !actualKeys.has(key))) {
        throw hostRowFailure(file, rowIndex, "has an unexpected raw hardware row shape");
      }
    }
    validateHostPayload(row, envelope, layout, file, rowIndex);
  }
  return verified.rows.length;
}

function findLedgerFiles(
  siteTree: string,
  catalog: readonly LedgerCatalogEntry[],
): Map<string, FileInfo[]> {
  const files: FileInfo[] = [];
  walkBuiltSite(siteTree, siteTree, files);
  const byLedger = new Map<string, FileInfo[]>();
  for (const entry of catalog) {
    const candidates = files.filter(({ relativePath }) =>
      (relativePath.startsWith(`state/compact/${entry.prefix}/`)
        || relativePath.startsWith(`state/raw/${entry.prefix}/`))
      && relativePath.endsWith(".parquet"),
    );
    byLedger.set(entry.name, candidates);
  }
  return byLedger;
}

function isPlannerLedger(name: string): name is keyof typeof PLANNER_ROW_SCHEMA_VERSIONS {
  return Object.hasOwn(PLANNER_ROW_SCHEMA_VERSIONS, name);
}

async function checkPublishedParquet(siteTree: string, repositoryRoot: string): Promise<void> {
  const catalogPath = join(repositoryRoot, "config", "ledgers.json");
  const parsedCatalog = parseLedgerCatalog(parseJsonFile(catalogPath));
  const catalog = parsedCatalog.entries.filter((entry) => entry.publish_to_data_explorer);
  for (const entry of catalog) {
    if (
      !isPlannerLedger(entry.name)
      && entry.name !== "host-fingerprint"
      && !publishedContractForLedger(entry.name)
    ) {
      throw fail(`No native published-column contract is declared for catalog ledger ${entry.name}`);
    }
  }
  const filesByLedger = findLedgerFiles(siteTree, catalog);
  const plannerInputs: PlannerFileValidationRequest["files"] = [];
  for (const [ledger, files] of filesByLedger) {
    if (!isPlannerLedger(ledger)) continue;
    for (const file of files) {
      plannerInputs.push({
        ledger,
        path: relative(siteTree, file.absolutePath).split(sep).join("/"),
      });
    }
  }
  const plannerResult = plannerInputs.length > 0
    ? await validatePlannerFiles(siteTree, {
      version: PLANNER_FILE_VALIDATION_VERSION,
      files: plannerInputs,
    })
    : undefined;
  const plannerFailures = plannerResult?.files.filter((file) => file.status !== "valid") ?? [];
  if (plannerFailures.length > 0) {
    throw fail(`Planner Parquet validation failed: ${plannerFailures.map((file) => `${file.path}: ${file.reason}`).join("; ")}`);
  }

  const checked: string[] = [];
  let hostRowsVerified = 0;
  for (const [ledger, files] of filesByLedger) {
    if (isPlannerLedger(ledger) || files.length === 0) continue;
    await initializeParquetWasm();
    if (ledger === "host-fingerprint") {
      for (const file of files) {
        const bytes = readFileSync(file.absolutePath);
        const envelope = readLedgerParquetEnvelope(bytes, fail);
        if (!isSupportedHostStamp(envelope.row_schema_version)) {
          throw fail(`${file.relativePath}: host file has an unrecognized or future row schema stamp`);
        }
        const table = decodeParquetTable(bytes, fail);
        const names = new Set(table.schema.fields.map((field) => field.name));
        const layout = hostLayoutForFooter(envelope, names);
        const currentHost = envelope.row_schema_version === HOST_HARDWARE_VERSION
          || envelope.row_schema_version === HOST_FINGERPRINT_VERSION;
        checkParquetFields(
          file,
          ledger,
          currentHost ? envelope.row_schema_version : null,
          hostFieldsForLayout(layout),
          !currentHost,
        );
        hostRowsVerified += checkHostRows(file, bytes, envelope, layout);
        checked.push(file.relativePath);
      }
      continue;
    }
    const contract = publishedContractForLedger(ledger);
    if (!contract) throw fail(`No native published-column contract is declared for ledger ${ledger}`);
    for (const file of files) {
      const bytes = readFileSync(file.absolutePath);
      const envelope = readLedgerParquetEnvelope(bytes, fail);
      const table = decodeParquetTable(bytes, fail);
      const actual = table.schema.fields;
      const names = new Set(actual.map((field) => field.name));
      const current = envelope.row_schema_version === contract.schemaVersion;
      if (envelope.row_schema_version > contract.schemaVersion) {
        throw fail(`${file.relativePath}: row schema ${envelope.row_schema_version} is newer than ${contract.schemaVersion}`);
      }
      if (ledger === "task-performance" && current) {
        const selected = taskPerformanceLayout(
          contract.schemaVersion,
          envelope.version,
          names,
          actual.length,
        );
        if (!selected) {
          throw fail(`No task-performance layout matches ${file.relativePath}`);
        }
        checkParquetFields(file, ledger, contract.schemaVersion, selected, false);
      } else if (current) {
        checkParquetFields(
          file, ledger, contract.schemaVersion,
          fieldsForEnvelope(contract, envelope.version), false,
        );
      } else {
        checkParquetFields(file, ledger, null, contract.fields, true);
      }
      checked.push(file.relativePath);
    }
  }
  if (checked.length === 0 && plannerInputs.length === 0) {
    throw fail("Published site contains no registered Parquet ledgers");
  }
  console.log(`published-columns checked ${checked.length + plannerInputs.length} registered Parquet file(s)`);
  console.log(`host-evidence verified ${hostRowsVerified} host row(s)`);
}

function reportSiteWeight(
  files: readonly FileInfo[],
  inventory: Inventory,
  config: SiteLimits,
): void {
  const { site_budget_mb: budgetMb, pages_hard_cap_mb: capMb } = config;
  const sizeMb = inventory.total_bytes / BYTES_PER_MEGABYTE;
  const headroomMb = capMb - sizeMb;
  const byDirectory = new Map<string, number>();
  for (const file of files) {
    const directory = file.relativePath.split("/", 1)[0]!;
    byDirectory.set(directory, (byDirectory.get(directory) ?? 0) + file.bytes);
  }
  const largestDirectories = [...byDirectory]
    .sort(([leftName, leftBytes], [rightName, rightBytes]) =>
      rightBytes - leftBytes || compareText(leftName, rightName),
    )
    .slice(0, 6)
    .map(([name, bytes]) => `${name} ${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`)
    .join(", ");

  console.log(
    `site-weight ${inventory.total_bytes} bytes (${sizeMb.toFixed(1)} MB) in ${files.length} files; ` +
    `${headroomMb.toFixed(0)} MB left to the ${capMb} MB Pages cap; ` +
    `${inventory.total_items} published items across ${inventory.dates.length} UTC day(s)`,
  );
  if (largestDirectories) console.log(`site-weight by directory: ${largestDirectories}`);
  if (sizeMb > capMb) {
    throw fail(
      `Published site is ${sizeMb.toFixed(2)} MB, exceeding the ${capMb} MB Pages cap by ` +
      `${Math.abs(headroomMb).toFixed(2)} MB`,
    );
  }
  if (sizeMb > budgetMb) {
    console.warn(
      `::warning title=Published site approaching the Pages cap::published site is ` +
      `${sizeMb.toFixed(0)} MB, past the ${budgetMb} MB alarm point, with ` +
      `${headroomMb.toFixed(0)} MB left to the ${capMb} MB Pages cap`,
    );
  }
}

export async function checkBuiltSite(repositoryRoot = REPOSITORY_ROOT, siteTreePath = "frontend/build"): Promise<void> {
  const siteTree = isAbsolute(siteTreePath) ? siteTreePath : resolve(repositoryRoot, siteTreePath);
  const siteStat = lstatSync(siteTree);
  if (!siteStat.isDirectory() || siteStat.isSymbolicLink()) {
    throw fail(`Built site must be a real directory: ${siteTree}`);
  }

  const files: FileInfo[] = [];
  walkBuiltSite(siteTree, siteTree, files);
  if (files.length === 0) throw fail(`Built site is empty: ${siteTree}`);
  const inventory = buildInventory(files);
  const inventoryPath = `${siteTree}.publication.json`;
  await writeAtomically(inventoryPath, Buffer.from(`${JSON.stringify(inventory, null, 2)}\n`, "utf8"));
  const persistedInventory = parseObject(parseJsonFile(inventoryPath), "Published inventory") as Inventory;
  const validatedInventory = validateInventory(persistedInventory, "Published inventory");
  validateInventoryInvariants(validatedInventory);

  const config = readPageConfig(repositoryRoot);
  reportSiteWeight(files, validatedInventory, config);
  await checkPublishedParquet(siteTree, repositoryRoot);
}

function readCliValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw fail(`${name} requires a value`);
  return value;
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const repositoryRoot = readCliValue(args, "--repository-root") ?? REPOSITORY_ROOT;
  const siteTree = readCliValue(args, "--site-tree") ?? "frontend/build";
  await checkBuiltSite(repositoryRoot, siteTree);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  try {
    await runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

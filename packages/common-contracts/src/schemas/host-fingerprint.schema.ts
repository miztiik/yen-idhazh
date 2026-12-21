/** What does a new hardware capture write, and what may a historical host row retain? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { JobNameSchema, RunIdSchema, ServerJobSchema, reject } from "./primitives";

export const HOST_FINGERPRINT_VERSION = "2026-11-28";
export const HOST_HARDWARE_VERSION = "2026-11-26";
export const HOST_FINGERPRINT_PRODUCER = "telemetry.silicon";
export const LEGACY_HOST_FINGERPRINT_VERSIONS = [
  "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20",
] as const;
export const HOST_FINGERPRINT_READ_VERSIONS = [
  "2026-10-10", "2026-10-12", "2026-10-14", "2026-10-26", HOST_FINGERPRINT_VERSION,
] as const;
export const RETIRED_HOST_CLOCK = "job_seconds";
export const RETIRED_HOST_CLOCK_MAX = (1n << 63n) - 1n;
export const WATCHED_FLAGS = [
  "amx_bf16", "amx_int8", "amx_tile", "avx2", "avx512_bf16",
  "avx512_fp16", "avx512_vnni", "avx512f", "avx_vnni", "f16c", "fma", "sse4_2",
] as const;
const integer = z.int();
const count = integer.nonnegative();
const positiveCount = integer.positive();
const number = z.number().finite();
const text = z.string().nullable().default(null);
const instant = z.iso.datetime({ precision: 0 }).nullable().default(null);

// Algorithm 2's keys and ASCII JSON spelling are a persisted identity protocol.
const HARDWARE_KEYS = [
  "cpu_family", "cpu_model", "cpu_model_number", "cpu_stepping",
  "cpu_vendor", "flags", "l3_cache_bytes",
] as const;
type Hardware = {
  cpu_family: number | null; cpu_model: string | null;
  cpu_model_number: number | null; cpu_stepping: number | null;
  cpu_vendor: string | null; flags: string; l3_cache_bytes: number | null;
};

export function fingerprintV2(row: Hardware): string | null {
  const flags = row.flags.split(/\s+/).filter(Boolean);
  if (row.flags !== [...new Set(flags)].sort().join(" ") ||
      flags.some((flag) => !(WATCHED_FLAGS as readonly string[]).includes(flag))) {
    throw new Error("fingerprint flags must be watched, sorted and space-joined");
  }
  const numbers = [row.cpu_family, row.cpu_model_number, row.cpu_stepping];
  if (numbers.some((value) => value !== null && (!Number.isSafeInteger(value) || value < 0))) {
    throw new Error("algorithm 2 CPU identifiers must be nonnegative safe integers");
  }
  if (![row.cpu_vendor, row.cpu_model].some((value) => value?.trim()) &&
      !numbers.some((value) => value !== null) && !(row.l3_cache_bytes !== null && row.l3_cache_bytes > 0) &&
      !flags.length) return null;
  const json = JSON.stringify(Object.fromEntries(HARDWARE_KEYS.map((key) => [key, row[key]])))
    .replace(/[\u007f-\uffff]/g, (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return createHash("sha256").update(json, "ascii").digest("hex").slice(0, 16);
}

const hardwareFields = {
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/).nullable().default(null),
  fingerprint_version: z.union([z.literal(1), z.literal(2)]).nullable().default(null),
  cpu_model: text, cpu_vendor: text,
  cpu_family: integer.nullable().default(null),
  cpu_model_number: integer.nullable().default(null),
  cpu_stepping: integer.nullable().default(null), microcode: text,
  cpu_physical_cores: positiveCount.nullable().default(null),
  cpu_logical_processors: positiveCount.nullable().default(null),
  cpu_allowed_processors: positiveCount.nullable().default(null),
  cpu_quota_cores: number.positive().nullable().default(null),
  cpu_quota_state: z.enum(["finite", "unlimited", "unavailable"]).nullable().default(null),
  cpu_target_measured_at: instant,
  l3_cache_bytes: count.nullable().default(null),
  machine_memory_total_mib: number.positive().nullable().default(null),
  cpu_observed_mhz: number.positive().nullable().default(null),
  cpu_reported_max_mhz: number.positive().nullable().default(null),
  flags: z.string().default(""), boot_seconds: number.nonnegative().nullable().default(null),
  memcpy_gib_s: number.positive().nullable().default(null),
  memcpy_probe_mib: count.nullable().default(null),
  vm_size: text, vm_location: text, vm_zone: text, vm_fault_domain: text,
  runner_name: text, measured_at: instant,
};

function checkHardware(row: z.output<z.ZodObject<typeof hardwareFields>>, ctx: z.RefinementCtx) {
  if ((row.fingerprint === null) !== (row.fingerprint_version === null)) reject(ctx, "fingerprint and version must be present together");
  if (row.fingerprint_version === 2) {
    try {
      if (row.fingerprint !== fingerprintV2(row)) reject(ctx, "fingerprint does not match algorithm 2");
    } catch (error) {
      reject(ctx, error instanceof Error ? error.message : "invalid hardware identity");
    }
  }
  if ((row.cpu_quota_cores !== null) !== (row.cpu_quota_state === "finite")) reject(ctx, "finite quota requires cpu_quota_cores and vice versa");
  const target = row.cpu_target_measured_at !== null;
  if (target !== (row.cpu_quota_state !== null)) reject(ctx, "target time and quota state must be present together");
  if (row.cpu_allowed_processors !== null && (!target || row.cpu_logical_processors === null)) reject(ctx, "allowed count requires target capture and logical count");
  for (const name of ["cpu_physical_cores", "cpu_allowed_processors"] as const) {
    if (row[name] !== null && row.cpu_logical_processors !== null && row[name] > row.cpu_logical_processors) reject(ctx, `${name} cannot exceed logical count`);
  }
  if (row.measured_at !== null && row.cpu_target_measured_at !== null && row.cpu_target_measured_at < row.measured_at) reject(ctx, "target capture cannot precede machine probe");
}

export const HostHardwareRowSchema = z.strictObject({
  version: z.literal(HOST_HARDWARE_VERSION),
  date: z.iso.date(), run_id: RunIdSchema, job: JobNameSchema.nullable(),
  pipeline_name: JobNameSchema, task_name: JobNameSchema, shard: count,
  ...hardwareFields,
}).superRefine(checkHardware);
export type HostHardwareRow = z.infer<typeof HostHardwareRowSchema>;
export const HostHardwareRowContract = {
  schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION,
} as const;

export const HostFingerprintRowSchema = z.strictObject({
  version: z.enum(HOST_FINGERPRINT_READ_VERSIONS).default(HOST_FINGERPRINT_VERSION),
  date: z.iso.date(), run_id: RunIdSchema,
  job: JobNameSchema.nullable().default("work"),
  pipeline_name: JobNameSchema.nullable().default(null),
  task_name: JobNameSchema.nullable().default(null), shard: count,
  ...hardwareFields,
  model_load_ms: number.nonnegative().nullable().default(null),
  server_prompt_tokens: count.nullable().default(null),
  server_prompt_seconds: number.nonnegative().nullable().default(null),
}).superRefine((row, ctx) => {
  if ((row.pipeline_name === null) !== (row.task_name === null)) reject(ctx, "requires both pipeline_name and task_name");
  if (row.task_name === null && row.job === null) reject(ctx, "requires a legacy job or pipeline and task");
  if (row.task_name !== null && row.job !== null && row.job !== row.task_name) reject(ctx, "generic job must be null or match task_name");
  checkHardware(row, ctx);
});
export type HostFingerprintRow = z.infer<typeof HostFingerprintRowSchema>;
export const HostFingerprintRowContract = {
  schema: HostFingerprintRowSchema, schemaVersion: HOST_FINGERPRINT_VERSION,
} as const;

const legacyInteger = z.int().nullable().default(null);
const legacyPositiveInteger = z.int().positive().nullable().default(null);
const legacyNonnegativeInteger = z.int().nonnegative().nullable().default(null);
const legacyPositiveNumber = z.number().finite().positive().nullable().default(null);
const legacyNonnegativeNumber = z.number().finite().nonnegative().nullable().default(null);
const legacyText = z.string().nullable().default(null);
const legacyInstant = z.iso.datetime({ precision: 0 }).nullable().default(null);

export const LegacyHostFingerprintRowSchema = z.strictObject({
  version: z.enum(LEGACY_HOST_FINGERPRINT_VERSIONS),
  date: z.iso.date(),
  run_id: RunIdSchema,
  job: ServerJobSchema.default("work"),
  shard: count,
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/).nullable().default(null),
  cpu_model: legacyText,
  cpu_vendor: legacyText,
  cpu_family: legacyInteger,
  cpu_model_number: legacyInteger,
  cpu_stepping: legacyInteger,
  microcode: legacyText,
  cores: legacyPositiveInteger,
  threads: legacyPositiveInteger,
  l3_cache_bytes: legacyNonnegativeInteger,
  mhz_max: legacyPositiveNumber,
  mhz_at_probe: legacyPositiveNumber,
  flags: z.string().default(""),
  boot_seconds: legacyNonnegativeNumber,
  memcpy_gib_s: legacyPositiveNumber,
  memcpy_probe_mib: legacyNonnegativeInteger,
  vm_size: legacyText,
  vm_location: legacyText,
  vm_zone: legacyText,
  vm_fault_domain: legacyText,
  runner_name: legacyText,
  measured_at: legacyInstant,
  model_load_ms: legacyNonnegativeNumber,
  server_prompt_tokens: legacyNonnegativeInteger,
  server_prompt_seconds: legacyNonnegativeNumber,
}).superRefine((row, ctx) => {
  if (row.version < "2026-09-18" && (row.fingerprint === null || row.measured_at === null)) {
    reject(ctx, "earliest host schemas require fingerprint and measured_at");
  }
  if (row.version === "2026-09-16" && row.job !== "work") {
    reject(ctx, "the initial host schema only records work jobs");
  }
  if (row.version < "2026-09-18" && row.model_load_ms !== null) {
    reject(ctx, "host row carries model_load_ms before it was declared");
  }
  if (row.version < "2026-09-19"
    && (row.server_prompt_tokens !== null || row.server_prompt_seconds !== null)) {
    reject(ctx, "host row carries serving totals before they were declared");
  }
});
export type LegacyHostFingerprintRow = z.infer<typeof LegacyHostFingerprintRowSchema>;

export function normalizeLegacyHostFingerprintRow(
  input: Record<string, unknown>,
): HostFingerprintRow {
  const payload = { ...input };
  const version = payload.version;
  const forbidden = typeof version !== "string" ? []
    : version < "2026-09-18"
      ? ["model_load_ms", "server_prompt_tokens", "server_prompt_seconds"]
      : version < "2026-09-19" ? ["server_prompt_tokens", "server_prompt_seconds"] : [];
  for (const name of forbidden) {
    if (!Object.hasOwn(payload, name)) continue;
    if (payload[name] !== null) throw new Error(`legacy host row carries undeclared ${name}`);
    delete payload[name];
  }
  const legacy = LegacyHostFingerprintRowSchema.parse(payload);
  const retained: Record<string, unknown> = { ...legacy };
  const mhzAtProbe = retained.mhz_at_probe;
  for (const name of ["cores", "threads", "mhz_max", "mhz_at_probe"]) delete retained[name];
  return HostFingerprintRowSchema.parse({
    ...retained,
    version: "2026-10-26",
    fingerprint_version: legacy.fingerprint === null ? null : 1,
    cpu_observed_mhz: mhzAtProbe,
  });
}

export function projectRetainedHostClockCell(
  input: Record<string, unknown>,
  context: { rowSchemaVersion: string; tier: "raw" | "compact" },
): Record<string, unknown> {
  if (!Object.hasOwn(input, RETIRED_HOST_CLOCK)) return input;
  const version = input.version;
  const value = input[RETIRED_HOST_CLOCK];
  if (context.rowSchemaVersion === HOST_FINGERPRINT_VERSION
    || version === HOST_FINGERPRINT_VERSION
    || (version === HOST_HARDWARE_VERSION && context.tier === "raw")
    || typeof version !== "string"
    || (version !== HOST_HARDWARE_VERSION
      && version !== HOST_FINGERPRINT_VERSION
      && !(HOST_FINGERPRINT_READ_VERSIONS as readonly string[]).includes(version)
      && !(LEGACY_HOST_FINGERPRINT_VERSIONS as readonly string[]).includes(version))) {
    throw new Error("retired host column is not declared by this row stamp");
  }
  if (value !== null) {
    const validInt64 = typeof value === "bigint"
      ? value >= 0n && value <= RETIRED_HOST_CLOCK_MAX
      : typeof value === "number" && Number.isInteger(value) && value >= 0
        && BigInt(value) <= RETIRED_HOST_CLOCK_MAX;
    if (version === "2026-09-16" || version === "2026-09-17"
      || version === HOST_HARDWARE_VERSION || !validInt64) {
      throw new Error("invalid retired host storage cell");
    }
  }
  const projected = { ...input };
  delete projected[RETIRED_HOST_CLOCK];
  return projected;
}

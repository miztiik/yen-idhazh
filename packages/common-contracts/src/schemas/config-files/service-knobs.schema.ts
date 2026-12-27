/** Which config/idhazh.json knobs shape a run's services: storage, logging, addresses and weight limits? */
import { z } from "zod";
import { JobNameSchema, reject } from "../primitives";
import { isThisMachine, readServerAddress } from "./server-address";

const Count = z.int().min(1);
const PositiveShare = z.number().gt(0).max(1);

const ServerAddress = z.string().refine(
  (address) => readServerAddress(address) !== null, "a server address is a scheme, a host and a port, nothing else",
);
const LocalServerAddress = z.string().refine((address) => {
  const server = readServerAddress(address);
  return server !== null && isThisMachine(server.host);
}, "article text goes only to a service on this machine: a loopback address or localhost, with a port");

/** An https prefix a path is joined onto, and that lands inside a SET statement or a connect-src. */
function isHttpsPrefix(value: string): boolean {
  return value.startsWith("https://") && value.slice("https://".length).split("/")[0] !== ""
    && !value.endsWith("/") && !/[\s?#'"]/.test(value);
}
const HttpsPrefix = z.string().refine(isHttpsPrefix, "an https prefix with no trailing slash, space, quote or query");
const OptionalHttpsPrefix = z.string().refine(
  (value) => value === "" || isHttpsPrefix(value), "empty, or an https prefix with no trailing slash, space or quote",
);

/** Git's own rules for a branch name, and never main, which live snapshots must not overwrite. */
function isLiveBranch(name: string): boolean {
  return name !== "" && !["main", "refs/heads/main"].includes(name.toLowerCase()) && name !== "@" && name !== "HEAD"
    && !name.startsWith("-") && !/[\x00-\x20\x7f\s~^:?*[\\]/.test(name) && !/\.\.|@\{|\/\//.test(name)
    && name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".")
      && !part.endsWith(".lock"));
}

export const RetentionKnobsSchema = z.strictObject({
  image_months: z.int().min(-1),
  // GitHub Pages refuses a deploy over 1 GB, so config cannot raise the cap past it.
  pages_hard_cap_mb: z.int().min(1).max(1024),
  site_budget_mb: Count,
});

export const LedgerKnobsSchema = z.strictObject({
  format: z.enum(["parquet", "json"]),
  compression_raw: z.enum(["snappy", "zstd", "none"]),
  compression_compact: z.enum(["snappy", "zstd", "none"]),
  archive_base_url: OptionalHttpsPrefix,
  live_base_url: OptionalHttpsPrefix,
  live_branch: z.string().refine(isLiveBranch, "a valid Git branch name other than main"),
  live_max_tail_days: z.int().min(1).max(31),
  native_ledger_timeout_seconds: z.number().gt(0),
  engine_extension_repository: HttpsPrefix,
});

export const LoggingKnobsSchema = z.strictObject({
  level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
  item_lines: z.boolean(),
  stage_lines: z.boolean(),
  waiting_heartbeat_seconds: z.int().min(0),
  capture_prompts: z.boolean(),
  capture_replies: z.boolean(),
});

export const ModelServerKnobsSchema = z.strictObject({ base_url: ServerAddress });

export const TextAnalysisKnobsSchema = z.strictObject({
  base_url: LocalServerAddress,
  language: z.string().regex(/^[a-z]{2,3}$/),
  max_response_bytes: Count,
  request_timeout_seconds: z.number().gt(0),
});

export const ObservabilityKnobsSchema = z.strictObject({
  evaluation_enabled: z.boolean(),
  host_fingerprint: z.boolean(),
  host_fingerprint_placement_enabled: z.boolean(),
  memory_profiling_enabled: z.boolean(),
  host_fingerprint_frequency_enabled: z.boolean(),
  host_fingerprint_bandwidth_jobs: z.array(JobNameSchema),
  host_fingerprint_bandwidth_floor_mib: z.int().min(0),
  host_fingerprint_bandwidth_cache_multiple: Count,
  sample_rate: PositiveShare,
  tracing_enabled: z.boolean(),
  cost_currency: z.string().regex(/^[A-Z]{3}$/),
  cost_input_per_million: z.number().min(0),
  cost_output_per_million: z.number().min(0),
});

export const PageWeightKnobsSchema = z.strictObject({
  ceilings_bytes: z.record(z.string(), z.int().gt(0)),
  payload_ceilings_bytes: z.record(z.string(), z.int().gt(0)),
  cold_console_load_bytes: z.int().min(0),
}).superRefine((weight, ctx) => {
  for (const route of Object.keys(weight.ceilings_bytes)) {
    if (!route.startsWith("/")) reject(ctx, `${route} is not a route`, ["ceilings_bytes", route]);
  }
  for (const path of Object.keys(weight.payload_ceilings_bytes)) {
    if (path === "" || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      reject(ctx, `${path} is not a relative POSIX path in the build`, ["payload_ceilings_bytes", path]);
    }
  }
});

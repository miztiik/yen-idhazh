/** How is one Gardener wake split into shards, and how hard does each shard try to land, to fetch and to run? */
import { z } from "zod";
import { DateStampSchema, JobNameSchema, SlugSchema, YearStampSchema, reject } from "./primitives";

export const GARDENER_CONFIG_VERSION = "2026-12-22" as const;

// An estimate, not a measurement of a limit: a shard checks out only code and config, and a task downloads
// the day or month folders it reads, so this leaves room for a compaction that catches up on several
// months at once. A month of the eval ledger measured 3.5 MB on 2026-09-30.
export const DEFAULT_MAX_DOWNLOADED_MB = 128;

// A provisional estimate, not a measurement: the `run-tasks` job ends at 20 minutes (`timeout-minutes` in the
// Gardener workflow), and checkout, install and landing take a share of them that nobody has measured, taken here
// as 8. The first measurement on `ubuntu-latest` replaces it.
export const DEFAULT_MAX_SHARD_MINUTES = 12;

// The number the Python collection driver has always ended a request to GitHub at. It is a ceiling on one
// request, not a measurement of how long GitHub takes, and the Python driver keeps its own constant of the
// same value until it is deleted.
export const DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS = 30;

// A task name is a slug that also meets the generic task-name spelling, so it starts with a letter.
const TaskNameSchema = SlugSchema.pipe(JobNameSchema);

export const GardenerConfigSchema = z.strictObject({
  version: DateStampSchema.describe("The UTC day this file's shape was last changed."),
  task_names: z.array(TaskNameSchema)
    .describe("The complete configured task-name list; declaration readers open only these named files."),
  attempts: z.int().min(1)
    .describe("How many times one shard may try to push its commit, fetching main again before each try."),
  shards: z.int().min(1)
    .describe("The most shards one wake splits its tasks into; fewer run when there are fewer tasks."),
  max_downloaded_mb: z.int().min(1).default(DEFAULT_MAX_DOWNLOADED_MB)
    .describe("The most file content one shard may download for its tasks, in megabytes of 1024 * 1024 bytes."),
  max_shard_minutes: z.int().min(1).default(DEFAULT_MAX_SHARD_MINUTES)
    .describe("The most minutes one shard may spend running its tasks, counted from when it starts them. A task that reads the time left stops at the next period that does not fit and lands what it did. A provisional estimate of the 20-minute job minus an unmeasured reserve for checkout, install and landing. The Python Gardener does not read it: the job's own timeout is its only limit."),
  github_request_timeout_seconds: z.int().min(1).default(DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS)
    .describe("The seconds one request to GitHub may take before it is ended and read as GitHub not answering: for the collection tasks and the lookup of a tree's file sizes."),
  first_ledger_year: YearStampSchema
    .describe("The UTC year from which a compaction looks for year and month files when an index is absent."),
}).superRefine((config, ctx) => {
  // Every shard of one wake pushes to the same branch at once, so the shard that lands last loses a race to
  // every other shard first: at attempts == shards it has no try left for a push from outside the wake.
  if (config.attempts <= config.shards) {
    reject(ctx, "attempts must be above shards: the shard that lands last has no try left for a push from outside the wake", ["attempts"]);
  }
  if (new Set(config.task_names).size !== config.task_names.length) {
    reject(ctx, "task_names repeats a task", ["task_names"]);
  }
}).meta({
  version: GARDENER_CONFIG_VERSION,
  readCompatibility: "current_only; the config is committed with the code that reads it and read within one run at one commit",
  changelog: [
    {
      version: GARDENER_CONFIG_VERSION,
      change: "Add github_request_timeout_seconds, defaulting to 30, and max_shard_minutes, defaulting to 12.",
      why: "A stuck GitHub call or a slow shard stops on its own before the job is killed.",
    },
    {
      version: "2026-12-21",
      change: "Declare the native Gardener config.",
      why: "The TypeScript Gardener refuses a config it cannot read.",
    },
  ],
});
export type GardenerConfig = z.infer<typeof GardenerConfigSchema>;

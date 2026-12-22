/** What does a shard's last word say about how its commit came to rest on main, or why it never did? */
import { z } from "zod";
import { RelPathSchema, RunIdSchema, SlugSchema, reject } from "./primitives";
import {
  CodePlaceSchema, ErrorTypeSchema, GARDENER_EVENT_CONTRACT, GardenerSeveritySchema, ShardLandingSchema, ShardStopSchema,
} from "./gardener-event-vocabulary.schema";

// The most stale paths the shard's last event names. A protocol constant: the shard's reply names no more, so the
// event is bounded by this and not by what a wake changed, and `stale_count` says how many there were.
export const MAX_STALE_PATHS_NAMED = 20;

// Said once a shard, after its push loop or where the shard stopped short of one. `landing` names how the
// commit came to rest on main, and `stopped_because` why it never came to rest; exactly one of the two is set.
export const ShardPublishedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  shard: z.int().min(0).describe("Which shard of the wake this is."),
  run_id: RunIdSchema,
  attempt: z.int().min(1),
  tasks: z.array(SlugSchema).describe("The tasks the shard was to run, in the order they run."),
  failed_tasks: z.array(SlugSchema).describe("The tasks whose row says failed: a code defect or a named manual action stopped each one."),
  landing: ShardLandingSchema.nullable().default(null).describe("How the shard's commit came to rest on main. Null when it stopped first."),
  stopped_because: ShardStopSchema.nullable().default(null).describe("Why the shard stopped before its commit came to rest. Null when it did."),
  push_try: z.int().min(1).nullable().default(null)
    .describe("The try the commit came to rest on, counted from 1: each try fetches main again. Set exactly when `landing` is."),
  push_tries: z.int().min(1).describe("The most tries the publisher takes: `attempts` in its config."),
  record: RelPathSchema.nullable().default(null).describe("The record the shard wrote, relative to the repository. Null before one."),
  stale_paths: z.array(RelPathSchema).max(MAX_STALE_PATHS_NAMED).default(() => [])
    .describe("The first of the shard's paths main changed after the commit the shard ran on, sorted; listed exactly when `landing` is stale."),
  stale_count: z.int().min(0).default(0)
    .describe("How many of the shard's paths main changed, which is more than `stale_paths` names when the list was cut. Zero when the event does not say, as the Python event never did: `stale_paths` then holds every one."),
  downloaded_bytes: z.int().min(0).nullable().default(null).describe("What the shard's tasks downloaded to read. Null when nothing measured it."),
  over_budget: z.boolean().default(false).describe("Whether that passed `max_downloaded_mb`; a shard over it is a code defect."),
  max_downloaded_mb: z.int().min(1).describe("The shard's download budget, in MB of 1024 x 1024 bytes."),
  exit_code: z.int().min(0).describe("The code the shard exits with."),
  means: z.string().min(1).describe("What that exit code means, for a person."),
  error: ErrorTypeSchema.nullable().default(null)
    .describe("The type of the exception that stopped the shard before it could land: the listing that failed, or one that escaped the publisher. Never its text."),
  where: CodePlaceSchema.nullable().default(null).describe("Where in the code that exception was raised."),
}).superRefine((shard, ctx) => {
  if ((shard.landing === null) === (shard.stopped_because === null)) {
    reject(ctx, "a shard came to rest on main or says why it did not, never both and never neither", ["stopped_because"]);
  }
  if (shard.landing !== null && shard.record === null) {
    reject(ctx, "a commit that came to rest on main carries the shard's record", ["record"]);
  }
  if ((shard.landing === null) !== (shard.push_try === null)) {
    reject(ctx, "a landing names the try it came to rest on, and only a landing", ["push_try"]);
  }
  if (shard.push_try !== null && shard.push_try > shard.push_tries) {
    reject(ctx, `try ${shard.push_try} is past the ${shard.push_tries} tries allowed`, ["push_try"]);
  }
  if ((shard.stale_paths.length > 0) !== (shard.landing === "stale")) {
    reject(ctx, "the paths main changed are listed exactly when the shard is stale", ["stale_paths"]);
  }
  if (shard.landing === "stale"
    ? shard.stale_count !== 0 && shard.stale_paths.length !== Math.min(shard.stale_count, MAX_STALE_PATHS_NAMED)
    : shard.stale_count !== 0) {
    reject(ctx, "a stale shard that counts its paths names the first of them, cut at the bound; any other shard counts none", ["stale_count"]);
  }
  const thrown = shard.stopped_because === "listing-failed" || shard.stopped_because === "crashed";
  if ((shard.error !== null) !== thrown) {
    reject(ctx, "an exception's type is named exactly when a listing failed or a crash stopped the shard", ["error"]);
  }
  if (shard.where !== null && shard.error === null) {
    reject(ctx, "a place in the code is named only beside the exception's type", ["where"]);
  }
  if (shard.over_budget && shard.downloaded_bytes === null) {
    reject(ctx, "a shard over its budget says what it downloaded", ["downloaded_bytes"]);
  }
}).meta(GARDENER_EVENT_CONTRACT);

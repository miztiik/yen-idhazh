/** Which requests, responses, errors and log events do the two planted-canary routes exchange? */
import { z } from "zod";
import {
  CanaryStageOutcomeSchema, CountSchema, PositiveCountSchema, RelPathSchema, RunIdSchema, Sha256Schema, SlugSchema, UrlSchema,
} from "@idhazh/common-contracts";
import { MAX_CANARY_LIMIT } from "./declare-canary-selection-knobs";

// A run id carries the UTC day it ran on; the day must be a real calendar day because reads are keyed by it.
const CanaryRunIdSchema = RunIdSchema.refine(runId => z.iso.date().safeParse(runId.slice(0, 10)).success, {
  message: "A run id starts with a real UTC day",
});

const CoverageSchema = z.strictObject({
  pool_size: CountSchema,
  tried: CountSchema,
  untried: CountSchema,
  limit_used: CountSchema,
}).refine(coverage => coverage.tried + coverage.untried === coverage.pool_size, {
  message: "Every pool case is tried or untried",
});

export const GetCanariesRequestSchema = z.strictObject({ run_id: CanaryRunIdSchema });
export type GetCanariesRequest = z.infer<typeof GetCanariesRequestSchema>;

export const GetCanariesResponseSchema = z.strictObject({
  run_id: CanaryRunIdSchema,
  picks: z.array(z.strictObject({ canary_id: SlugSchema, rss_url: UrlSchema })).max(MAX_CANARY_LIMIT),
  coverage: CoverageSchema,
}).refine(response => response.picks.length <= response.coverage.limit_used, {
  message: "A run never picks more than the limit it used",
});
export type GetCanariesResponse = z.infer<typeof GetCanariesResponseSchema>;

export const PersistCanaryResultsRequestSchema = z.strictObject({
  run_id: CanaryRunIdSchema,
  canary_ids: z.array(SlugSchema).min(1).max(MAX_CANARY_LIMIT),
}).refine(request => new Set(request.canary_ids).size === request.canary_ids.length, {
  message: "A canary is persisted once per run",
});
export type PersistCanaryResultsRequest = z.infer<typeof PersistCanaryResultsRequestSchema>;

const OutcomeCountsSchema = z.record(CanaryStageOutcomeSchema, CountSchema);
export type CanaryOutcomeCounts = z.infer<typeof OutcomeCountsSchema>;

export const CanaryResultFileSchema = z.strictObject({
  path: RelPathSchema,
  size_bytes: PositiveCountSchema,
  sha256: Sha256Schema,
});

export const PersistCanaryResultsResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("skipped"),
    reason: z.literal("ledger_not_active"),
    run_id: CanaryRunIdSchema,
    outcomes: OutcomeCountsSchema,
    files: z.tuple([]),
  }),
  z.strictObject({
    status: z.literal("written"),
    run_id: CanaryRunIdSchema,
    outcomes: OutcomeCountsSchema,
    files: z.array(CanaryResultFileSchema).min(1),
  }),
]);
export type PersistCanaryResultsResponse = z.infer<typeof PersistCanaryResultsResponseSchema>;

export const CanaryRouteErrorCodeSchema = z.enum([
  "METHOD_NOT_ALLOWED",
  "INVALID_REQUEST",
  "UNKNOWN_CANARY",
  "CANARY_ADDRESS_UNAVAILABLE",
  "GET_CANARIES_FAILED",
  "PERSIST_CANARY_RESULTS_FAILED",
]);
export type CanaryRouteErrorCode = z.infer<typeof CanaryRouteErrorCodeSchema>;
export const CanaryRouteErrorSchema = z.strictObject({
  code: CanaryRouteErrorCodeSchema,
  error: z.string().min(1),
});

export const CANARIES_PICKED_EVENT = "model_guardrails.canaries_picked";
export const CanariesPickedEventDataSchema = z.strictObject({
  run_id: CanaryRunIdSchema,
  picks: z.array(SlugSchema),
  coverage: CoverageSchema,
  ledger_complete: z.boolean(),
});

export const CANARY_RESULTS_PERSISTED_EVENT = "model_guardrails.canary_results_persisted";
export const CanaryResultsPersistedEventDataSchema = z.strictObject({
  run_id: CanaryRunIdSchema,
  status: z.enum(["written", "skipped"]),
  outcomes: OutcomeCountsSchema,
  files: CountSchema,
});

export const CANARY_ROUTE_FAILED_EVENT = "model_guardrails.canary_route_failed";
export const CanaryRouteFailedEventDataSchema = z.strictObject({
  route: z.enum(["get-canaries", "persist-canary-results"]),
  code: CanaryRouteErrorCodeSchema,
});

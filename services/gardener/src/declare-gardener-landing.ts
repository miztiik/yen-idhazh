/** Which words does the Gardener give for how a delivery to main ended, and what proof must a landing carry? */
import { CommitShaSchema, MAX_STALE_PATHS_NAMED, RelPathSchema, reject } from "@idhazh/common-contracts";
import { z } from "zod";
import { declareGardenerContract } from "./declare-gardener-protocol";

// The eight ways data-delivery's `landCompletedMainBatch` ends, spelt here so a reply keeps its own words if the
// library renames one. `translateDeliveryResult` maps the library's words onto these, and a status the library adds
// is a key missing from that table, so it does not compile.
export const GARDENER_LANDING_WORDS = [
  "landed", "already-on-main", "no-changes", "stale", "lost", "integrity-refused", "refused", "preparation-failure",
] as const;
export const GardenerLandingWordSchema = z.enum(GARDENER_LANDING_WORDS);
export type GardenerLandingWord = z.infer<typeof GardenerLandingWordSchema>;

// The most paths a landing names. A protocol constant: the reply is bounded by this and not by what a delivery
// found, and 20 paths of at most 512 characters, the longest a `RelPath` can be, leave the reply well inside
// `max_response_bytes`. The count beside them says how many there were. It is the bound of the shard's last event
// too, which names the same paths, so the two cannot disagree.
export const MAX_LANDING_PATHS_NAMED = MAX_STALE_PATHS_NAMED;

// What a delivery proves about itself, kept as data-delivery states it: a push names its candidate and the parent it
// was built on together, a candidate was pushed at least once and only a pushed one is named, and a delivery that
// landed names the candidate and the tip that holds it. The paths are the first ones, cut at the bound, of the count.
export const GardenerLandingSchema = z.strictObject({
  outcome: GardenerLandingWordSchema.describe("How the delivery ended."),
  candidate: CommitShaSchema.nullable().describe("The commit the last push carried. Null when nothing was pushed."),
  base: CommitShaSchema.nullable().describe("The tip of main that commit was built on, and its only parent. Null when nothing was pushed."),
  observed_tip: CommitShaSchema.nullable().describe("The tip of main the delivery last read. Null when it read none."),
  push_count: z.int().min(0).describe("How many pushes the delivery made."),
  refusal_paths: z.array(RelPathSchema).max(MAX_LANDING_PATHS_NAMED)
    .describe("The paths the delivery named when it refused, or found main had changed them: the first of them, at most 20."),
  refusal_count: z.int().min(0).describe("How many paths the delivery named, which is more than `refusal_paths` holds when the list was cut."),
}).superRefine((landing, ctx) => {
  if ((landing.candidate === null) !== (landing.base === null)) {
    reject(ctx, "a push names its candidate and the parent it was built on together", ["base"]);
  }
  if ((landing.candidate === null) !== (landing.push_count === 0)) {
    reject(ctx, "a candidate is named exactly when it was pushed at least once", ["push_count"]);
  }
  if (landing.outcome === "landed" && (landing.candidate === null || landing.observed_tip === null)) {
    reject(ctx, "a delivery that landed names its candidate and the tip that holds it", ["candidate"]);
  }
  if (landing.refusal_paths.length !== Math.min(landing.refusal_count, MAX_LANDING_PATHS_NAMED)) {
    reject(ctx, "the paths named are the first of the count, cut at the bound", ["refusal_count"]);
  }
}).meta(declareGardenerContract("Declare how a delivery to main ended."));
export type GardenerLanding = z.infer<typeof GardenerLandingSchema>;

// Why a landing is a defect and not an ending. Closed words, so no text of git or of another package reaches a reply.
export const GARDENER_LANDING_ERROR_REASONS = [
  "path-outside-grammar", "result-breaks-contract", "preparation-failed", "nothing-to-land",
] as const;
export type GardenerLandingErrorReason = (typeof GARDENER_LANDING_ERROR_REASONS)[number];

const REASON_SENTENCES = {
  "path-outside-grammar": "a path the delivery named is outside the repository path grammar",
  "result-breaks-contract": "the delivery's result breaks the landing contract",
  "preparation-failed": "git could not prepare the completed work for delivery",
  "nothing-to-land": "the delivery found nothing to land, and a shard always writes its record",
} as const satisfies Record<GardenerLandingErrorReason, string>;

/** A landing that a shard cannot report as an ending: a defect in the delivery or in what was handed to it. The sentence is fixed for its reason. */
export class GardenerLandingError extends Error {
  constructor(readonly reason: GardenerLandingErrorReason) {
    super(REASON_SENTENCES[reason]);
    this.name = "GardenerLandingError";
  }
}

/** What may the append job ask the Gardener to publish, what does the reply carry, and where does the job keep its files? */
import { CommitShaSchema, RelPathSchema, reject } from "@idhazh/common-contracts";
import { z } from "zod";
import { GardenerLandingSchema, GardenerLandingWordSchema, MAX_LANDING_PATHS_NAMED } from "./declare-gardener-landing";
import { declareGardenerContract, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { CONTROL_JOBS, CONTROL_OPERATIONS_OF } from "./name-control-evidence";

// Where the job keeps its files, as places in the repository's layout and not tunables: the folder under the checkout that is
// the role's private directory, the folder the workflow downloads the uploaded artifacts into, and the folder the files are
// staged in for the delivery. A request names none of them, so nothing it says can pick a file.
export const PUBLISH_DIRECTORY = "backend/var/gardener/publish";
export const INCOMING_FOLDER = "incoming";
export const STAGE_FOLDER = "stage";

// The most files one append lands: the opening of every control runner and a reading for each operation it times. A bound the
// closed list of runners makes, so it follows them when one is added.
const MAX_EVIDENCE_FILES = CONTROL_JOBS.reduce((count, job) => count + 1 + CONTROL_OPERATIONS_OF[job].length, 0);

const AttemptSchema = z.int().min(1).nullable();

// Both keys are required, so a runner left out is a refused request and not a runner that uploaded nothing: null says it uploaded none.
export const PublishGardenerFingerprintsRequestSchema = z.strictObject({
  plan_attempt: AttemptSchema.describe("The attempt of this run in which the plan job uploaded its control evidence, or null when it uploaded none."),
  history_attempt: AttemptSchema.describe("The attempt of this run in which the history job uploaded its control evidence, or null when it uploaded none."),
}).meta(declareGardenerContract("Declare the publish command."));
export type PublishGardenerFingerprintsRequest = z.infer<typeof PublishGardenerFingerprintsRequestSchema>;

// The delivery's own proof, in the words of the landing: the same rule `GardenerLandingSchema` holds a landing to, so it is stated once.
export const PublishGardenerFingerprintsResultSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("published"),
  landing: GardenerLandingWordSchema.describe("How the delivery to main ended."),
  candidate: CommitShaSchema.nullable().describe("The commit the last push carried. Null when nothing was pushed."),
  base: CommitShaSchema.nullable().describe("The tip of main that commit was built on, and its only parent. Null when nothing was pushed."),
  observed_tip: CommitShaSchema.nullable().describe("The tip of main the delivery last read. Null when it read none."),
  push_count: z.int().min(0).describe("How many pushes the delivery made."),
  refusal_paths: z.array(RelPathSchema).max(MAX_LANDING_PATHS_NAMED).describe("The paths the delivery named when it refused."),
  evidence_files: z.array(RelPathSchema).max(MAX_EVIDENCE_FILES).describe("The files the append asked the delivery to land, in the order it asked."),
}).superRefine((reply, context) => {
  const proof = GardenerLandingSchema.safeParse({
    outcome: reply.landing, candidate: reply.candidate, base: reply.base, observed_tip: reply.observed_tip,
    push_count: reply.push_count, refusal_paths: reply.refusal_paths, refusal_count: reply.refusal_paths.length,
  });
  if (!proof.success) reject(context, "the landing breaks the delivery's proof rule", ["landing"]);
}).meta(declareGardenerContract("Declare the publish reply."));
export type PublishGardenerFingerprintsResult = z.infer<typeof PublishGardenerFingerprintsResultSchema>;

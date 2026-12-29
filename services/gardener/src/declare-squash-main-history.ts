/** What does the history job send to rewrite history, and what does the reply say happened? */
import { z } from "zod";
import { MainHistorySquashResultSchema } from "./declare-main-history-squash-result";
import { declareGardenerContract, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { GIT_SUBCOMMANDS } from "./run-history-git";

// Nothing arrives from the caller: the data root, the day and the control run are the startup's.
export const SquashMainHistoryRequestSchema = z.strictObject({})
  .meta(declareGardenerContract("Declare the history rewrite command.",
    "The history job asks its own service to run the one force-push."));

// A git command ended with a code the rewrite cannot go on from. Git's own words go to the diagnostics file only.
const GitFailedSchema = z.strictObject({
  status: z.literal("git-failed"),
  command: z.enum(GIT_SUBCOMMANDS).describe("The git subcommand that failed, one of the closed list the rewrite runs."),
  exit_code: z.int(),
});

const RewriteOutcomeSchema = z.union([MainHistorySquashResultSchema, GitFailedSchema]);
export type RewriteOutcome = z.infer<typeof RewriteOutcomeSchema>;

// The outcome is nested, so its own `refused` status is never read as a refusal of the request.
export const SquashMainHistoryResultSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("ran"),
  result: RewriteOutcomeSchema,
}).meta(declareGardenerContract("Declare the history rewrite's reply.",
  "The owner turns each outcome into one line and an exit status."));
export type SquashMainHistoryResult = z.infer<typeof SquashMainHistoryResultSchema>;

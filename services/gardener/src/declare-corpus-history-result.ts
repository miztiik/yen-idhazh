/** What does one run of the corpus history rewrite report: how it ended, and the commits that prove it? */
import { CommitShaSchema, ErrorTypeSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { GIT_ISO_DATE } from "./format-git-instant";

export const CORPUS_HISTORY_RESULT_VERSION = "2026-12-22" as const;

// Why a run would not rewrite or record. Every word is ours: none is text a repository or a file held.
export const HistoryRefusalSchema = z.enum([
  "task-not-active",
  "head-detached",
  "wrong-branch",
  "dirty-tree",
  "boundary-unresolved",
  "replay-refused",
  "tip-tree-moved",
  "record-failed",
  "record-wrote-unowned-path",
]);
export type HistoryRefusal = z.infer<typeof HistoryRefusalSchema>;

const pushes = z.int().min(0).describe("Push commands this run issued, the refused ones included.");

const RewrittenSchema = z.strictObject({
  status: z.literal("rewritten"),
  tip_before: CommitShaSchema.describe("The commit main held when the pushed pass began, which is the lease the push carried."),
  tip: CommitShaSchema.describe("The commit origin's main now holds."),
  root: CommitShaSchema.describe("The new root commit, which holds the boundary's complete tree."),
  collapsed_commits: z.int().min(2).describe("The commits the new root replaced."),
  pushes: pushes.min(1),
});

const RecordedWithoutRewriteSchema = z.strictObject({
  status: z.literal("recorded-without-rewrite"),
  tip_before: CommitShaSchema.describe("The commit main held when the pushed pass began."),
  tip: CommitShaSchema.describe("The commit origin's main now holds."),
  pushes: pushes.min(1),
});

const PushesExhaustedSchema = z.strictObject({
  status: z.literal("pushes-exhausted"),
  tip_read: CommitShaSchema.describe("The commit the last pass read and rewrote from."),
  tip_now: CommitShaSchema.describe("The commit origin's main held when the last push was refused."),
  pushes: pushes.min(1),
});

const DryRunSchema = z.strictObject({
  status: z.literal("dry-run"),
  would_collapse: z.strictObject({
    boundary: CommitShaSchema,
    commits: z.int().min(2),
    authored: z.string().regex(GIT_ISO_DATE).describe("The boundary's author date, which the new root would carry."),
  }).nullable().describe("What a live run would collapse, or null when nothing is old enough."),
});

const RefusedSchema = z.strictObject({
  status: z.literal("refused"),
  reason: HistoryRefusalSchema,
  pushes,
  commit: CommitShaSchema.nullable().describe("The original commit a replay could not recreate, for `replay-refused`; null otherwise."),
  error_type: ErrorTypeSchema.nullable().describe("The type of the exception the recorder threw, for `record-failed`; null otherwise."),
}).superRefine((refusal, ctx) => {
  if (refusal.commit !== null && refusal.reason !== "replay-refused") {
    ctx.addIssue({ code: "custom", path: ["commit"], message: "only a replay refusal names a commit" });
  }
  if ((refusal.error_type !== null) !== (refusal.reason === "record-failed")) {
    ctx.addIssue({ code: "custom", path: ["error_type"], message: "a record failure names the exception type, and nothing else does" });
  }
});

// One of five ways the run ended. The first three are the Python program's exit codes 0 and 1, and `refused` is
// its exit code 2; a dry run is its exit code 0 with nothing written. A git command that failed is not a
// result: it throws.
export const CorpusHistoryResultSchema = z.discriminatedUnion("status", [
  RewrittenSchema, RecordedWithoutRewriteSchema, PushesExhaustedSchema, DryRunSchema, RefusedSchema,
]).meta({
  version: CORPUS_HISTORY_RESULT_VERSION,
  readCompatibility: "current_only; the process that writes a result and the one that reads it are one run at one commit",
  changelog: [
    {
      version: CORPUS_HISTORY_RESULT_VERSION,
      change: "Drop identity-unusable: an unusable identity is a declaration refusal.",
      why: "The refusal now names the identity file and the rule it broke.",
    },
    { version: "2026-12-21", change: "Declare the native corpus history rewrite result." },
  ],
});
export type CorpusHistoryResult = z.infer<typeof CorpusHistoryResultSchema>;

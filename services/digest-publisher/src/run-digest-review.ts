/** Run the optional review utility with its own bounded task evidence, never as a publication gate. */
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { AccountingDaySchema, CommitShaSchema, createRootContext } from "@idhazh/common-contracts";
import { recordEventLine, writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { buildDigestReview } from "./build-digest-review";
import { parseDigestIntakeSettings } from "./read-digest-intake-settings";
import { withPublisherPerformance } from "./record-publisher-performance";
import { resolvePublisherWorkspace } from "./resolve-publisher-workspace";

const positiveDecimal = z.string().regex(/^[1-9][0-9]*$/);
const count = positiveDecimal.transform(Number).pipe(z.int().positive());
export const DigestReviewSettingsSchema = z.strictObject({
  version: z.literal("2026-12-20"),
  budget_bytes: z.int().positive(),
  operation_timeout_ms: z.int().positive().max(2 ** 31 - 1),
}).meta({
  version: "2026-12-20",
  readCompatibility: "Current review command configuration; the review artifact keeps its own format.",
  changelog: [{ version: "2026-12-20", change: "Bound the optional review artifact's bytes and task time." }],
});

async function runDigestReview(signal: AbortSignal) {
  const root = await realpath(process.cwd());
  const { values } = parseArgs({ options: {
    date: { type: "string" }, workspace: { type: "string" }, "dispatch-count": { type: "string" },
  } });
  const date = AccountingDaySchema.parse(values.date);
  const settings = DigestReviewSettingsSchema.parse(await Bun.file(join(root, "config", "digest-review.json")).json());
  const limits = parseDigestIntakeSettings(await Bun.file(join(root, "config", "digest-publisher-intake.json")).json()).work;
  const base = { root, date, budgetBytes: settings.budget_bytes, limits };
  const taskSignal = () => AbortSignal.any([signal, AbortSignal.timeout(settings.operation_timeout_ms)]);
  if (values.workspace === undefined && values["dispatch-count"] === undefined) {
    return buildDigestReview({ ...base, signal: taskSignal() });
  }
  if (process.env.GITHUB_JOB !== "assemble") throw new Error("Scheduled review requires the assemble job");
  const workspace = z.string().min(1).parse(values.workspace);
  const dispatchCount = count.parse(values["dispatch-count"]);
  const revision = CommitShaSchema.parse(process.env.GITHUB_SHA);
  const run = {
    run_id: positiveDecimal.parse(process.env.GITHUB_RUN_ID), attempt: count.parse(process.env.GITHUB_RUN_ATTEMPT),
    started_at: new Date().toISOString(), context: createRootContext(),
  };
  const directory = join(await resolvePublisherWorkspace(root, workspace), "review-task");
  await mkdir(directory, { mode: 0o700 });
  return withPublisherPerformance({
    root, directory, run, revision, job: "assemble", signal, allowWrites: true, captureOpening: false,
  }, performance => performance.measure("review-digest-day", () => buildDigestReview({
    ...base, current: { workspace, dispatchCount }, signal: taskSignal(),
  })));
}

if (import.meta.main) {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    const { date, census, budget_bytes, bytes_written } = await runDigestReview(stop.signal);
    process.stdout.write(`${recordEventLine({ event: "digest_review_completed", date, census, budget_bytes, bytes_written })}\n`);
    if (census.some(({ seen, kept }) => kept < seen)) writeLogLine("::warning title=Digest review::The review artifact was capped.");
  } catch (error) {
    const outcome = stop.signal.aborted || (error instanceof DOMException && error.name === "TimeoutError")
      ? "cancelled" : "error";
    writeEventLine({ event: "digest_review_unavailable", outcome });
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

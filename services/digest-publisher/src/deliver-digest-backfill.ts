/** How does an operator repair retain its exact bytes if main advances? */
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  calculatePushBackoffMs, commitPreparedBatch, PreparedBatchDeliveryError,
  type PushRetry, type SafePersistDataCommitter,
} from "@idhazh/data-delivery";
import { checkDigestDay } from "../../../tools/check-publication/src/check-digest-day";
import { checkControl, type PublisherBaseControl, type PublisherBaseLimits } from "./publisher-base-git";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { stageBackfillWrites } from "./stage-digest-backfill";

export async function checkBackfillDays(input: {
  repository: string;
  configRoot: string;
  publicRoot: string;
  dates: readonly string[];
  maxFileBytes: number;
  control: PublisherBaseControl;
}) {
  for (const date of input.dates) {
    const result = await checkDigestDay({
      repositoryRoot: input.repository, configRoot: input.configRoot, digestRoot: join(input.publicRoot, "digest"),
      date, maxFileBytes: input.maxFileBytes, control: input.control,
    });
    if (result.status !== "valid") {
      throw new Error(`Backfill publication check ${result.status}: ${result.faults.join("; ")}`);
    }
  }
}

export async function deliverDigestBackfill(input: {
  repository: string;
  configRoot: string;
  scratchParent: string;
  limits: PublisherBaseLimits;
  retry: PushRetry;
  budgetMs: number;
  committer: SafePersistDataCommitter;
  dates: readonly string[];
  draft: Parameters<typeof stageBackfillWrites>[0]["draft"];
  signal: AbortSignal;
}) {
  const { repository, scratchParent, limits, dates, signal, draft } = input;
  const control = { deadline: performance.now() + input.budgetMs, signal };
  for (let moves = 0;;) {
    const snapshot = await PublisherBaseSnapshot.create({ repository, scratchParent, control, limits });
    let moved: PreparedBatchDeliveryError;
    try {
      const candidate = await stageBackfillWrites({ snapshot, dates, draft, signal });
      await checkBackfillDays({
        repository, configRoot: input.configRoot, publicRoot: candidate.publicRoot, dates, maxFileBytes: limits.maxFileBytes,
        control,
      });
      const batch = await snapshot.prepare({ writes: candidate.writes, deletions: [], permissions: candidate.permissions });
      return await commitPreparedBatch({
        repository, sourceRoot: snapshot.outputRoot, permittedPaths: candidate.permissions.replace,
        batch, committer: input.committer, message: "backfill: re-encode the closed days",
        remainingDeadlineSeconds: checkControl(control) / 1000,
      }, { signal });
    } catch (error) {
      if (!(error instanceof PreparedBatchDeliveryError) || error.code !== "base_moved") throw error;
      moved = error;
    } finally {
      await snapshot.dispose();
    }
    const backoff = calculatePushBackoffMs(input.retry, ++moves);
    if (backoff >= checkControl(control)) throw moved;
    await sleep(backoff, undefined, { signal });
  }
}

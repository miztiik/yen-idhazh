/** Land exact completed work on fresh main without reopening producer work. */
import { calculateConfirmationDeadline } from "./calculate-confirmation-deadline";
import { calculatePushBackoffMs } from "./calculate-push-backoff";
import { MainDeliveryInputSchema, mainOperations } from "./main-delivery-contract";
import type { MainDeliveryResult } from "./main-delivery-contract";
import { DELIVERY_FILE_MODE } from "./safe-persist-data-contract";
import type { PreparedBatchOperation } from "./safe-persist-data-contract";
import {
  PreparedBatchDeliveryError,
  SafePersistDataError,
  commitInspectedPreparedBatch,
  inspectCompletedMain,
  matchesBaseline,
  operationMatchesTip,
  observeCompletedPush,
  remainingTimeout,
} from "./safe-persist-data";
import type { PreparedMainPush } from "./safe-persist-data";

export async function landCompletedMainBatch(
  raw: unknown,
  roots: { repository: string; sourceRoot: string },
): Promise<MainDeliveryResult> {
  let lastPush: { candidate: string; base: string } | undefined;
  let observedTip: string | null = null;
  let pushCount = 0;
  const result = (status: MainDeliveryResult["status"], detail = "", paths: readonly string[] = []): MainDeliveryResult => ({
    status,
    candidate: lastPush?.candidate ?? null,
    base: lastPush?.base ?? null,
    observed_tip: observedTip,
    push_count: pushCount,
    refusal_paths: [...paths],
    prepared: false,
    detail,
  });
  const preparationFailure = (error: unknown): MainDeliveryResult =>
    (error instanceof SafePersistDataError || error instanceof PreparedBatchDeliveryError) && error.code === "integrity-refused"
      ? result("integrity-refused", error.message, error.paths)
      : result("preparation-failure", "Git could not prepare the completed batch");

  const parsed = MainDeliveryInputSchema.safeParse(raw);
  if (!parsed.success) return result("integrity-refused", "Invalid completed batch or publication authority");
  const { authority, request } = parsed.data;
  const operations = mainOperations(request);
  if (operations.length === 0) return result("no-changes");

  const { retry, task_key, max_pushes } = authority;
  const seconds = Object.hasOwn(retry.deadline_seconds, task_key)
    ? retry.deadline_seconds[task_key]! : retry.deadline_seconds.default!;
  const deadline = performance.now() + seconds * 1000;
  const addBaselines = new Map(request.writes.filter(write => write.immutable).map(write => [write.path, write.baseline]));
  while (performance.now() < deadline && (max_pushes === undefined || pushCount < max_pushes)) {
    const attempt: PreparedMainPush = { candidate: null, pushCount: 0 };
    try {
      const inspected = await inspectCompletedMain(
        roots, request.source_tip, operations, addBaselines, deadline,
      );
      observedTip = inspected.base;
      const matches = (operation: PreparedBatchOperation) => operationMatchesTip(operation, inspected.entries, inspected.blobs);
      if (operations.every(matches)) return result("already-on-main");
      const pending: PreparedBatchOperation[] = [];
      const stale: string[] = [];
      for (const operation of operations) {
        const current = inspected.entries.get(operation.path);
        if (current !== undefined && (current.mode !== DELIVERY_FILE_MODE || current.type !== "blob")) {
          return result("integrity-refused", operation.kind === "delete"
            ? "deletion target mode changed" : "target mode is not a plain data file", [operation.path]);
        }
        if (operation.kind === "add") {
          if (matches(operation)) continue;
          if (current !== undefined) {
            return result("integrity-refused", "immutable identity already contains different bytes", [operation.path]);
          }
        } else if (!matchesBaseline(current, operation.baseline)) {
          stale.push(operation.path);
        }
        pending.push(operation);
      }
      if (stale.length) return result("stale", "Completed operations no longer match their original baselines", stale.sort());
      if ("unavailable" in authority.committer) {
        return result("preparation-failure", authority.committer.unavailable);
      }
      try {
        await commitInspectedPreparedBatch({
          repository: roots.repository,
          sourceRoot: roots.sourceRoot,
          batch: { base_commit: inspected.base, operations: pending },
          permittedPaths: [...new Set([...authority.write_permissions, ...authority.delete_permissions])],
          message: request.message,
          committer: authority.committer,
          remainingDeadlineSeconds: remainingTimeout(deadline) / 1000,
        }, inspected, operations, attempt, deadline, retry);
      } catch (error) {
        if (attempt.pushCount === 0) return preparationFailure(error);
      }
      if (attempt.candidate === null || attempt.pushCount === 0) {
        return result("preparation-failure", "Prepared transaction did not attempt the candidate");
      }
      lastPush = { candidate: attempt.candidate, base: inspected.base };
      pushCount += attempt.pushCount;
      let proof = attempt.confirmation;
      const verificationFailed = proof === undefined;
      if (proof === undefined) {
        try {
          proof = await observeCompletedPush(
            inspected, attempt.candidate, operations, calculateConfirmationDeadline(retry, deadline),
          );
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          observedTip = attempt.observedTip ?? null;
          return result("refused", "Git push outcome could not be confirmed; no second push attempted");
        }
      }
      observedTip = proof.tip;
      if (proof.effectsVisible && proof.candidateVisible) return result("landed");
      if (proof.candidateVisible || attempt.disposition === "accepted") {
        return result("lost", "Accepted candidate or its completed operations are no longer visible");
      }
      if (attempt.disposition === "rejected" && proof.effectsVisible) return result("already-on-main");
      if (verificationFailed || attempt.disposition !== "rejected") {
        return result("refused", "Git push outcome could not be confirmed; no second push attempted");
      }
    } catch (error) {
      if (attempt.pushCount > 0) throw error;
      return preparationFailure(error);
    }
    if (max_pushes !== undefined && pushCount >= max_pushes) break;
    const backoff = calculatePushBackoffMs(retry, pushCount) * (0.5 + Math.random());
    if (performance.now() + backoff >= deadline) break;
    await Bun.sleep(backoff);
  }
  if (lastPush === undefined) return result("preparation-failure", "Git preparation deadline exhausted");
  return observedTip !== lastPush.base
    ? result("lost", "Main moved before the candidate landed and no retry remains")
    : result("refused", "Git rejected the candidate and no retry remains");
}

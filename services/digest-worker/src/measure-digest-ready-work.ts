/** Time admitted digest work and count only finalized, non-abandoned items. */
import { TaskPerformanceMeasurementSchema } from "@idhazh/common-contracts";
import { startTaskTimer } from "../../task-performance/src/start-task-timer";

export async function measureDigestReadyWork<T>(input: {
  signal: AbortSignal;
  execute: (finalized: () => void) => Promise<T>;
}) {
  input.signal.throwIfAborted();
  const finish = startTaskTimer();
  let completedCount = 0;
  let active = true;
  let result: T | undefined;
  let failure: { cause: unknown } | undefined;
  try {
    result = await input.execute(() => {
      if (!active) throw new Error("Digest ready-work window is closed");
      if (!Number.isSafeInteger(completedCount + 1)) throw new Error("Digest finalized item count overflow");
      completedCount += 1;
    });
  } catch (cause) {
    failure = { cause };
  }
  active = false;
  const timing = finish();
  const measurement = TaskPerformanceMeasurementSchema.parse({
    task_kind: "workflow-task",
    outcome: input.signal.aborted ? "cancelled" : failure === undefined ? "success" : "error",
    ...timing, work_window: "ready-work", completed_count: completedCount,
  });
  return { result, failure, measurement };
}

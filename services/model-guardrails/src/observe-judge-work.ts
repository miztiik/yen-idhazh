/** Report the lifetime of a judge batch or one of its native HTTP exchanges. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createChildContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import { createJudgeProgress } from "./declare-judge-progress";
import type { JudgeExecution, JudgeProgress, JudgeProgressEvent } from "./declare-judge-progress";
import type { GuardrailsModelClient } from "./read-bound-guardrails-model";

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
const HeartbeatConfigSchema = z.object({
  logging: z.object({
    waiting_heartbeat_seconds: z.int().nonnegative().max(Math.floor(MAX_TIMER_DELAY_MS / 1000)),
  }),
});

export async function readJudgeHeartbeatMs(configRoot: string): Promise<number> {
  const config = HeartbeatConfigSchema.parse(JSON.parse(await readFile(join(configRoot, "idhazh.json"), "utf8")));
  return config.logging.waiting_heartbeat_seconds * 1000;
}

export type JudgeDiagnosticSettings = {
  heartbeatMs: number;
  emit: (event: JudgeProgressEvent) => void;
  getSlotStatus?: NonNullable<GuardrailsModelClient["slots"]>;
};
export type JudgeObservation = JudgeExecution & {
  settings: JudgeDiagnosticSettings;
  context: OperationMetadata;
};
type JudgeWork = { step: "batch" } | {
  step: "apply-template" | "completions";
  case: NonNullable<JudgeProgress["case"]>;
  slots?: GuardrailsModelClient["slots"];
};

export async function observeJudgeWork<T>(
  observation: JudgeObservation | undefined,
  work: JudgeWork,
  signal: AbortSignal | undefined,
  execute: () => Promise<T>,
  exchange: {
    input?: JudgeProgress["input"];
    output?: (result: T) => JudgeProgress["output"];
    failedOutput?: JudgeProgress["output"];
    onSuccess?: (result: T) => "success" | "skipped";
  } = {},
): Promise<T> {
  if (!observation) return execute();
  const { context: batchContext, run_id, attempt, settings } = observation;
  const context = work.step === "batch" ? batchContext : createChildContext(batchContext);
  const { heartbeatMs, emit, getSlotStatus } = settings;
  const started = performance.now();
  function record(
    phase: JudgeProgress["phase"],
    outcome: JudgeProgress["outcome"] = null,
    slot: JudgeProgress["model_slot"] = null,
    payload: Pick<JudgeProgress, "input" | "output"> = {},
  ) {
    emit(createJudgeProgress(context, {
      run_id, attempt, step: work.step,
      case: work.step === "batch" ? null : work.case, phase, outcome,
      elapsed_ms: Math.round(performance.now() - started), model_slot: slot,
      ...payload,
    }));
  }

  record("started", null, null, exchange.input === undefined ? {} : { input: exchange.input });
  const ended = new AbortController();
  const probeSignal = signal ? AbortSignal.any([signal, ended.signal]) : ended.signal;
  const readSlot = work.step === "batch" ? undefined : getSlotStatus ?? work.slots;
  let sampling = false;
  const timer = work.step !== "batch" && heartbeatMs > 0 ? setInterval(async () => {
    if (sampling || probeSignal.aborted) return;
    sampling = true;
    try {
      const deadline = AbortSignal.any([probeSignal, AbortSignal.timeout(Math.max(1, Math.floor(heartbeatMs / 2)))]);
      const slot = work.step === "completions" && readSlot !== undefined
        ? await readSlot(deadline).catch(() => null) : null;
      if (!probeSignal.aborted) record("waiting", null, slot);
    } finally {
      sampling = false;
    }
  }, heartbeatMs) : undefined;
  let outcome: JudgeProgress["outcome"] = "failed";
  let output = exchange.failedOutput;
  try {
    const result = await execute();
    output = exchange.output?.(result);
    outcome = exchange.onSuccess?.(result) ?? "success";
    return result;
  } catch (error) {
    if (signal?.aborted) outcome = "cancelled";
    else if (error instanceof DOMException && error.name === "TimeoutError"
      || error instanceof ServingApiError && error.code === "MODEL_TIMED_OUT") outcome = "timed_out";
    throw error;
  } finally {
    clearInterval(timer);
    ended.abort();
    record("finished", outcome, null, output === undefined ? {} : { output });
  }
}

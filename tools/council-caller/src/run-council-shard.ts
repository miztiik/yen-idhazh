/** Dispatch one admitted Council cell to its compiled, owned scoring service. */
import { isDeepStrictEqual } from "node:util";
import { SelectedModelSchema } from "@idhazh/common-contracts";
import type { CouncilCell, PreparedCellStartup, PreparedCosts } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ServingTaskClient } from "@idhazh/llama-serving/admitted-task";
import { verifySimilarityOutput } from "@idhazh/content-similarity-judge/audit";
import { SimilarityStartupSchema } from "@idhazh/content-similarity-judge/contracts";
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import {
  COUNCIL_DIRECTORY, CouncilFileMismatch, councilHostUptimeMs, councilShardSlots, PreparedWorkRefused,
  readCouncilBytesWithProof,
} from "@idhazh/serve-pipeline-apis/council-files";
import { readDeliveredCouncilReadyReceipt } from "./council-integrity-admission";
import { councilJudgeInventory, councilProcessPins } from "./council-process-inventory";
import { CouncilIntegrityMismatch, councilIntegrityDiagnostic, writeCouncilIntegrityRefusal } from "./council-integrity-refusal";
import { loadCouncilCell } from "./load-council-cell";
import { requireCouncilPlannerDownload } from "./locate-council-downloads";
import { measureCouncilJudge } from "./record-council-judge-task";
import type { ReadyCouncilWorker } from "./record-council-judge-task";
import { requestGuardrailsWorker } from "./request-guardrails-worker";
import { requestSimilarityWorker } from "./request-similarity-worker";
import { verifyCouncilSelection } from "./verify-council-selection";
import { appendShardEvents, exportPreparedShard, exportVerifiedShard, utcStamp, writeFailedShard } from "./write-council-shard-bundle";
import type { ShardExit, ShardExport } from "./write-council-shard-bundle";

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
    ? error.constructor.name : "CouncilWorkerFailed";
}

function mismatch(error: unknown, cause: "ready-receipt-bytes" | "prepared-input-bytes" | "worker-output-bytes") {
  return error instanceof CouncilFileMismatch
    ? new CouncilIntegrityMismatch({ cause, expected: error.expected, observed: error.observed }) : error;
}

export async function runCouncilShard(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; request?: typeof requestGuardrailsWorker;
  cancellation?: AbortSignal;
  serving?: Pick<ServingTaskClient, "binding"> & { client: Pick<ServingTaskClient["client"], "readiness"> };
}): Promise<number> {
  const { root, env, signal, serving } = input;
  const cancellation = input.cancellation ?? signal;
  const timing = { started: performance.now(), startedAt: utcStamp() };
  const uptimeStartMs = councilHostUptimeMs();
  let cell: CouncilCell | undefined;
  let trial = false;
  let attempted = false;
  let preparationSha256: string | undefined;
  let exported: ShardExport | undefined;
  let failed: ShardExit | undefined;
  const assertModelOwnership = async () => {
    if (serving === undefined) throw new PreparedWorkRefused("Council work requires a serving lease");
    const live = await serving.client.readiness();
    const { model_observation: observation, llama_cpp_release: release } = serving.binding;
    if (live.model_id !== observation.model_id || live.preset_sha256 !== observation.preset_sha256
      || live.weights_sha256 !== observation.files[0].content_id.digest || live.runtime_build !== release.build) {
      throw new PreparedWorkRefused("Council serving lease does not identify the verified model");
    }
    return live;
  };

  async function fileFailure(error: unknown): Promise<ShardExit> {
    const code = attempted ? 1 : 2;
    failed = code;
    const witness = error instanceof CouncilIntegrityMismatch && cell !== undefined && preparationSha256 !== undefined
      && !signal.aborted ? { root, cell, trial, preparationSha256, evidence: error.evidence } : undefined;
    const errorType = witness === undefined ? errorName(error) : councilIntegrityDiagnostic(witness);
    try {
      if (attempted && cell !== undefined) {
        if (witness === undefined) await writeFailedShard(root, cell, trial, timing);
        await appendShardEvents({ root, cell, code, outcome: "failed", error: errorType });
      } else {
        await appendShardEvents({ root, ...(cell === undefined ? {} : { cell }), code, error: errorType });
      }
      if (witness !== undefined) {
        await writeCouncilIntegrityRefusal(witness);
        if (attempted) await writeFailedShard(root, witness.cell, trial, timing);
      }
    } catch (filingError) {
      writeEventLine({ event: "council_shard_filing_failed", error: errorName(filingError) });
    }
    return code;
  }

  function useReadyWorker<Reply extends PreparedCosts>(
    startup: PreparedCellStartup, worker: ReadyCouncilWorker<Reply>, checkPrepared: () => Promise<unknown>,
    exportReply: (reply: Reply, workSignal: AbortSignal) => Promise<ShardExport>,
    pins: Awaited<ReturnType<typeof councilProcessPins>>, role: "similarity-api" | "guardrails-api",
  ) {
    const workSignal = worker.signal;
    return measureCouncilJudge({
      root, env, startup, pid: worker.pid, signal: workSignal,
      ...(pins === undefined ? {} : { owned: councilJudgeInventory(pins, role, worker.pid, serving?.binding.model_process) }),
      execute: async progress => {
        try {
          workSignal.throwIfAborted();
          await assertModelOwnership();
          attempted = true;
          const reply = await worker.request().catch(async error => {
            if (error instanceof PreparedWorkRefused && !workSignal.aborted) attempted = false;
            if (!(error instanceof CouncilIntegrityMismatch) && !workSignal.aborted) await checkPrepared();
            throw error;
          });
          progress.costs = reply;
          workSignal.throwIfAborted();
          exported = await exportReply(reply, workSignal);
          progress.completedCount = exported.completedCount;
          progress.outcome = reply.outcome === "stopped_on_deadline" ? "cancelled" : "success";
          return { code: exported.code, outcome: reply.outcome };
        } catch (error) {
          if (attempted) {
            const cancelled = cancellation.aborted || (!workSignal.aborted
              && error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name));
            progress.outcome = cancelled ? "cancelled" : "error";
          }
          await fileFailure(error);
          throw error;
        }
      },
    });
  }

  try {
    const admitted = await loadCouncilCell(root, env);
    cell = admitted.cell;
    trial = admitted.judge.status === "paused";
    const slots = councilShardSlots(cell, trial);
    if (env.COUNCIL_EVENT_FILE !== undefined && env.COUNCIL_EVENT_FILE !== `${slots.bundle}/${slots.event}`) {
      throw new PreparedWorkRefused("Council event file does not match this cell");
    }
    signal.throwIfAborted();
    if (admitted.model === null || serving === undefined
      || !isDeepStrictEqual(admitted.model.observation, serving.binding.model_observation)) {
      throw new PreparedWorkRefused("The compiled worker requires the draw's exact observed model lease");
    }
    const deadline_uptime_ms = uptimeStartMs + admitted.budgetMs;
    const planner = await requireCouncilPlannerDownload(root, admitted.selection);
    await verifyCouncilSelection(root, planner, admitted.selection);
    const original = await readDeliveredCouncilReadyReceipt(root, planner, cell, trial);
    preparationSha256 = original.preparedBytes.sha256;
    const { weights_sha256 } = await assertModelOwnership();
    const model = SelectedModelSchema.parse({ ...admitted.model.selected, weights_sha256 });
    const checkReceipt = () => readCouncilBytesWithProof(root,
      `${COUNCIL_DIRECTORY}/${slots.invocation}/${slots.receipt}`, original.preparedBytes)
      .catch(error => { throw mismatch(error, "ready-receipt-bytes"); });
    const pins = await councilProcessPins(root, env);
    if (admitted.worker === "similarity-api") {
      const checkPrepared = async () => {
        await checkReceipt();
        return readPreparedPairs(root, admitted.cell, trial, original.preparedBytes.sha256)
          .catch(error => { throw mismatch(error, "prepared-input-bytes"); });
      };
      await checkPrepared();
      const startup = SimilarityStartupSchema.parse({
        identity: { ...cell, preparation_sha256: preparationSha256 }, trial, model, deadline_uptime_ms,
      });
      const { code, outcome } = await requestSimilarityWorker({
        root, prepared: startup, signal, servingBinding: serving.binding,
        use: worker => useReadyWorker(startup, worker, checkPrepared, async (result, workSignal) => {
          const checked = await checkPrepared();
          const verified = await verifySimilarityOutput(root, startup, result, checked)
            .catch(error => { throw mismatch(error, "worker-output-bytes"); });
          return exportVerifiedShard({ root, startup, result, verified, timing, signal: workSignal, assertModelOwnership });
        }, pins, "similarity-api"),
      });
      await appendShardEvents({ root, cell, code, outcome, signal });
      return code;
    }
    const checkPrepared = async () => {
      await checkReceipt();
      return readPreparedCanaryShard(root, admitted.cell, trial, original.preparedBytes.sha256)
        .catch(error => { throw mismatch(error, "prepared-input-bytes"); });
    };
    await checkPrepared();
    const startup = PreparedJudgeStartupSchema.parse({
      identity: { ...cell, preparation_sha256: preparationSha256 }, trial, model, deadline_uptime_ms,
    });
    const { code, outcome } = await (input.request ?? requestGuardrailsWorker)({
      root, prepared: startup, signal, servingBinding: serving.binding,
      use: worker => useReadyWorker(startup, worker, checkPrepared, async (result, workSignal) => {
        const checked = await checkPrepared();
        return exportPreparedShard({
          root, startup, result, timing, checked, signal: workSignal, assertModelOwnership,
        }).catch(error => { throw mismatch(error, "worker-output-bytes"); });
      }, pins, "guardrails-api"),
    });
    await appendShardEvents({ root, cell, code, outcome, signal });
    return code;
  } catch (error) {
    if (exported !== undefined) {
      try { await exported.discard(); }
      catch (cleanup) {
        writeEventLine({ event: "council_shard_rollback_failed", error: errorName(cleanup) });
      }
    }
    return failed ?? await fileFailure(error);
  }
}

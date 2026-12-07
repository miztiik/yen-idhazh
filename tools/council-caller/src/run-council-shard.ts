/** Dispatch one admitted Council cell and never fall back after mapped work. */
import { resolve } from "node:path";
import type { CouncilCell } from "@idhazh/common-contracts";
import { verifySimilarityOutput } from "@idhazh/content-similarity-judge/audit";
import { SimilarityStartupSchema } from "@idhazh/content-similarity-judge/contracts";
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import type { PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import {
  COUNCIL_DIRECTORY, CouncilFileMismatch, councilHostUptimeMs, councilShardSlots, PreparedWorkRefused,
  readCouncilBytesWithProof,
} from "@idhazh/serve-pipeline-apis/council-files";
import { readDeliveredCouncilReadyReceipt } from "./council-integrity-admission";
import { CouncilIntegrityMismatch, councilIntegrityDiagnostic, writeCouncilIntegrityRefusal } from "./council-integrity-refusal";
import { loadCouncilCell } from "./load-council-cell";
import { requestGuardrailsWorker } from "./request-guardrails-worker";
import { requestSimilarityWorker } from "./request-similarity-worker";
import { appendShardEvents, exportPreparedShard, exportVerifiedShard, utcStamp, writeFailedShard } from "./write-council-shard-bundle";
import type { ShardExit } from "./write-council-shard-bundle";

type PreparedRequest = (input: {
  root: string; prepared: PreparedJudgeStartup; signal: AbortSignal; env: NodeJS.ProcessEnv;
  started: () => void;
}) => Promise<PreparedJudgeResult>;

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
    ? error.constructor.name : "CouncilWorkerFailed";
}

function mismatch(error: unknown, cause: "ready-receipt-bytes" | "prepared-input-bytes" | "worker-output-bytes") {
  return error instanceof CouncilFileMismatch
    ? new CouncilIntegrityMismatch({ cause, expected: error.expected, observed: error.observed }) : error;
}

export async function runCouncilShard(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; request?: PreparedRequest;
}): Promise<number> {
  const { root, env, signal } = input;
  const timing = { started: performance.now(), startedAt: utcStamp() };
  const uptimeStartMs = councilHostUptimeMs();
  let cell: CouncilCell | undefined;
  let trial = false;
  let attempted = false;
  let preparationSha256: string | undefined;
  try {
    const admitted = await loadCouncilCell(root, env);
    cell = admitted.cell;
    trial = admitted.judge.status === "paused";
    const slots = councilShardSlots(cell, trial);
    if (env.COUNCIL_EVENT_FILE !== undefined && env.COUNCIL_EVENT_FILE !== `${slots.bundle}/${slots.event}`) {
      throw new PreparedWorkRefused("Council event file does not match this cell");
    }
    signal.throwIfAborted();
    if (admitted.worker === undefined) {
      const child = Bun.spawn([
        "python", "-m", "idhazh", "council-shard", "--tenant", cell.judge_id, "--date", cell.date,
        "--run-id", cell.run_id, "--commit", cell.git_sha, "--shard", String(cell.shard), "--shards", String(cell.shards),
      ], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit", signal });
      return await child.exited;
    }
    if (admitted.judge.model === null) {
      throw new PreparedWorkRefused("The compiled worker requires a selected model");
    }
    const model = admitted.judge.model;
    const deadline_uptime_ms = uptimeStartMs + admitted.budgetMs;
    if (admitted.worker === "similarity-api") {
      const original = await readDeliveredCouncilReadyReceipt(root, admitted.anchorDate, cell, trial);
      preparationSha256 = original.preparedBytes.sha256;
      const checkPrepared = async () => {
        await readCouncilBytesWithProof(root, `${COUNCIL_DIRECTORY}/${slots.invocation}/${slots.receipt}`, original.preparedBytes)
          .catch(error => { throw mismatch(error, "ready-receipt-bytes"); });
        return readPreparedPairs(root, admitted.cell, trial, original.preparedBytes.sha256)
          .catch(error => { throw mismatch(error, "prepared-input-bytes"); });
      };
      await checkPrepared();
      const startup = SimilarityStartupSchema.parse({
        identity: { ...cell, preparation_sha256: preparationSha256 }, trial, model, deadline_uptime_ms,
      });
      const result = await requestSimilarityWorker({
        root, prepared: startup, signal, env, started: () => { attempted = true; },
      }).catch(async error => {
        if (error instanceof PreparedWorkRefused && !signal.aborted) attempted = false;
        if (!(error instanceof CouncilIntegrityMismatch) && !signal.aborted) await checkPrepared();
        throw error;
      });
      signal.throwIfAborted();
      const checked = await checkPrepared();
      const verified = await verifySimilarityOutput(root, startup, result, checked)
        .catch(error => { throw mismatch(error, "worker-output-bytes"); });
      return await exportVerifiedShard({ root, startup, result, verified, timing, signal });
    }
    const { receiptSha256 } = await readPreparedCanaryShard(root, cell, trial);
    const startup = PreparedJudgeStartupSchema.parse({
      identity: { ...cell, preparation_sha256: receiptSha256 }, trial, model, deadline_uptime_ms,
    });
    const result = await (input.request ?? requestGuardrailsWorker)({
      root, prepared: startup, signal, env, started: () => { attempted = true; },
    }).catch(error => {
      if (error instanceof PreparedWorkRefused && !signal.aborted) attempted = false;
      throw error;
    });
    signal.throwIfAborted();
    return await exportPreparedShard({ root, startup, result, timing, signal });
  } catch (error) {
    const failedWork = attempted;
    const code: ShardExit = failedWork ? 1 : 2;
    const witness = error instanceof CouncilIntegrityMismatch && cell !== undefined && preparationSha256 !== undefined
      && !signal.aborted ? { root, cell, trial, preparationSha256, evidence: error.evidence } : undefined;
    const errorType = witness === undefined ? errorName(error) : councilIntegrityDiagnostic(witness);
    try {
      if (failedWork && cell !== undefined) {
        if (witness === undefined) await writeFailedShard(root, cell, trial, timing);
        await appendShardEvents({ root, cell, code, outcome: "failed", error: errorType });
      } else {
        await appendShardEvents({ root, ...(cell === undefined ? {} : { cell }), code, error: errorType });
      }
      if (witness !== undefined) {
        await writeCouncilIntegrityRefusal(witness);
        if (failedWork) await writeFailedShard(root, witness.cell, trial, timing);
      }
    } catch (filingError) {
      process.stderr.write(`${JSON.stringify({ event: "council_shard_filing_failed", error: errorName(filingError) })}\n`);
    }

    return code;
  }
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    process.exitCode = await runCouncilShard({ root: resolve("."), env: process.env, signal: cancellation.signal });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

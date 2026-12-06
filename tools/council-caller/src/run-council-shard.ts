/** Dispatch one admitted Council cell and never fall back after mapped work. */
import { resolve } from "node:path";
import { councilHostUptimeMs, PreparedJudgeIdentitySchema, PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import type { CouncilCell, PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, PreparedWorkRefused, readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { loadCouncilCell } from "./load-council-cell";
import { requestGuardrailsWorker } from "./request-guardrails-worker";
import { appendShardEvents, exportPreparedShard, utcStamp, writeFailedShard } from "./write-council-shard-bundle";
import type { ShardExit } from "./write-council-shard-bundle";

type PreparedRequest = (input: {
  root: string; prepared: PreparedJudgeStartup; signal: AbortSignal; env: NodeJS.ProcessEnv;
  started: () => void;
}) => Promise<PreparedJudgeResult>;

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
    ? error.constructor.name : "CouncilWorkerFailed";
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
    if (admitted.worker !== "guardrails-api" || admitted.judge.model === null) {
      throw new PreparedWorkRefused("The compiled worker requires a selected model");
    }
    const { receiptSha256 } = await readPreparedCanaryShard(root, cell, trial);
    const identity = PreparedJudgeIdentitySchema.parse({ ...cell, preparation_sha256: receiptSha256 });
    const startup = PreparedJudgeStartupSchema.parse({
      identity, trial, model: admitted.judge.model, deadline_uptime_ms: uptimeStartMs + admitted.budgetMs,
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
    const errorType = errorName(error);
    try {
      if (failedWork && cell !== undefined) {
        await writeFailedShard(root, cell, trial, timing);
        await appendShardEvents({ root, cell, code, outcome: "failed", error: errorType });
      } else {
        await appendShardEvents({ root, ...(cell === undefined ? {} : { cell }), code, error: errorType });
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

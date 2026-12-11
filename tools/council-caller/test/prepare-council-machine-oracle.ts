/** Exercise Council telemetry against the real loopback child without fetching placement metadata. */
import { expect } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CurrentTaskPerformanceRowSchema, HOST_FINGERPRINT_PRODUCER, TASK_PERFORMANCE_VERSION,
} from "@idhazh/common-contracts";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { measureCouncilJudge } from "../src/record-council-judge-task";
import { captureCouncilRunner } from "../src/run-council-machine-task";

export async function configureMachineOracle(root: string, fingerprintEnabled = true) {
  const path = join(root, "config", "idhazh.json");
  const settings = await Bun.file(path).json();
  settings.observability.host_fingerprint = fingerprintEnabled;
  settings.observability.host_fingerprint_placement_enabled = false;
  settings.observability.host_fingerprint_bandwidth_jobs = [];
  await writeFile(path, JSON.stringify(settings));
  const serverPath = join(root, "config", "hono-server.json");
  const server = await Bun.file(serverPath).json();
  const bound = Bun.serve({ hostname: server.listeners.machine.hostname, port: 0, fetch: () => new Response() });
  try {
    server.listeners.machine.port = bound.port;
    await writeFile(serverPath, JSON.stringify(server));
  } finally { await bound.stop(true); }
}

export async function withMachineOracle(input: {
  root: string; env: NodeJS.ProcessEnv; startup: PreparedJudgeStartup; signal: AbortSignal; judge: () => Promise<PreparedJudgeResult>;
}) {
  const { root, startup, signal, judge } = input;
  const { identity: cell, trial } = startup;
  const { bundle, invocation } = councilShardSlots(cell, trial);
  const store = trial ? `${bundle}/${invocation}` : bundle;
  const { date, git_sha, run_id, attempt, shard } = cell;
  const scope = { run_id, attempt, shard, git_sha, pipeline_name: "council" };
  await configureMachineOracle(root);
  const env = { ...input.env, GITHUB_JOB: "judge", IDHAZH_MACHINE_APIS_READY: "true" };
  const opening = await captureCouncilRunner({ root, env });
  if (opening === undefined) throw new Error("Council did not retain its opening fingerprint");
  const writer = { ...scope, job: "judge", task_name: `judge-${cell.judge_id}`, producer: HOST_FINGERPRINT_PRODUCER };
  const receipt = (ledger: string) => `${store}/machine-receipts/${date}/council-${writer.task_name}-${shard}-${ledger}.json`;
  const openingPath = `state/${opening.path}`;
  const openingBytes = await readFile(join(root, store, openingPath));
  expect(await Bun.file(join(root, receipt("host-fingerprint"))).json()).toEqual({
    version: "2026-10-09", identity: writer, writes: { [openingPath]: measureBytes(openingBytes).sha256 },
  });

  const targets: unknown[] = [];
  const profileStatuses: unknown[] = [];
  const result = await withMachineRecording({
    root, env, scope: {
      execution: { ...scope, accounting_days: [date], runner_job: "judge" }, memoryEnabled: true,
    },
    request: ({ origin, stateRoot, timeoutMs, maxResponseBytes }) => measureCouncilJudge({
      root, startup, signal, pid: process.pid, execute: judge,
      env: {
        IDHAZH_MACHINE_API_ORIGIN: origin,
        IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
        IDHAZH_MACHINE_API_TIMEOUT_MS: String(timeoutMs),
        IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(maxResponseBytes),
      },
      send: async req => {
        const path = new URL(req.url).pathname;
        if (path === START_TASK_PROFILE_PATH) targets.push((await req.clone().json()).target);
        const response = await fetch(req, { timeout: false });
        if (path === START_TASK_PROFILE_PATH || path === STOP_TASK_PROFILE_PATH) {
          profileStatuses.push((await response.clone().json()).status);
        }
        return response;
      },
    }),
  });
  const recorded = Bun.file(join(root, receipt("task-performance")));
  if (process.platform !== "linux") {
    expect(await recorded.exists()).toBe(false);
    return result;
  }
  const terminalReceipt = await recorded.json();
  expect(terminalReceipt.identity).toEqual({ ...scope, job: null, task_name: writer.task_name, producer: "host-probes" });
  const entries = Object.entries(terminalReceipt.writes);
  expect(entries).toHaveLength(1);
  const [path, digest] = entries[0]!;
  const bytes = await readFile(join(root, store, path));
  expect(digest).toBe(measureBytes(bytes).sha256);
  const id = path.split("/").at(-1)!.replace(/\.parquet$/, "");
  const verified = await verifyPrivateRawFile(bytes, id, {
    name: "task-performance", family: "task-performance", grain: "raw-and-compact",
    prefix: ["task-performance"], lifecycle_status: "active",
  }, date, { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION });
  expect(path).toBe(`state/${verified.receipt.path}`);
  expect(verified.envelope.identity).toEqual(terminalReceipt.identity);
  expect(verified.rows[0]?.row).toMatchObject({
    task_kind: "judge", subject_id: cell.judge_id, outcome: "success",
    host_unit_id: opening.unit_id, model_calls: result.model_calls, tokens_in: result.tokens_in, tokens_out: result.tokens_out,
    "llamacpp:prompt_tokens_total": null, "llamacpp:tokens_predicted_total": null,
  });
  expect(targets).toEqual([{ pid: process.pid, start_ticks: expect.stringMatching(/^\d+$/) }]);
  expect(profileStatuses).toEqual(["started", "stopped"]);
  expect(verified.rows[0]?.row.worker_cpu_time_ms).toBeNumber();
  return result;
}

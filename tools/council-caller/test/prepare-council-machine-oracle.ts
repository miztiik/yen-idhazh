/** Exercise Council telemetry against the real loopback child without fetching placement metadata. */
import { expect } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOST_FINGERPRINT_PRODUCER } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { councilShardSlots, measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { loadMachineRegistry, readCouncilTask } from "../src/retain-council-machine-evidence";
import { captureCouncilRunner } from "../src/run-council-machine-task";
import { reserveLoopbackPorts } from "./reserve-loopback-ports";

export async function configureMachineOracle(root: string, fingerprintEnabled = true) {
  const path = join(root, "config", "idhazh.json");
  const settings = await Bun.file(path).json();
  settings.observability.host_fingerprint = fingerprintEnabled;
  settings.observability.host_fingerprint_placement_enabled = false;
  settings.observability.host_fingerprint_bandwidth_jobs = [];
  await writeFile(path, JSON.stringify(settings));
  const serverPath = join(root, "config", "hono-server.json");
  const server = await Bun.file(serverPath).json();
  const named = Object.entries<{ port: number }>(server.listeners)
    .flatMap(([group, listener]) => group === "machine" ? [] : [listener.port]);
  const reserved = await reserveLoopbackPorts(1, { hostname: server.listeners.machine.hostname, avoid: new Set(named) });
  try {
    server.listeners.machine.port = reserved.ports[0];
    await writeFile(serverPath, JSON.stringify(server));
  } finally { await reserved.release(); }
}

export async function withMachineOracle<Result>(input: {
  root: string; env: NodeJS.ProcessEnv; cell: CouncilCell; trial: boolean;
  work: (env: NodeJS.ProcessEnv) => Promise<Result>;
}) {
  const { root, cell, trial } = input;
  const { bundle, invocation } = councilShardSlots(cell, trial);
  const store = trial ? `${bundle}/${invocation}` : bundle;
  const { date, git_sha, run_id, attempt, shard } = cell;
  const scope = { run_id, attempt, shard, git_sha, pipeline_name: "council" };
  await configureMachineOracle(root);
  const env = { ...input.env, GITHUB_JOB: "judge", IDHAZH_MACHINE_APIS_READY: "true" };
  const opening = await captureCouncilRunner({ root, env });
  if (opening?.unit_id === undefined) throw new Error("Council did not retain its opening fingerprint");
  const writer = { ...scope, job: "judge", task_name: `judge-${cell.judge_id}`, producer: HOST_FINGERPRINT_PRODUCER };
  const receipt = (ledger: string) => `${store}/machine-receipts/${date}/council-${writer.task_name}-${shard}-${ledger}.json`;
  const openingPath = `state/${opening.path}`;
  const openingBytes = await readFile(join(root, store, openingPath));
  expect(await Bun.file(join(root, receipt("host-fingerprint"))).json()).toEqual({
    version: "2026-10-09", identity: writer, writes: { [openingPath]: measureBytes(openingBytes).sha256 },
  });

  const result = await withMachineRecording({
    root, env, scope: {
      execution: { ...scope, accounting_days: [date], runner_job: "judge" }, memoryEnabled: true,
    },
    request: ({ origin, stateRoot, timeoutMs, maxResponseBytes, pins }) => input.work({
      ...env,
      IDHAZH_MACHINE_API_ORIGIN: origin,
      IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
      IDHAZH_MACHINE_API_TIMEOUT_MS: String(timeoutMs),
      IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(maxResponseBytes),
      IDHAZH_MACHINE_PROCESS_PINS: JSON.stringify(pins),
    }),
  });
  const task = await readCouncilTask({
    root, store, date, kind: "judge", subject: cell.judge_id, hostUnit: opening.unit_id,
    writer: { ...writer, job: null, producer: TASK_PERFORMANCE_PRODUCER },
    registry: await loadMachineRegistry(root),
  });
  if (task === undefined) throw new Error("Council did not retain its terminal work");
  return { result, row: task.row };
}

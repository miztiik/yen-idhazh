/** Exchange real machine-task control packets over stdin/stdout for cross-platform phase tests. */
import { randomUUID } from "node:crypto";
import { CONTROL_VERSION, readMachineStartup, readPackets } from "../src/machine-task";

const packets = readPackets(process.stdin, 16_384);
const first = await packets.next();
const parsed = readMachineStartup(first.value);
const startup = "startup" in parsed ? parsed.startup : parsed;

process.stdout.write(`${JSON.stringify({
  version: CONTROL_VERSION,
  kind: "ready",
  service: "host",
  startup_id: startup.startup_id,
  pid: process.pid,
  profile_started: true,
  lifecycle_timeout_ms: 5_000,
  hardware: {
    cpu_model: "AMD EPYC 7763 64-Core Processor",
    cpu_logical_processors: 4,
    cpu_physical_cores: 2,
    machine_memory_total_mib: 15991,
    status: "collected",
    unavailable: {},
    reason: null,
  },
})}\n`);

const second = await packets.next();
const stopCmd = (second.value ?? { outcome: "error" }) as { outcome?: "success" | "error" };
const nowIso = new Date().toISOString();

process.stdout.write(`${JSON.stringify({
  version: CONTROL_VERSION,
  kind: "stopped",
  service: "host",
  startup_id: startup.startup_id,
  pid: process.pid,
  clean: true,
  worker_exit_confirmed: null,
  error_code: null,
  cleanup_error_code: null,
  http_status: null,
  machine: {
    outcome: stopCmd.outcome ?? "success",
    end_reason: "explicit_stop",
    started_at: startup.run.started_at,
    finished_at: nowIso,
    elapsed_ms: 42.5,
    cpu: {
      reason: null,
      value: { user: 18.25, system: 4.5 },
    },
    machine_available_min_kb: 12_000_000,
    unavailable: {},
    samples: [
      { phase: "poll", memory_kb: { total: 16_384_000, available: 13_000_000 }, unavailable: {} },
      { phase: "closing", memory_kb: { total: 16_384_000, available: 12_288_000 }, unavailable: {} },
    ],
  },
  server: {
    version: "2026-11-08",
    server_name: "hono-server",
    group: "machine",
    pid: process.pid,
    listener: { hostname: "127.0.0.1", port: 8788 },
    identity: {
      event: "typescript_api_ready",
      nonce: randomUUID(),
      pid: process.pid,
      port: 8788,
      group: "machine",
      modules: ["host-probes", "host-fingerprints", "task-performance"],
      enabled: true,
    },
    startup: "ready",
    startup_ms: 12.4,
    shutdown: "stopped",
    exit_code: 0,
    log_filename: "hono-server-machine.log",
    log_available: true,
    error_code: null,
    cleanup_error_code: null,
  },
})}\n`);

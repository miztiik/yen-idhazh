/** Which checkout roots, listener ports and startups do the Gardener service tests build, and where do they put them? */
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, GardenerConfigSchema } from "@idhazh/common-contracts";
import type { HistoryCheckStartup, HistoryRewriteStartup, PlanStartup, PublishStartup, RunTasksStartup } from "../src/read-gardener-startup";
import { GardenerStartupSchema } from "../src/read-gardener-startup";
import { COMMITTED_CONFIG, copyCheckedKnobs, writeCommittedFile } from "./build-gardener-config";

export { COMMITTED_CONFIG };
export const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
export const SERVICE_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const REVISION = "0123456789abcdef0123456789abcdef01234567";

const roots: string[] = [];

/** A fresh checkout root outside the repository, with its symlinks resolved as the owner resolves its own. */
export async function makeCheckoutRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "gardener-service-")));
  roots.push(root);
  return root;
}

export async function removeCheckoutRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
}

export async function findFreePort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  if (port === undefined) throw new Error("The probe listener has no port");
  return port;
}

/**
 * The listener map and the service settings a real process reads under `root/config`: the committed files, with the
 * Gardener's port moved to a free one so no test depends on the committed address being free, and a readiness wait
 * a loaded machine can meet.
 */
export async function writeServiceConfig(root: string): Promise<{ port: number }> {
  const port = await findFreePort();
  let machinePort = await findFreePort();
  // The measured plan starts the machine listener too, so its address is moved to a free port of its own.
  while (machinePort === port) machinePort = await findFreePort();
  const listeners = JSON.parse(await readFile(join(COMMITTED_CONFIG, "hono-server.json"), "utf8"));
  listeners.listeners.gardener.port = port;
  listeners.listeners.machine.port = machinePort;
  listeners.supervision.readiness_timeout_ms = 120_000;
  await writeCommittedFile(join(root, "config"), "hono-server.json", JSON.stringify(listeners));
  await copyFile(join(COMMITTED_CONFIG, "gardener-service.json"), join(root, "config", "gardener-service.json"));
  return { port };
}

/** The ledger registry and app config under `root/config`, which a squash reads to file its row. */
export async function writeLedgerDoorConfig(root: string): Promise<void> {
  for (const name of ["ledgers.json", "idhazh.json"]) {
    await writeCommittedFile(join(root, "config"), name, await readFile(join(COMMITTED_CONFIG, name)));
  }
}

/** The committed config, the knobs it is checked against and every declaration it names under `root/config`: a named list, never a folder walk. */
export async function copyCommittedGarden(root: string): Promise<void> {
  await copyCheckedKnobs(join(root, "config"));
  const configFile = "gardener/config/idhazh_gardener.json";
  const config = GardenerConfigSchema.parse(JSON.parse(await readFile(join(COMMITTED_CONFIG, configFile), "utf8")));
  for (const relative of [configFile, ...config.task_names.map(name => `gardener/${name}.json`)]) {
    await writeCommittedFile(join(root, "config"), relative, await readFile(join(COMMITTED_CONFIG, relative)));
  }
}

/**
 * The machine listener's own committed files under `root/config`, as a measured plan needs them, with the network off
 * (no metadata request, no placement probe) so a test reads only what the machine itself holds. `fingerprint: false`
 * is the committed switch that turns the opening capture off; `fingerprintInputBytes` is the committed bound on the
 * capture's request and reply, so one byte makes the capture fail while the rest of the machine listener works.
 * `probeInputBytes` is the committed bound on a profile's `/proc` reads, so one byte makes the profile fail alone.
 */
export async function writeMachineConfig(
  root: string, options: { fingerprint?: boolean; fingerprintInputBytes?: number; probeInputBytes?: number } = {},
): Promise<void> {
  const config = join(root, "config");
  for (const name of ["host-fingerprints.json", "host-probes.json", "idhazh.json", "ledgers.json"]) {
    await writeCommittedFile(config, name, await readFile(join(COMMITTED_CONFIG, name)));
  }
  const settings = JSON.parse(await readFile(join(config, "idhazh.json"), "utf8"));
  Object.assign(settings.observability, {
    host_fingerprint: options.fingerprint ?? true, host_fingerprint_placement_enabled: false, host_fingerprint_bandwidth_jobs: [],
  });
  await writeCommittedFile(config, "idhazh.json", JSON.stringify(settings));
  const fingerprints = JSON.parse(await readFile(join(config, "host-fingerprints.json"), "utf8"));
  await writeCommittedFile(config, "host-fingerprints.json", JSON.stringify({
    ...fingerprints, metadata_url: null, ...(options.fingerprintInputBytes === undefined ? {} : { max_input_bytes: options.fingerprintInputBytes }),
  }));
  if (options.probeInputBytes !== undefined) {
    const probes = JSON.parse(await readFile(join(config, "host-probes.json"), "utf8"));
    await writeCommittedFile(config, "host-probes.json", JSON.stringify({ ...probes, max_proc_bytes: options.probeInputBytes }));
  }
}

/** A checkout root a measured plan can run in: the service config, the committed garden and the machine files. */
export async function buildMeasuredRoot(
  options: { fingerprint?: boolean; fingerprintInputBytes?: number; probeInputBytes?: number } = {},
): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeServiceConfig(root);
  await copyCommittedGarden(root);
  await writeMachineConfig(root, options);
  return root;
}

/** A plan startup as the owner builds it, before a test changes the one thing it tests. */
export function buildPlanStartup(changes: Record<string, unknown> = {}): PlanStartup {
  const startup = GardenerStartupSchema.parse({
    group: "gardener", role: "plan", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/plan", revision: REVISION, today: "2026-12-21", writesAllowed: false, control: null,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
  if (startup.role !== "plan") throw new Error("A plan startup was asked for, and the changes made it another role's");
  return startup;
}

/** A shard startup as the shard owner builds it, before a test changes the one thing it tests. */
export function buildRunTasksStartup(changes: Record<string, unknown> = {}): RunTasksStartup {
  const startup = GardenerStartupSchema.parse({
    group: "gardener", role: "run-tasks", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/run-tasks", revision: REVISION, today: "2026-12-21", writesAllowed: true, run_id: "2026-12-21-17",
    measure: false,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
  if (startup.role !== "run-tasks") throw new Error("A shard startup was asked for, and the changes made it another role's");
  return startup;
}

/** A history-check startup as the check owner builds it, before a test changes the one thing it tests. */
export function buildHistoryCheckStartup(changes: Record<string, unknown> = {}): HistoryCheckStartup {
  const startup = GardenerStartupSchema.parse({
    group: "gardener", role: "history-check", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/history/check", revision: REVISION, today: "2026-12-21", writesAllowed: false,
    history_root: "../gardener-history", force: false, control: null,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
  if (startup.role !== "history-check") throw new Error("A history-check startup was asked for, and the changes made it another role's");
  return startup;
}

/** A history-rewrite startup as the rewrite owner builds it, before a test changes the one thing it tests. */
export function buildHistoryRewriteStartup(changes: Record<string, unknown> = {}): HistoryRewriteStartup {
  const startup = GardenerStartupSchema.parse({
    group: "gardener", role: "history-rewrite", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/history/rewrite", revision: REVISION, today: "2026-12-21", writesAllowed: true,
    history_root: "../gardener-history", run_id: "2026-12-21-17", control: null,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
  if (startup.role !== "history-rewrite") throw new Error("A history-rewrite startup was asked for, and the changes made it another role's");
  return startup;
}

/** A publish startup as the owner builds it, before a test changes the one thing it tests. */
export function buildPublishStartup(changes: Record<string, unknown> = {}): PublishStartup {
  const startup = GardenerStartupSchema.parse({
    group: "gardener", role: "publish-fingerprints", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/publish", revision: REVISION, today: "2026-12-21", writesAllowed: true,
    run_id: "2026-11-30-17", measure: false,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
  if (startup.role !== "publish-fingerprints") throw new Error("A publish startup was asked for, and the changes made it another role's");
  return startup;
}

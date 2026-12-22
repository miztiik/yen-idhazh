/** Which checkout roots, listener ports and startups do the Gardener service tests build, and where do they put them? */
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, GardenerConfigSchema } from "@idhazh/common-contracts";
import { GardenerStartupSchema } from "../src/read-gardener-startup";
import type { GardenerStartup } from "../src/read-gardener-startup";
import { writeCommittedFile } from "./build-gardener-config";

export const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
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
  const listeners = JSON.parse(await readFile(join(COMMITTED_CONFIG, "hono-server.json"), "utf8"));
  listeners.listeners.gardener.port = port;
  listeners.supervision.readiness_timeout_ms = 120_000;
  await writeCommittedFile(join(root, "config"), "hono-server.json", JSON.stringify(listeners));
  await copyFile(join(COMMITTED_CONFIG, "gardener-service.json"), join(root, "config", "gardener-service.json"));
  return { port };
}

/** The committed config and every declaration it names under `root/config`: a named list, never a folder walk. */
export async function copyCommittedGarden(root: string): Promise<void> {
  const configFile = "gardener/config/idhazh_gardener.json";
  const config = GardenerConfigSchema.parse(JSON.parse(await readFile(join(COMMITTED_CONFIG, configFile), "utf8")));
  for (const relative of [configFile, ...config.task_names.map(name => `gardener/${name}.json`)]) {
    await writeCommittedFile(join(root, "config"), relative, await readFile(join(COMMITTED_CONFIG, relative)));
  }
}

/** A plan startup as the owner builds it, before a test changes the one thing it tests. */
export function buildPlanStartup(changes: Record<string, unknown> = {}): GardenerStartup {
  return GardenerStartupSchema.parse({
    group: "gardener", role: "plan", nonce: randomUUID(),
    server: {
      hostname: "127.0.0.1", port: 8800, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    directory: "backend/var/gardener/plan", revision: REVISION, today: "2026-12-21", writesAllowed: false,
    run: { run_id: "17", attempt: 1, started_at: "2026-12-21T00:40:00.000Z", context: createRootContext() },
    ...changes,
  });
}

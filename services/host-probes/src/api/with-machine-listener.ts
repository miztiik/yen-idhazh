/** Which private machine listener does one request run against, and what is removed once the request is done? */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { HonoServerSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { ApiReady } from "@idhazh/serve-pipeline-apis/startup";
import { loadConfig } from "../config";
import type { ProbeConfig } from "../config";
import type { MachineApiStartup } from "./read-machine-api-startup";
import { superviseMachineApiTask } from "./supervise-machine-api-task";

export type OwnedListener = {
  origin: string; stateRoot: string; signal: AbortSignal; ready: ApiReady;
  server: HonoServerSettings; probes: ProbeConfig;
};

export function readFailureCode(error: unknown, fallback: string): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    && /^[A-Z0-9_]+$/.test(error.code) ? error.code : fallback;
}

export async function withMachineListener<T>(input: {
  root: string; signal?: AbortSignal; run: { run_id: string; attempt: number };
  recording?: Pick<MachineApiStartup, "task_performance" | "task_profile_memory_enabled" | "task_cgroup">;
  retainServerEvidence?: (directory: string, run: { run_id: string; attempt: number }) => Promise<void>;
  warn: (stage: string, error: unknown) => void;
  request: (listener: OwnedListener) => Promise<T>;
}): Promise<T> {
  const { root } = input;
  const [server, probes] = await Promise.all([
    loadHonoSettings(root, "machine"), loadConfig(join(root, "config", "host-probes.json")),
  ]);
  const scratch = join(root, "backend", "var");
  await mkdir(scratch, { recursive: true });
  const privateDir = await mkdtemp(join(scratch, "machine-task-"));
  const directory = relative(root, privateDir).replaceAll("\\", "/");
  const stateRoot = `${directory}/state`;
  const run = { ...input.run, started_at: new Date().toISOString(), context: createRootContext() };
  let request: Promise<T> | undefined;
  try {
    return await superviseMachineApiTask({
      root, ...(input.signal === undefined ? {} : { signal: input.signal }),
      startup: {
        group: "machine", nonce: randomUUID(), server, directory, state_root: stateRoot,
        ...input.recording, run,
      },
      request: (origin, signal, ready) => request = input.request({ origin, stateRoot, signal, ready, server, probes }),
    });
  } finally {
    // A listener can exit while its caller is still using the private state.
    if (request !== undefined) await Promise.allSettled([request]);
    try { await input.retainServerEvidence?.(directory, run); }
    catch (error) { input.warn("could not retain the server observation", error); }
    try { await rm(privateDir, { recursive: true }); }
    catch (error) { input.warn("private state cleanup failed", error); }
  }
}

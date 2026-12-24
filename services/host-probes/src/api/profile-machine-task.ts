/** How is one process profiled on a job's machine listener while its task runs, and what did the profile read? */
import { isDeepStrictEqual } from "node:util";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ProbeConfig } from "../config";
import { readProcessIdentity } from "../task-profile/process-stat";
import type { TaskIdentity, TaskOutcome } from "../task-profile/profile-schema";
import { summarizeProfileCells } from "../task-profile/summarize-closed-profile";
import { closeTaskProfile } from "./close-task-profile";
import { START_TASK_PROFILE_PATH } from "./server";
import { StartTaskProfileResponseSchema } from "./task-command-schema";

/** The CPU and memory cells of a closed profile. The caller keeps its own timing and outcome. */
export type ProfileCells = ReturnType<typeof summarizeProfileCells>;

export type CloseTaskProfile = (outcome: TaskOutcome, signal: AbortSignal) => Promise<ProfileCells>;

/**
 * Open a profile of `pid`, and return how to close it, or undefined when the listener has profiling switched off.
 * Both throw when the listener cannot vouch that the profile is of this task and this process.
 */
export async function openTaskProfile(input: {
  origin: string;
  identity: TaskIdentity;
  pid: number;
  config: ProbeConfig;
  context: OperationMetadata;
  signal: AbortSignal;
}): Promise<CloseTaskProfile | undefined> {
  const { origin, identity, pid, config, context } = input;
  const read = readProcessIdentity(pid, config.max_proc_bytes, {});
  if (read.value === null) throw new Error("The task process cannot be identified");
  const target = { pid, start_ticks: read.value.start_ticks };
  async function post(path: string, body: object, signal: AbortSignal): Promise<unknown> {
    const response = await fetch(new URL(path, origin), {
      method: "POST", headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
      body: JSON.stringify(body), redirect: "error", timeout: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(config.task_profile.lifecycle_timeout_ms)]),
    } satisfies RequestInit & { timeout: false });
    if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
      await response.body?.cancel();
      throw new Error(`Task profile command returned HTTP ${response.status}`);
    }
    return response.json();
  }

  const started = StartTaskProfileResponseSchema.parse(await post(START_TASK_PROFILE_PATH, { identity, target }, input.signal));
  if (started.status === "disabled") return undefined;
  if (!isDeepStrictEqual(started.target, target)) throw new Error("The task profile targets another process");
  return async (outcome, signal) => {
    const stopped = await closeTaskProfile((path, body) => post(path, body, signal),
      { handle: started.handle, identity, target }, outcome);
    if (stopped === null) throw new Error("The closed task profile is not of the task and process it was opened for");
    return summarizeProfileCells(stopped.profile);
  };
}

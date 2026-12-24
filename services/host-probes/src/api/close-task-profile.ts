/** Is the reply to a stop command the closed profile of the task and process it was opened for? */
import { isDeepStrictEqual } from "node:util";
import type { OwnedProcess, TaskOutcome } from "../task-profile/profile-schema";
import { STOP_TASK_PROFILE_PATH } from "./server";
import { StopTaskProfileResponseSchema } from "./task-command-schema";
import type { StopTaskProfileResponse } from "./task-command-schema";

export type ClosedTaskProfile = Extract<StopTaskProfileResponse, { status: "stopped" }>;

/** Stop a profile over the caller's own transport, and keep the reply only when it vouches for what was opened. */
export async function closeTaskProfile(
  post: (path: string, body: object) => Promise<unknown>,
  opened: { handle: string; identity: unknown; target: OwnedProcess | null },
  outcome: TaskOutcome,
): Promise<ClosedTaskProfile | null> {
  const reply = StopTaskProfileResponseSchema.parse(await post(STOP_TASK_PROFILE_PATH, { handle: opened.handle, outcome }));
  if (reply.status !== "stopped" || reply.handle !== opened.handle || reply.end_reason !== "explicit_stop") return null;
  const { profile } = reply;
  const worker = profile.processes.worker.closing;
  return isDeepStrictEqual(profile.identity, opened.identity) && profile.outcome === outcome
    && worker.pid === opened.target?.pid && worker.start_ticks === opened.target.start_ticks ? reply : null;
}

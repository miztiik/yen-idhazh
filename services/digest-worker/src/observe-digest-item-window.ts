/** Which measured host cells belong to this finished Work item? */
import { isDeepStrictEqual } from "node:util";
import { START_ITEM_WINDOW_PATH, STOP_ITEM_WINDOW_PATH } from "@idhazh/host-probes/api";
import {
  StartItemWindowResponseSchema, StartItemWindowSchema, StopItemWindowResponseSchema, StopTaskProfileSchema,
} from "@idhazh/host-probes/profile-commands";
import type { ItemWindowProfile, OwnedProcess, TaskOutcome } from "@idhazh/host-probes/profile";
import type { createDigestMachine } from "./record-digest-performance";

type Machine = Awaited<ReturnType<typeof createDigestMachine>>;
type ItemCells = ItemWindowProfile["cells"];
export type OpenDigestItemWindow = (signal: AbortSignal) => Promise<{
  close: (outcome: TaskOutcome) => Promise<ItemCells | undefined>;
} | undefined>;

export function observeDigestItemWindows(input: {
  machine: Machine; target: OwnedProcess; server: OwnedProcess | null;
  waitingHeartbeatSeconds: number; warn: (stage: string) => void;
}): OpenDigestItemWindow {
  const { machine } = input;
  const identity = { ...machine.identity, task_name: "work-item" };
  return async signal => {
    signal.throwIfAborted();
    const stop = (handle: string, outcome: TaskOutcome) => machine.post(
      STOP_ITEM_WINDOW_PATH, StopTaskProfileSchema.parse({ handle, outcome }),
    );
    let opened: Extract<ReturnType<typeof StartItemWindowResponseSchema.parse>, { status: "started" }> | undefined;
    try {
      const command = StartItemWindowSchema.parse({
        identity, target: input.target, waiting_heartbeat_seconds: input.waitingHeartbeatSeconds,
        ...(input.server === null ? {} : { server: input.server }),
      });
      // The owned listener applies this job's resolved memory policy; CPU/load can still be measured when memory is off.
      const start = StartItemWindowResponseSchema.parse(await machine.post(START_ITEM_WINDOW_PATH, command, signal));
      if (start.status === "disabled") return undefined;
      opened = start;
      signal.throwIfAborted();
      if (start.traceId !== machine.context.traceId || start.parentSpanId !== machine.context.spanId) {
        throw new Error("Item profile opening does not belong to this Work trace");
      }
    } catch {
      if (opened !== undefined) {
        try { await stop(opened.handle, "cancelled"); }
        catch { input.warn("item_profile_cleanup_failed"); }
      }
      signal.throwIfAborted();
      input.warn("item_profile_open_unavailable");
      return undefined;
    }
    const { handle, traceId, spanId, parentSpanId } = opened;
    let closed: Promise<ItemCells | undefined> | undefined;
    async function close(outcome: TaskOutcome) {
      try {
        const reply = StopItemWindowResponseSchema.parse(await stop(handle, outcome));
        if (reply.status !== "stopped" || reply.handle !== handle || reply.end_reason !== "explicit_stop"
          || reply.profile.end_reason !== reply.end_reason || reply.profile.outcome !== outcome
          || reply.profile.traceId !== traceId || reply.profile.spanId !== spanId
          || reply.profile.parentSpanId !== parentSpanId || !isDeepStrictEqual(reply.profile.identity, identity)) {
          throw new Error("Item profile close does not match its Work opening");
        }
        return reply.profile.cells;
      } catch {
        input.warn("item_profile_close_unavailable");
        return undefined;
      }
    }
    return { close: outcome => closed ??= close(outcome) };
  };
}

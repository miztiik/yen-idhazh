/** Which store listeners does a topic run own, and how is one run for a step and stopped after it? */
import type { SupervisionSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseHttpChild } from "@idhazh/serve-pipeline-apis/supervise-child";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { loadStateConfig } from "@idhazh/persist-state/config";
import { loadGraphConfig } from "@idhazh/store-graph/config";
import { loadVectorConfig } from "@idhazh/store-vectors/config";
import { captureTopicFailure, TrackTopicsError } from "./capture-topic-failure";

export type StoreService = "persist-state" | "store-vectors" | "store-graph";
export type StoreListener = { service: StoreService; entry: string; hostname: string; port: number; readyEvent: string };

// The ready line is one short JSON object.
const MAX_READY_BYTES = 4096;

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export async function listStoreListeners(root: string): Promise<Record<StoreService, StoreListener>> {
  const [state, vectors, graph] = await Promise.all([loadStateConfig(root), loadVectorConfig(root), loadGraphConfig(root)]);
  return {
    "persist-state": {
      service: "persist-state", entry: entry("../../persist-state/src/serve-state-api.ts"),
      hostname: state.listener.hostname, port: state.listener.port, readyEvent: "state_api_ready",
    },
    "store-vectors": {
      service: "store-vectors", entry: entry("../../store-vectors/src/serve-vector-api.ts"),
      hostname: vectors.listener.hostname, port: vectors.listener.port, readyEvent: "vector_api_ready",
    },
    "store-graph": {
      service: "store-graph", entry: entry("../../store-graph/src/serve-graph-api.ts"),
      hostname: graph.listener.hostname, port: graph.listener.port, readyEvent: "graph_api_ready",
    },
  };
}

export async function ownStoreListener<Result>(
  input: { root: string; listener: StoreListener; supervision: SupervisionSettings; signal: AbortSignal },
  run: (origin: string, signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const { listener } = input;
  return superviseHttpChild({
    root: input.root, serverEntry: listener.entry, startup: {}, kind: "TYPESCRIPT_API",
    supervision: input.supervision, maxControlBytes: MAX_READY_BYTES, failure: captureTopicFailure(), signal: input.signal,
    ready: async (message, pid) => {
      const line = z.object({ event: z.literal(listener.readyEvent), pid: z.literal(pid), port: z.literal(listener.port) });
      const ready = line.safeParse(message);
      if (!ready.success) {
        throw new TrackTopicsError("STORE_READY_INVALID", `${listener.service} did not report its own readiness`);
      }
      return { origin: `http://${listener.hostname}:${listener.port}`, identity: ready.data };
    },
    request: run,
  });
}

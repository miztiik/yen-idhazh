/** How does a process reach its job's state, vector and graph stores, placed by their committed settings? */
import { loadStateConfig } from "@idhazh/persist-state/config";
import { EncoderRecipeSchema, STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { loadGraphConfig } from "@idhazh/store-graph/config";
import { GRAPH_CONTRACT_VERSION } from "@idhazh/store-graph/contracts";
import { loadVectorConfig } from "@idhazh/store-vectors/config";
import { VECTOR_CONTRACT_VERSION, type EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { createGraphClient, type GraphClient } from "./call-graph-api";
import { createStateClient, type StateClient } from "./call-state-api";
import { createVectorClient, type VectorClient } from "./call-vector-api";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { createStoreCall } from "./post-store-operation";

/** The state client only downloads more cold months into the directory the job loaded. */
export type StoreClients = { graph: GraphClient; vectors: VectorClient; state: Pick<StateClient, "load"> };

export type StoreAccess = {
  precision: EncoderRecipe["precision"];
  clients: (signal: AbortSignal) => StoreClients;
};

export async function readStoreAccess(root: string, settings: TrackTopicsSettings): Promise<StoreAccess> {
  const [state, graph, vectors] = await Promise.all([loadStateConfig(root), loadGraphConfig(root), loadVectorConfig(root)]);
  const callTo = (
    service: string, version: string, listener: { hostname: string; port: number }, signal: AbortSignal,
  ) => createStoreCall({
    service, origin: `http://${listener.hostname}:${listener.port}`, version,
    maxResponseBytes: settings.limits.max_response_bytes, signal,
  });
  return {
    precision: EncoderRecipeSchema.shape.precision.parse(vectors.precision),
    clients: signal => ({
      graph: createGraphClient(callTo("store-graph", GRAPH_CONTRACT_VERSION, graph.listener, signal), {
        batchRecords: Math.min(settings.tree.graph_batch_records, graph.max_batch_records),
        readRecords: graph.max_read_records,
      }),
      vectors: createVectorClient(callTo("store-vectors", VECTOR_CONTRACT_VERSION, vectors.listener, signal),
        Math.min(settings.tree.vector_batch_rows, vectors.max_rows_per_request)),
      state: createStateClient(callTo("persist-state", STATE_CONTRACT_VERSION, state.listener, signal)),
    }),
  };
}

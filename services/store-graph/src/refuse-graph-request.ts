/** Which typed refusal does a graph store operation raise, and with which HTTP status? */
import type { GraphRefusalCode } from "./declare-graph-contracts";

export const GRAPH_REFUSAL_STATUS = {
  GRAPH_INVALID_REQUEST: 400,
  GRAPH_BODY_TOO_LARGE: 413,
  GRAPH_UNKNOWN_ID: 404,
  GRAPH_NOT_OPEN: 409,
  GRAPH_DIRECTORY_MISSING: 409,
  GRAPH_UNUSABLE: 409,
  GRAPH_HISTORY_MISSING: 409,
  GRAPH_OPERATION_FAILED: 500,
  GRAPH_STARTUP_FAILED: 500,
} as const satisfies Record<GraphRefusalCode, number>;

export class GraphRefusal extends Error {
  constructor(readonly code: GraphRefusalCode, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options);
    this.name = "GraphRefusal";
  }
}

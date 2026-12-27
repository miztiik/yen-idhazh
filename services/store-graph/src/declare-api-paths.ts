/** Which fixed first-party HTTP paths identify the graph store operations? */
export const GRAPH_HTTP_VERSION = "2026-12-27" as const;
export const OPEN_GRAPH_STORE_PATH = `/api/${GRAPH_HTTP_VERSION}/open-graph-store` as const;
export const UPSERT_GRAPH_NODES_PATH = `/api/${GRAPH_HTTP_VERSION}/upsert-graph-nodes` as const;
export const UPSERT_GRAPH_EDGES_PATH = `/api/${GRAPH_HTTP_VERSION}/upsert-graph-edges` as const;
export const WRITE_GRAPH_ALIASES_PATH = `/api/${GRAPH_HTTP_VERSION}/write-graph-aliases` as const;
export const RESOLVE_GRAPH_IDS_PATH = `/api/${GRAPH_HTTP_VERSION}/resolve-graph-ids` as const;
export const READ_GRAPH_NODES_PATH = `/api/${GRAPH_HTTP_VERSION}/read-graph-nodes` as const;
export const READ_GRAPH_NEIGHBOURHOOD_PATH = `/api/${GRAPH_HTTP_VERSION}/read-graph-neighbourhood` as const;
export const RECORD_GRAPH_CHANGES_PATH = `/api/${GRAPH_HTTP_VERSION}/record-graph-changes` as const;
export const READ_GRAPH_CHANGES_PATH = `/api/${GRAPH_HTTP_VERSION}/read-graph-changes` as const;
export const WRITE_GRAPH_PROPOSALS_PATH = `/api/${GRAPH_HTTP_VERSION}/write-graph-proposals` as const;
export const RETIRE_GRAPH_RECORDS_PATH = `/api/${GRAPH_HTTP_VERSION}/retire-graph-records` as const;
export const CHECKPOINT_GRAPH_STORE_PATH = `/api/${GRAPH_HTTP_VERSION}/checkpoint-graph-store` as const;
export const GET_GRAPH_HEALTH_PATH = `/api/${GRAPH_HTTP_VERSION}/get-store-graph-health` as const;
export const GET_GRAPH_SCHEMA_PATH = `/api/${GRAPH_HTTP_VERSION}/get-store-graph-schema` as const;

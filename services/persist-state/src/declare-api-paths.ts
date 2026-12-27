/** Which fixed first-party HTTP paths identify the state snapshot operations? */
export const STATE_HTTP_VERSION = "2026-12-27" as const;
export const LOAD_STATE_SNAPSHOT_PATH = `/api/${STATE_HTTP_VERSION}/load-state-snapshot` as const;
export const PUBLISH_STATE_SNAPSHOT_PATH = `/api/${STATE_HTTP_VERSION}/publish-state-snapshot` as const;
export const GET_STATE_HEALTH_PATH = `/api/${STATE_HTTP_VERSION}/get-persist-state-health` as const;
export const GET_STATE_SCHEMA_PATH = `/api/${STATE_HTTP_VERSION}/get-persist-state-schema` as const;

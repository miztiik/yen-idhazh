/** Which fixed first-party HTTP paths identify the live snapshot operations and their availability? */
export const LIVE_HTTP_VERSION = "2026-12-23" as const;
export const NAME_LIVE_DELIVERY_PATH = `/api/${LIVE_HTTP_VERSION}/name-live-delivery` as const;
export const PUBLISH_LIVE_SNAPSHOT_PATH = `/api/${LIVE_HTTP_VERSION}/publish-live-snapshot` as const;
export const RECORD_LIVE_RUN_PATH = `/api/${LIVE_HTTP_VERSION}/record-live-run` as const;
export const GET_LIVE_HEALTH_PATH = `/api/${LIVE_HTTP_VERSION}/get-live-telemetry-health` as const;
export const GET_LIVE_SCHEMA_PATH = `/api/${LIVE_HTTP_VERSION}/get-live-telemetry-schema` as const;

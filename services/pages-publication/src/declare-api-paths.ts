/** Which fixed first-party HTTP paths identify the publication decision and its availability? */
export const PAGES_HTTP_VERSION = "2026-12-23" as const;
export const DECIDE_PUBLICATION_PATH = `/api/${PAGES_HTTP_VERSION}/decide-pages-publication` as const;
export const RECORD_PUBLICATION_PATH = `/api/${PAGES_HTTP_VERSION}/record-pages-publication` as const;
export const GET_PAGES_HEALTH_PATH = `/api/${PAGES_HTTP_VERSION}/get-pages-publication-health` as const;
export const GET_PAGES_SCHEMA_PATH = `/api/${PAGES_HTTP_VERSION}/get-pages-publication-schema` as const;

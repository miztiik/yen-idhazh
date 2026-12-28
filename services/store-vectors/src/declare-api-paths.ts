/** Which fixed first-party HTTP paths identify the vector store operations? */
export const VECTOR_HTTP_VERSION = "2026-12-27" as const;
export const OPEN_VECTOR_STORE_PATH = `/api/${VECTOR_HTTP_VERSION}/open-vector-store` as const;
export const UPSERT_VECTOR_ROWS_PATH = `/api/${VECTOR_HTTP_VERSION}/upsert-vector-rows` as const;
export const SEARCH_VECTOR_ROWS_PATH = `/api/${VECTOR_HTTP_VERSION}/search-vector-rows` as const;
export const READ_VECTOR_ROWS_PATH = `/api/${VECTOR_HTTP_VERSION}/read-vector-rows` as const;
export const DELETE_VECTOR_ROWS_PATH = `/api/${VECTOR_HTTP_VERSION}/delete-vector-rows` as const;
export const RETIRE_VECTOR_ROWS_PATH = `/api/${VECTOR_HTTP_VERSION}/retire-vector-rows` as const;
export const CHECKPOINT_VECTOR_STORE_PATH = `/api/${VECTOR_HTTP_VERSION}/checkpoint-vector-store` as const;
export const GET_VECTOR_HEALTH_PATH = `/api/${VECTOR_HTTP_VERSION}/get-store-vectors-health` as const;
export const GET_VECTOR_SCHEMA_PATH = `/api/${VECTOR_HTTP_VERSION}/get-store-vectors-schema` as const;

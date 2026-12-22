/** Which fixed dated HTTP paths does the local model-guardrails API expose? */

export const GUARDRAILS_API_DATE = "2026-12-05" as const;
export const CANARY_ROUTES_API_DATE = "2026-12-11" as const;
export const RUN_MODEL_CANARIES_PATH = `/api/${GUARDRAILS_API_DATE}/run-model-canaries` as const;
export const JUDGE_MODEL_CANARIES_PATH = "/api/2026-12-07/judge-model-canaries";
export const JUDGE_PREPARED_CANARY_SHARD_PATH = "/api/2026-12-06/judge-prepared-model-canary-shard";
export const GET_MODEL_GUARDRAILS_HEALTH_PATH =
  `/api/${GUARDRAILS_API_DATE}/get-model-guardrails-health` as const;
export const GET_CANARIES_PATH = `/api/${CANARY_ROUTES_API_DATE}/get-canaries` as const;
export const PERSIST_CANARY_RESULTS_PATH = `/api/${CANARY_ROUTES_API_DATE}/persist-canary-results` as const;

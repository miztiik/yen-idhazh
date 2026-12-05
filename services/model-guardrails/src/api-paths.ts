/** Which fixed dated HTTP paths do the local model-guardrails and delivery APIs expose? */

export const GUARDRAILS_API_DATE = "2026-12-05" as const;
export const RUN_MODEL_CANARIES_PATH = `/api/${GUARDRAILS_API_DATE}/run-model-canaries` as const;
export const JUDGE_MODEL_CANARIES_PATH = `/api/${GUARDRAILS_API_DATE}/judge-model-canaries` as const;
export const GET_MODEL_GUARDRAILS_HEALTH_PATH =
  `/api/${GUARDRAILS_API_DATE}/get-model-guardrails-health` as const;
export const PERSIST_GUARDRAILS_DATA_PATH = `/api/${GUARDRAILS_API_DATE}/persist-data` as const;
export const GET_GUARDRAILS_DELIVERY_HEALTH_PATH =
  `/api/${GUARDRAILS_API_DATE}/get-data-delivery-health` as const;

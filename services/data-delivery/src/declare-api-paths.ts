/** Which fixed dated HTTP paths does the standardized data-delivery API expose? */

export const DATA_DELIVERY_API_DATE = "2026-12-06" as const;
export const GET_DATA_DELIVERY_HEALTH_PATH =
  `/api/${DATA_DELIVERY_API_DATE}/get-data-delivery-health` as const;
export const PERSIST_DATA_PATH =
  `/api/${DATA_DELIVERY_API_DATE}/persist-data` as const;

/** Which fixed first-party HTTP paths identify Top stories selection and its availability? */
import { TOP_STORIES_CONTRACT_VERSION, TOP_STORIES_HEALTH_VERSION } from "./declare-selection-contracts";

export const TOP_STORIES_HTTP_VERSION = TOP_STORIES_CONTRACT_VERSION;
export const SELECT_TOP_STORIES_PATH = `/api/${TOP_STORIES_HTTP_VERSION}/select-top-stories` as const;
export const GET_TOP_STORIES_HEALTH_PATH = `/api/${TOP_STORIES_HEALTH_VERSION}/get-top-stories-health` as const;

/** Which dated paths does the Thinkle listener answer? */
import { THINKLE_API_VERSION } from "./declare-thinkle-contracts";

const path = <Operation extends string>(operation: Operation) => `/api/${THINKLE_API_VERSION}/${operation}` as const;

export const RANK_CANDIDATES_PATH = path("rank-thinkle-candidates");
export const SCREEN_THINKLES_PATH = path("screen-thinkles");
export const PICK_THINKLE_PATH = path("pick-thinkle");
export const WRITE_THINKLES_PATH = path("write-thinkles");
export const JUDGE_THINKLES_PATH = path("judge-thinkles");
export const GET_THINKLE_HEALTH_PATH = path("get-thinkle-health");

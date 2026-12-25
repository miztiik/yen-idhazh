/** What does an error a Gardener pass meets mean: a member already gone, one GitHub will not delete, an API that is down, a spent download budget, manual action, or a code defect? */
import type { GardenerFault } from "@idhazh/common-contracts";
import {
  GithubApiError, GithubUnreachableError, ManualActionError, OverBudgetError,
} from "./declare-task-errors";

// What the cause is read from, in the order the answer is decided:
//
// - `ManualActionError`: a named refusal only a person can settle.
// - A `GithubApiError`, by its HTTP status and two closed temporary-refusal headers. 404 or 410 is `gone` and
//   409 or 422 is `not-deletable`, and they mean that only on a delete; a 403 with `x-ratelimit-remaining: 0`
//   or any `retry-after`, a 429 and any 5xx are `api-unavailable`; any other status is a defect.
// - A `GithubUnreachableError`, a closed set of system error codes for a connection that failed, or a
//   timeout: `api-unavailable`.
// - An `OverBudgetError` no larger than the whole budget is `budget-spent`; a larger one is a defect.
// - Anything else is a code defect, `raised`.
export const ERROR_CAUSES = ["gone", "not-deletable", "api-unavailable", "budget-spent", "manual-action", "raised"] as const;
export type ErrorCause = (typeof ERROR_CAUSES)[number];

// HTTP's own status codes and GitHub's own header names and values: protocol constants no setting may move.
const GONE_STATUSES: ReadonlySet<number> = new Set([404, 410]);
const NOT_DELETABLE_STATUSES: ReadonlySet<number> = new Set([409, 422]);
const FORBIDDEN = 403;
const RATE_LIMITED = 429;
const SERVER_ERRORS_START = 500;
const SERVER_ERRORS_END = 600;
const RATE_LIMIT_REMAINING_HEADER = "x-ratelimit-remaining";
const RETRY_AFTER_HEADER = "retry-after";
const NO_REQUESTS_REMAINING = "0";

// The system error codes of a connection that did not complete. A file the system refused (`EACCES`,
// `ENOENT`) is deliberately not here: that is a defect in this code, not GitHub being down.
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN",
  "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "ENETRESET",
]);

function forbiddenIsApiUnavailable(error: GithubApiError): boolean {
  return error.status === FORBIDDEN
    && (error.headers[RATE_LIMIT_REMAINING_HEADER] === NO_REQUESTS_REMAINING || error.headers[RETRY_AFTER_HEADER] !== undefined);
}

function isConnectionFailure(error: unknown): boolean {
  if (error instanceof GithubUnreachableError) return true;
  if (error instanceof DOMException) return error.name === "TimeoutError";
  if (!(error instanceof Error) || !("code" in error)) return false;
  return typeof error.code === "string" && CONNECTION_CODES.has(error.code);
}

/** What this error means, from its type, its status and the two closed response-header signals. */
export function classifyError(error: unknown): ErrorCause {
  if (error instanceof ManualActionError) return "manual-action";
  if (error instanceof GithubApiError) {
    if (GONE_STATUSES.has(error.status)) return "gone";
    if (NOT_DELETABLE_STATUSES.has(error.status)) return "not-deletable";
    if (forbiddenIsApiUnavailable(error)) return "api-unavailable";
    if (error.status === RATE_LIMITED || (error.status >= SERVER_ERRORS_START && error.status < SERVER_ERRORS_END)) {
      return "api-unavailable";
    }
    return "raised";
  }
  if (isConnectionFailure(error)) return "api-unavailable";
  if (error instanceof OverBudgetError) return error.needed > error.budget ? "raised" : "budget-spent";
  return "raised";
}

// A member gone or not deletable means what it says only on a delete, and a spent partial budget ends at the
// ceiling, so a stop for any of those is a defect. The table is total: a new cause does not compile until it
// names its fault.
const FAULT_FOR = {
  "gone": "raised",
  "not-deletable": "raised",
  "api-unavailable": "api-unavailable",
  "budget-spent": "raised",
  "manual-action": "manual-action",
  "raised": "raised",
} as const satisfies Record<ErrorCause, GardenerFault>;

/** The fault a pass stopped by this cause records. */
export function faultOf(cause: ErrorCause): GardenerFault {
  return FAULT_FOR[cause];
}

/** Which failures may a job-local model server answer with, and at which HTTP status? */
import { z } from "zod";

export const FAILURE_STATUS = {
  INVALID_REQUEST: 400,
  CONTEXT_EXCEEDED: 400,
  NOT_OWNED: 403,
  REQUEST_TOO_LARGE: 413,
  MODEL_REFUSED: 422,
  BAD_REPLY: 502,
  MODEL_UNREACHABLE: 502,
  NOT_READY: 503,
  MODEL_TIMED_OUT: 504,
} as const;
export type FailureCode = keyof typeof FAILURE_STATUS;

export const FailureSchema = z.strictObject({
  code: z.enum(Object.keys(FAILURE_STATUS) as [FailureCode, ...FailureCode[]]),
  prompt_tokens: z.null(),
  context_tokens: z.null(),
});

export class ServingError extends Error {
  readonly status: (typeof FAILURE_STATUS)[FailureCode];

  constructor(readonly code: FailureCode) {
    super(code);
    this.name = "ServingError";
    this.status = FAILURE_STATUS[code];
  }
}

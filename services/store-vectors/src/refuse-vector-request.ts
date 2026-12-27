/** Which typed refusal does a vector store operation raise, and with which HTTP status? */
import type { VectorRefusalCode } from "./declare-vector-contracts";

export const VECTOR_REFUSAL_STATUS = {
  VECTOR_INVALID_REQUEST: 400,
  VECTOR_BODY_TOO_LARGE: 413,
  VECTOR_NOT_OPEN: 409,
  VECTOR_MONTH_NOT_LOADED: 409,
  VECTOR_STALE_MONTH: 409,
  VECTOR_SNAPSHOT_UNREADABLE: 422,
  VECTOR_OPERATION_FAILED: 500,
  VECTOR_STARTUP_FAILED: 500,
} as const satisfies Record<VectorRefusalCode, number>;

export class VectorRefusal extends Error {
  constructor(readonly code: VectorRefusalCode, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options);
    this.name = "VectorRefusal";
  }
}

export function refuseRequest(detail: string): never {
  throw new VectorRefusal("VECTOR_INVALID_REQUEST", detail);
}

/** Which typed refusal does a state operation raise, and with which HTTP status? */
import type { StateRefusalCode } from "./declare-state-contracts";

export const STATE_REFUSAL_STATUS = {
  STATE_INVALID_REQUEST: 400,
  STATE_BODY_TOO_LARGE: 413,
  STATE_MISSING: 409,
  STATE_UNUSABLE: 409,
  STATE_HEAD_MOVED: 409,
  STATE_SNAPSHOT_INVALID: 422,
  STATE_LOAD_FAILED: 500,
  STATE_PUBLISH_FAILED: 500,
  STATE_STARTUP_FAILED: 500,
} as const satisfies Record<StateRefusalCode, number>;

export class StateRefusal extends Error {
  constructor(readonly code: StateRefusalCode, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options);
    this.name = "StateRefusal";
  }
}

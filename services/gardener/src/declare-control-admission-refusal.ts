/** Which refusal does control evidence that fails a check raise, and what does it say of itself? */
import type { CheckRefusedId } from "./declare-control-checks";
import type { ControlJob } from "./name-control-evidence";

/**
 * Evidence that a check refused: the check, and the runner whose evidence it was, or null when the check is not about one
 * runner's. The message is fixed wording around the two words, so no text a file, a receipt or git held reaches a log; the
 * error that caused it stays on `cause`.
 */
export class ControlAdmissionRefusal extends Error {
  constructor(readonly id: CheckRefusedId, readonly job: ControlJob | null, cause?: unknown) {
    super(`Control evidence refused (${job === null ? id : `${job} ${id}`})`, { cause });
    this.name = "ControlAdmissionRefusal";
  }
}

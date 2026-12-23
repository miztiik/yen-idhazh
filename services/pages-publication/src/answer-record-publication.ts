/** How does one record command file a finished run and report it? */
import type { PagesCommand } from "./answer-command";
import { createPagesEvent } from "./create-pages-event";
import { RecordPublicationResultSchema } from "./declare-publication-contracts";
import type { RecordPublicationRequest, RecordPublicationResult } from "./declare-publication-contracts";
import { recordPublication } from "./record-publication";
import type { RecordTarget } from "./record-publication";

export function answerRecordPublication(target: RecordTarget) {
  return async (request: RecordPublicationRequest, command: PagesCommand): Promise<RecordPublicationResult> => {
    const result = RecordPublicationResultSchema.parse(await recordPublication(target, request, new Date()));
    command.emit(createPagesEvent("pages_publication_record_finished", command.operation, {
      date: result.date, workflow_run_id: request.workflow_run_id, outcome: result.outcome,
      decision_reason: result.decision_reason, delivery_status: result.delivery?.status ?? null,
      commit: result.delivery?.commit ?? null, duration_ms: command.elapsed_ms(),
    }));
    return result;
  };
}

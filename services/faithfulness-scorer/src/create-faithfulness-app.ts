/** Route faithfulness window and document requests across one verified model session. */
import { createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { SCORE_PATH, ScoreRequest, ScoreResult, VERSION } from "./declare-faithfulness-api";
import type { FaithfulnessStartup } from "./declare-faithfulness-api";
import { checkFaithfulnessCaller } from "./guard-faithfulness-request";
import type { FaithfulnessModel } from "./load-faithfulness-model";
import { createFaithfulnessSession } from "./run-faithfulness-session";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

// Keep Bun's transport ceiling above the configured JSON limit so oversized requests receive JSON refusals.
const LISTENER_MAX_BODY_BYTES = 16 * 1024 * 1024;

export function createFaithfulnessApp(
  model: FaithfulnessModel, startup: FaithfulnessStartup, host: string,
): ApiApplication {
  const settings = startup.assets.execution;
  const lease = Buffer.from(startup.lease, "ascii");
  const session = createFaithfulnessSession(model);

  return {
    maxRequestBodyBytes: Math.max(settings.max_request_bytes * 2, LISTENER_MAX_BODY_BYTES),
    idleTimeoutMode: "per_request_opt_out",
    async fetch(request, bindings) {
      const operation = createChildContext(readTraceContext({
        traceparent: request.headers.get("traceparent") ?? undefined,
        tracestate: request.headers.get("tracestate") ?? undefined,
      }) ?? startup.run.context);
      function error(code: string, status: number) {
        writeFaithfulnessEvent("faithfulness-scorer.request", operation, {
          outcome: status === 500 ? "failed" : "refused", code,
        });
        return Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });
      }
      if (request.method !== "POST" || new URL(request.url).pathname !== SCORE_PATH) {
        return error("FAITHFULNESS_ROUTE_NOT_FOUND", 404);
      }
      if (checkFaithfulnessCaller(request, host, lease) !== null) {
        return error("FAITHFULNESS_FORBIDDEN", 403);
      }
      const turn = session.tryClaimImmediate();
      if (turn === null) return error("FAITHFULNESS_BUSY", 503);
      try {
        let body: unknown;
        try {
          body = await readOperatorCommand(request, settings.max_request_bytes, {
            ms: settings.request_timeout_ms,
            onCleanupError: () => writeFaithfulnessEvent("faithfulness-scorer.request", operation, {
              outcome: "failed", code: "INPUT_CLOSE_FAILED",
            }),
          });
        } catch (failure) {
          if (failure instanceof CommandBodyError) return error(failure.reason, failure.status);
          if (failure instanceof SyntaxError) return error("INVALID_REQUEST", 400);
          throw failure;
        }
        const parsed = ScoreRequest.safeParse(body);
        if (!parsed.success) return error("INVALID_REQUEST", 400);
        if (request.signal.aborted || session.status !== "ready") return error("FAITHFULNESS_BUSY", 503);
        bindings?.disableIdleTimeout?.();
        let result;
        try {
          result = ScoreResult.parse({
            version: VERSION,
            score: await turn.scoreWindow(parsed.data.source_text, parsed.data.summary_text),
          });
        } catch { return error("FAITHFULNESS_INFERENCE_FAILED", 500); }
        writeFaithfulnessEvent("faithfulness-scorer.request", operation, { outcome: "completed" });
        return Response.json(result, {
          headers: { "Cache-Control": "no-store" },
        });
      } finally {
        turn.release();
      }
    },
    close: () => session.close(),
  };
}

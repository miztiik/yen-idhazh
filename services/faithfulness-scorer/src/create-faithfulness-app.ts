/** Score one bounded window for an authorized job-local caller. */
import { timingSafeEqual } from "node:crypto";
import { createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { LEASE_HEADER, SCORE_PATH, ScoreRequest, ScoreResult, VERSION } from "./declare-faithfulness-api";
import type { FaithfulnessStartup } from "./declare-faithfulness-api";
import type { FaithfulnessModel } from "./load-faithfulness-model";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

export function createFaithfulnessApp(
  model: FaithfulnessModel, startup: FaithfulnessStartup, host: string,
): ApiApplication {
  const settings = startup.assets.execution;
  const lease = Buffer.from(startup.lease, "ascii");
  let active: Promise<number> | undefined;
  let busy = false;
  let closed = false;
  let closing: Promise<void> | undefined;

  return {
    maxRequestBodyBytes: settings.max_request_bytes,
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
      const supplied = Buffer.from(request.headers.get(LEASE_HEADER) ?? "", "utf8");
      if (
        request.headers.get("host") !== host || request.headers.has("origin") ||
        supplied.length !== lease.length || !timingSafeEqual(lease, supplied)
      ) return error("FAITHFULNESS_FORBIDDEN", 403);
      if (closed || busy) return error("FAITHFULNESS_BUSY", 503);
      busy = true;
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
        if (request.signal.aborted || closed) return error("FAITHFULNESS_BUSY", 503);
        bindings?.disableIdleTimeout?.();
        active = model.score(parsed.data.source_text, parsed.data.summary_text);
        let result;
        try { result = ScoreResult.parse({ version: VERSION, score: await active }); }
        catch { return error("FAITHFULNESS_INFERENCE_FAILED", 500); }
        writeFaithfulnessEvent("faithfulness-scorer.request", operation, { outcome: "completed" });
        return Response.json(result, {
          headers: { "Cache-Control": "no-store" },
        });
      } finally {
        active = undefined;
        busy = false;
      }
    },
    close() {
      closed = true;
      return closing ??= (async () => {
        if (active !== undefined) await Promise.allSettled([active]);
        await model.close();
      })();
    },
  };
}

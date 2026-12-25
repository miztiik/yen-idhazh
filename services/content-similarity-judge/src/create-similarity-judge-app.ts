/** Allow one exact prepared request and no publication or model selection operations. */
import { isDeepStrictEqual } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { Hono } from "hono";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { SCORE_PREPARED_SIMILARITY_SHARD_PATH } from "./api-paths";
import { SimilarityRequestSchema } from "./declare-similarity-shard";
import type { SimilarityJudge } from "./score-prepared-pairs";

const CONTROL_BYTES = 65_536;
const CONTROL_READ_MS = 5_000;
const NO_STORE = { "Cache-Control": "no-store" };

export function createSimilarityJudgeApp(worker: SimilarityJudge): ApiApplication {
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  let attempted = false;
  app.post(SCORE_PREPARED_SIMILARITY_SHARD_PATH, async c => {
    const signal = c.req.raw.signal;
    let raw: unknown;
    try {
      raw = await readOperatorCommand(c.req.raw, CONTROL_BYTES, {
        ms: CONTROL_READ_MS,
        onCleanupError: () => writeEventLine({ event: "similarity_body_cleanup_failed" }),
      });
    } catch (error) {
      if (signal.aborted) return c.json({ code: "CANCELLED" }, 409, NO_STORE);
      if (error instanceof CommandBodyError) return c.json({ code: "INVALID_REQUEST" }, error.status, NO_STORE);
      if (error instanceof SyntaxError) return c.json({ code: "INVALID_REQUEST" }, 400, NO_STORE);
      return c.json({ code: "JUDGE_FAILED" }, 500, NO_STORE);
    }
    const request = SimilarityRequestSchema.safeParse(raw);
    if (!request.success) return c.json({ code: "INVALID_REQUEST" }, 400, NO_STORE);
    const { remaining_ms, ...identity } = request.data;
    if (!isDeepStrictEqual(identity, worker.identity)) return c.json({ code: "CELL_REFUSED" }, 403, NO_STORE);
    if (signal.aborted) return c.json({ code: "CANCELLED" }, 409, NO_STORE);
    if (attempted) return c.json({ code: "ALREADY_ATTEMPTED" }, 409, NO_STORE);
    attempted = true;
    c.env?.disableIdleTimeout?.();
    try { return c.json(await worker.judge(remaining_ms, signal), 200, NO_STORE); }
    catch {
      return signal.aborted ? c.json({ code: "CANCELLED" }, 409, NO_STORE)
        : c.json({ code: "JUDGE_FAILED" }, 500, NO_STORE);
    }
  });
  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });
  return {
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
    maxRequestBodyBytes: CONTROL_BYTES,
    idleTimeoutMode: "per_request_opt_out",
  };
}

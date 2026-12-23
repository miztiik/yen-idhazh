/** Supervise the Similarity child and issue exactly one request to its verified listener. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { PreparedCellIdentitySchema, PreparedJudgeErrorSchema, writeTraceContext } from "@idhazh/common-contracts";
import type { ServingBinding } from "@idhazh/llama-serving/binding";
import { SimilarityResultSchema } from "@idhazh/content-similarity-judge/contracts";
import type { SimilarityResult, SimilarityStartup } from "@idhazh/content-similarity-judge/contracts";
import { SCORE_PREPARED_SIMILARITY_SHARD_PATH } from "@idhazh/content-similarity-judge/paths";
import { SimilarityHostStartupSchema, similarityChildFailures } from "@idhazh/content-similarity-judge/startup";
import { councilHostUptimeMs, councilShardSlots, ensureCouncilDirectory, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import type { ReadyCouncilWorker } from "./record-council-judge-task";
import { CouncilIntegrityMismatch, measureCouncilIntegrityOwner } from "./council-integrity-refusal";

const CONTROL_BYTES = 65_536;
const Evidence = createServerEvidenceSchema(z.never());

export async function requestSimilarityWorker<Result>(input: {
  root: string; prepared: SimilarityStartup; signal: AbortSignal; remainingMs?: number; servingBinding: ServingBinding;
  use: (worker: ReadyCouncilWorker<SimilarityResult>) => Promise<Result>;
}): Promise<Result> {
  const { root, prepared, signal } = input;
  const context = input.servingBinding.context;
  const nonce = randomUUID();
  const group = "similarity-judge";
  const settings = await loadHonoSettings(root, group);
  const { bundle } = councilShardSlots(prepared.identity, prepared.trial);
  const directory = `${bundle}/${group}`;
  await ensureCouncilDirectory(root, directory);
  const startup = SimilarityHostStartupSchema.parse({
    group, nonce, prepared, server: settings, directory, serving: input.servingBinding,
    run: { run_id: prepared.identity.run_id, attempt: prepared.identity.attempt, started_at: new Date().toISOString(), context },
  });
  const failure = similarityChildFailures();
  try {
    return await superviseApiTask({
      root, startup, signal, failure, kind: "TYPESCRIPT_API", maxControlBytes: CONTROL_BYTES,
      supervision: settings.supervision,
      awaitRequestSettlement: true,
      serverEntry: join(root, "services", "content-similarity-judge", "scripts", "serve-similarity-judge-api.ts"),
      evidenceSchema: Evidence, decodeDiagnostic: () => ({ kind: "ignored" as const }),
      ready: (message, pid, readySignal) => readApiReadiness({
        message, context, signal: readySignal, kind: "TYPESCRIPT_API", failure, server: settings,
        expected: ApiReadySchema.parse({
          event: "typescript_api_ready", nonce, pid, port: settings.port, group, modules: enabledModules(group), enabled: true,
        }),
      }),
      request: (origin, requestSignal, ready) => input.use({
        pid: ready.pid, signal: requestSignal,
        request: async () => {
          requestSignal.throwIfAborted();
          const remaining = Math.max(0, Math.min(prepared.deadline_uptime_ms - councilHostUptimeMs(),
            input.remainingMs ?? Number.POSITIVE_INFINITY));
          const replyDeadline = AbortSignal.timeout(remaining + settings.supervision.shutdown_timeout_ms);
          const response = await fetch(new URL(SCORE_PREPARED_SIMILARITY_SHARD_PATH, origin), {
            method: "POST", redirect: "error", timeout: false, signal: AbortSignal.any([requestSignal, replyDeadline]),
            headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
            body: JSON.stringify({ ...prepared.identity, ...(input.remainingMs === undefined ? {} : { remaining_ms: remaining }) }),
          });
          if (response.headers.get("cache-control") !== "no-store") {
            await response.body?.cancel();
            throw new Error("Similarity reply was not served uncached");
          }
          const payload = await readOwnedResponse(response, CONTROL_BYTES);
          if (response.status !== 200) {
            const { code } = PreparedJudgeErrorSchema.parse(payload);
            if (code === "CELL_REFUSED" || code === "INVALID_REQUEST") {
              throw new PreparedWorkRefused("Similarity worker refused the admitted cell");
            }
            if (code === "CANCELLED") throw new DOMException("Similarity worker cancelled", "AbortError");
            throw new Error(code);
          }
          if (payload !== null && typeof payload === "object" && !Array.isArray(payload)) {
            const entries = Object.entries(payload).filter(([key]) => Object.hasOwn(prepared.identity, key));
            const echoed = PreparedCellIdentitySchema.safeParse(Object.fromEntries(entries));
            if (echoed.success && !isDeepStrictEqual(echoed.data, prepared.identity)) {
              throw new CouncilIntegrityMismatch({
                cause: "worker-output-owner",
                expected: measureCouncilIntegrityOwner(prepared.identity), observed: measureCouncilIntegrityOwner(echoed.data),
              });
            }
          }
          return SimilarityResultSchema.parse(payload);
        },
      }),
    });
  } catch (error) {
    const cause = failure.capture(error).cause;
    if (cause instanceof CouncilIntegrityMismatch) throw cause;
    if (cause instanceof PreparedWorkRefused) {
      throw new PreparedWorkRefused("Similarity worker refused the admitted cell", { cause: error });
    }
    throw error;
  }
}

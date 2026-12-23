/** Start and verify the prepared-only Hono child, then make one bounded request. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { ServingBinding } from "@idhazh/llama-serving/binding";
import {
  PreparedJudgeErrorSchema, PreparedJudgeResultSchema,
} from "@idhazh/model-guardrails/prepared-contracts";
import type { PreparedJudgeIdentity, PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, ensureCouncilDirectory, PreparedWorkRefused } from "@idhazh/model-guardrails/prepared-files";
import { GET_MODEL_GUARDRAILS_HEALTH_PATH, JUDGE_PREPARED_CANARY_SHARD_PATH } from "@idhazh/model-guardrails/paths";
import { GuardrailsStartupSchema, guardrailsFailurePolicy } from "@idhazh/model-guardrails/startup";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { readOwnedResponse } from "./read-owned-response";
import type { ReadyCouncilWorker } from "./record-council-judge-task";

const MAX_CONTROL_BYTES = 65_536;
const EvidenceSchema = createServerEvidenceSchema(z.never());
const Health = z.object({ status: z.literal("ok"), version: z.iso.date(), canary_count: z.int().positive() });

export async function readJudgeReply(response: Response, identity: PreparedJudgeIdentity) {
  if (response.headers.get("cache-control") !== "no-store") {
    await response.body?.cancel();
    throw new Error("Guardrails result did not come from an uncached request");
  }
  const body = await readOwnedResponse(response, MAX_CONTROL_BYTES);
  if (response.status !== 200) {
    const { code } = PreparedJudgeErrorSchema.parse(body);
    if (code === "CELL_REFUSED" || code === "INVALID_REQUEST") {
      throw new PreparedWorkRefused("Guardrails refused the admitted cell before work");
    }
    if (code === "CANCELLED") throw new DOMException("Guardrails worker cancelled", "AbortError");
    throw new Error(code);
  }
  const result = PreparedJudgeResultSchema.parse(body);
  const echoed = Object.fromEntries(Object.keys(identity).map(key => [key, result[key as keyof PreparedJudgeIdentity]]));
  if (!isDeepStrictEqual(echoed, identity)) throw new Error("Guardrails result does not match the admitted cell");
  return result;
}

export async function requestGuardrailsWorker<Result>(input: {
  root: string; prepared: PreparedJudgeStartup; signal: AbortSignal; servingBinding: ServingBinding;
  use: (worker: ReadyCouncilWorker<PreparedJudgeResult>) => Promise<Result>;
}): Promise<Result> {
  const { root, prepared, signal } = input;
  const context = input.servingBinding.context;
  const nonce = randomUUID();
  const settings = await loadHonoSettings(root, "guardrails");
  const { bundle } = councilShardSlots(prepared.identity, prepared.trial);
  const directory = `${bundle}/guardrails-api`;
  await ensureCouncilDirectory(root, directory);
  const startup = GuardrailsStartupSchema.parse({
    group: "guardrails", nonce, prepared, server: settings, serving: input.servingBinding,
    directory,
    run: {
      run_id: prepared.identity.run_id, attempt: prepared.identity.attempt,
      started_at: new Date().toISOString(), context,
    },
  });
  const failure = guardrailsFailurePolicy();
  try {
    return await superviseApiTask({
      root, startup, signal, failure,
      kind: "TYPESCRIPT_API", maxControlBytes: MAX_CONTROL_BYTES, supervision: settings.supervision,
      awaitRequestSettlement: true,
      serverEntry: join(root, "services", "model-guardrails", "scripts", "serve-guardrails-api.ts"),
      evidenceSchema: EvidenceSchema,
      decodeDiagnostic: () => ({ kind: "ignored" as const }),
      ready: async (message, pid, readySignal) => {
        const readiness = await readApiReadiness({
          message, context, signal: readySignal, kind: "TYPESCRIPT_API", failure, server: settings,
          expected: ApiReadySchema.parse({
            event: "typescript_api_ready", nonce, pid, port: settings.port, group: startup.group,
            modules: enabledModules(startup.group), enabled: true,
          }),
        });
        const health = await fetch(new URL(GET_MODEL_GUARDRAILS_HEALTH_PATH, readiness.origin), {
          signal: readySignal, headers: writeTraceContext(context), redirect: "error",
        });
        if (health.status !== 200 || health.headers.get("cache-control") !== "no-store") {
          await health.body?.cancel();
          throw failure.create("GUARDRAILS_HEALTH_FAILED", "Prepared Guardrails native health check failed");
        }
        Health.parse(await readOwnedResponse(health, MAX_CONTROL_BYTES));
        return readiness;
      },
      request: (origin, requestSignal, ready) => input.use({
        pid: ready.pid, signal: requestSignal,
        request: async () => {
          requestSignal.throwIfAborted();
          const reply = await fetch(new URL(JUDGE_PREPARED_CANARY_SHARD_PATH, origin), {
            method: "POST", redirect: "error", timeout: false, signal: requestSignal,
            headers: { "content-type": "application/json", ...writeTraceContext(context) },
            body: JSON.stringify(prepared.identity),
          });
          return readJudgeReply(reply, prepared.identity);
        },
      }),
    });
  } catch (error) {
    // The supervisor keeps native errors as causes rather than logging their text.
    if (failure.capture(error).cause instanceof PreparedWorkRefused) {
      throw new PreparedWorkRefused("Guardrails refused the admitted cell before work", { cause: error });
    }
    throw error;
  }
}

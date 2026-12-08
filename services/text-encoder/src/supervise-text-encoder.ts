/** Verify the exact owned encoder routes and collect its drained, typed work evidence. */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import {
  ENCODER_GROUP, ENCODER_VERSION, EncoderBindingSchema, EncoderHealthSchema, HEALTH_PATH, LEASE_HEADER,
} from "./declare-encoder-contracts";
import type { EncoderBinding, EncoderWork } from "./declare-encoder-contracts";
import { EncoderEventSchema } from "./create-encoder-event";
import type { EncoderEvent } from "./create-encoder-event";
import { emptyWork } from "./encode-texts";
import type { loadEncoderConfig } from "./load-encoder-config";
import {
  encoderFailurePolicy, EncoderStartupSchema, EncoderTaskError, readEncoderApiIdentity, StartupFailureSchema,
} from "./read-encoder-startup";

export function collectEncoderWork() {
  const work = emptyWork();
  let stopped = false;
  let valid = true;
  return {
    get completed(): EncoderWork | undefined { return stopped && valid ? { ...work } : undefined; },
    decode(raw: unknown): ApiDiagnostic<never, EncoderEvent["data"]> {
      const event = EncoderEventSchema.safeParse(raw);
      if (!event.success) {
        valid = false;
        return { kind: "invalid" } as const;
      }
      if (event.data.type === "text-encoder.lifecycle" && event.data.data.phase === "stopped") stopped = true;
      if (event.data.type === "text-encoder.request" && "work" in event.data.data) {
        const reading = event.data.data.work;
        for (const key of Object.keys(work) as (keyof EncoderWork)[]) work[key] += reading[key];
      }
      return { kind: "native_event", createEvent: () => event.data } as const;
    },
  };
}

export async function superviseTextEncoder<T>(input: {
  config: Awaited<ReturnType<typeof loadEncoderConfig>>; run: ServerRun; directory: string;
  signal?: AbortSignal; evidence: ReturnType<typeof collectEncoderWork>;
  request: (binding: EncoderBinding, signal: AbortSignal) => Promise<T>;
}) {
  const { config, run } = input;
  const server = await loadHonoSettings(config.root, ENCODER_GROUP);
  const startup = EncoderStartupSchema.parse({
    version: ENCODER_VERSION, group: ENCODER_GROUP, nonce: randomUUID(), server, run,
    directory: input.directory, settings: config.settingsPath, preset: config.presetPath,
    assets: config.assetPath, encoder: config.identity, lease: randomBytes(config.settings.lease_bytes).toString("hex"),
  });
  const failure = encoderFailurePolicy();
  return superviseApiTask<T, never, EncoderTaskError, EncoderEvent["data"]>({
    root: config.root, startup, kind: "TYPESCRIPT_API", failure,
    serverEntry: fileURLToPath(new URL("./serve-text-encoder-api.ts", import.meta.url)),
    supervision: server.supervision, maxControlBytes: config.settings.max_response_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()), decodeDiagnostic: input.evidence.decode,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    async ready(message, pid, signal) {
      const refused = StartupFailureSchema.safeParse(message);
      if (refused.success) throw new EncoderTaskError(refused.data.code);
      const ready = await readApiReadiness({
        message, signal, server, kind: "TYPESCRIPT_API", failure,
        expected: readEncoderApiIdentity(startup, pid), context: run.context,
      });
      const response = await fetch(new URL(HEALTH_PATH, ready.origin), {
        signal, redirect: "error", headers: { ...writeTraceContext(run.context), [LEASE_HEADER]: startup.lease },
      });
      const health = EncoderHealthSchema.parse(await readOwnedResponse(response, config.settings.max_response_bytes));
      if (response.status !== 200 || response.headers.get("cache-control") !== "no-store"
        || health.status !== "ready" || health.pid !== pid || !isDeepStrictEqual(health.encoder, config.identity)) {
        throw new EncoderTaskError("ENCODER_READY_IDENTITY");
      }
      return ready;
    },
    request: (origin, signal, ready) => input.request(EncoderBindingSchema.parse({
      version: ENCODER_VERSION, origin, pid: ready.pid, lease: startup.lease,
      preset_file: config.presetPath, encoder: config.identity,
      request_timeout_ms: config.settings.request_timeout_ms, max_response_bytes: config.settings.max_response_bytes,
    }), signal),
  });
}

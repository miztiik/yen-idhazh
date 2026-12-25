/** Own one track-topics listener for a task, from private readiness to verified shutdown. */
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import { captureTopicFailure, TrackTopicsError } from "./capture-topic-failure";
import { TrackTopicsEventSchema, type TrackTopicsEventData } from "./create-topic-event";
import { HEALTH_PATH, TrackTopicsHealthSchema, type TrackTopicsHealth } from "./declare-topic-contracts";
import { readTrackTopicsIdentity, TrackTopicsStartupFailureSchema, TrackTopicsStartupSchema } from "./read-topic-startup";

const ServerEvidenceSchema = createServerEvidenceSchema(z.never());

function readDiagnostic(raw: unknown): ApiDiagnostic<never, TrackTopicsEventData> {
  const event = TrackTopicsEventSchema.safeParse(raw);
  return event.success ? { kind: "native_event", createEvent: () => event.data } : { kind: "invalid" };
}

export async function superviseTopicTask<T>(input: {
  root: string;
  directory: string;
  modelDirectory: string;
  runId: string;
  attempt: number;
  encoderBinding: string | null;
  signal: AbortSignal;
  request: (origin: string, signal: AbortSignal, health: TrackTopicsHealth) => Promise<T>;
}): Promise<T> {
  await mkdir(join(input.root, input.directory), { recursive: true });
  const startup = TrackTopicsStartupSchema.parse({
    group: "track-topics",
    nonce: randomUUID(),
    server: await loadHonoSettings(input.root, "track-topics"),
    directory: input.directory,
    run: { run_id: input.runId, attempt: input.attempt, started_at: new Date().toISOString(), context: createRootContext() },
    encoder_binding: input.encoderBinding,
    model_directory: input.modelDirectory,
  });
  const failure = captureTopicFailure();
  let health: TrackTopicsHealth | undefined;
  return superviseApiTask({
    root: input.root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    signal: input.signal,
    serverEntry: fileURLToPath(new URL("./serve-topic-api.ts", import.meta.url)),
    supervision: startup.server.supervision,
    maxControlBytes: 65_536,
    evidenceSchema: ServerEvidenceSchema,
    decodeDiagnostic: readDiagnostic,
    awaitRequestSettlement: true,
    ready: async (message, pid, signal) => {
      const failed = TrackTopicsStartupFailureSchema.safeParse(message);
      if (failed.success) throw new TrackTopicsError(failed.data.code, failed.data.message);
      const readiness = await readApiReadiness({
        message, signal, kind: "TYPESCRIPT_API", failure, expected: readTrackTopicsIdentity(startup, pid),
        server: startup.server, context: startup.run.context,
      });
      const response = await fetch(new URL(HEALTH_PATH, readiness.origin), {
        signal, redirect: "error", headers: writeTraceContext(startup.run.context),
      });
      health = TrackTopicsHealthSchema.parse(await response.json());
      return readiness;
    },
    request: (origin, signal) => input.request(origin, signal, health!),
  });
}

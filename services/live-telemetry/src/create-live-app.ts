/** Which routes does the live telemetry listener mount, and what does each command report? */
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { answerCommand, NO_STORE } from "./answer-command";
import { createLiveEvent, SKIPPED_PATHS_NAMED, writeLiveEvent } from "./create-live-event";
import type { LiveDiagnosticEvent } from "./create-live-event";
import {
  GET_LIVE_HEALTH_PATH, GET_LIVE_SCHEMA_PATH, NAME_LIVE_DELIVERY_PATH, PUBLISH_LIVE_SNAPSHOT_PATH, RECORD_LIVE_RUN_PATH,
} from "./declare-api-paths";
import {
  LIVE_CONTRACT_VERSION, LiveHealthSchema, LiveRefusalSchema, NameLiveDeliveryRequestSchema,
  NameLiveDeliveryResultSchema, PublishLiveSnapshotRequestSchema, PublishLiveSnapshotResultSchema,
  RecordLiveRunRequestSchema, RecordLiveRunResultSchema,
} from "./declare-live-contracts";
import type { LiveConfig } from "./load-live-config";
import { lookupLiveDelivery } from "./lookup-live-delivery";
import { publishLiveSnapshot } from "./publish-live-snapshot";
import { recordLiveRun } from "./record-live-run";
import type { LiveRecordTarget } from "./record-live-run";
import type { GitRun } from "./run-git";

export type LiveAppInputs = {
  config: LiveConfig;
  root: string;
  git: GitRun;
  record: Readonly<Pick<LiveRecordTarget, "stateRoot" | "deliver">>;
  writeEvent?: (event: LiveDiagnosticEvent) => void;
};

export function createLiveApp(input: LiveAppInputs): ApiApplication {
  const { config, root, git } = input;
  const write = input.writeEvent ?? writeEventLine;
  const emit = (event: LiveDiagnosticEvent) => writeLiveEvent(config.logging, write, event);
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context) => c.json({ error: "Method not allowed" }, 405, { Allow: "GET", ...NO_STORE });

  app.all(GET_LIVE_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c) : c.json(LiveHealthSchema.parse({
    version: LIVE_CONTRACT_VERSION, status: "ok",
    limits: { max_request_bytes: config.max_request_bytes, body_read_timeout_ms: config.body_read_timeout_ms },
  }), 200, NO_STORE));

  app.all(GET_LIVE_SCHEMA_PATH, c => c.req.method !== "GET" ? notAllowed(c) : c.json({
    version: LIVE_CONTRACT_VERSION,
    name_delivery: {
      request: z.toJSONSchema(NameLiveDeliveryRequestSchema, { io: "input" }),
      result: z.toJSONSchema(NameLiveDeliveryResultSchema),
    },
    publish: {
      request: z.toJSONSchema(PublishLiveSnapshotRequestSchema, { io: "input" }),
      result: z.toJSONSchema(PublishLiveSnapshotResultSchema),
    },
    record: {
      request: z.toJSONSchema(RecordLiveRunRequestSchema, { io: "input" }),
      result: z.toJSONSchema(RecordLiveRunResultSchema),
    },
    refusal: z.toJSONSchema(LiveRefusalSchema),
  }, 200, NO_STORE));

  app.all(NAME_LIVE_DELIVERY_PATH, answerCommand({
    config, emit, request: NameLiveDeliveryRequestSchema, failure: "LIVE_NAME_FAILED",
    handle: async (request, command) => {
      const today = request.today ?? new Date().toISOString().slice(0, 10);
      const result = NameLiveDeliveryResultSchema.parse({
        version: LIVE_CONTRACT_VERSION, key: await lookupLiveDelivery({ root, git }, today),
      });
      command.emit(createLiveEvent("live_delivery_named", command.operation, {
        reusable: result.key !== null, duration_ms: command.elapsed_ms(),
      }));
      return result;
    },
  }));

  app.all(PUBLISH_LIVE_SNAPSHOT_PATH, answerCommand({
    config, emit, request: PublishLiveSnapshotRequestSchema, failure: "LIVE_PUBLISH_FAILED",
    handle: async (request, command) => {
      const outcome = await publishLiveSnapshot({ root, git }, request, {
        now: new Date(),
        report: skipped => command.emit(createLiveEvent("live_snapshot_input_skipped", command.operation, {
          ...skipped, count: skipped.paths.length, paths: skipped.paths.slice(0, SKIPPED_PATHS_NAMED),
        })),
      });
      const result = PublishLiveSnapshotResultSchema.parse({ version: LIVE_CONTRACT_VERSION, ...outcome });
      const { snapshot } = result;
      command.emit(createLiveEvent("live_snapshot_published", command.operation, {
        status: snapshot.status, commit_sha: snapshot.commit_sha, ledger_count: snapshot.ledger_count,
        file_count: snapshot.file_count, ledgers_changed: snapshot.ledgers_changed, rows_packed: snapshot.rows_packed,
        bytes_packed: snapshot.bytes_packed, set_aside_count: snapshot.set_aside_count,
        failed_ledger_count: snapshot.failed_ledger_count, key_named: result.key !== null,
        duration_ms: command.elapsed_ms(),
      }));
      return result;
    },
  }));

  app.all(RECORD_LIVE_RUN_PATH, answerCommand({
    config, emit, request: RecordLiveRunRequestSchema, failure: "LIVE_RECORD_FAILED",
    handle: async (request, command) => {
      const result = RecordLiveRunResultSchema.parse(await recordLiveRun({ root, git, ...input.record }, request, new Date()));
      command.emit(createLiveEvent("live_run_record_finished", command.operation, {
        date: result.date, workflow_run_id: request.workflow_run_id, status: result.status,
        delivery_status: result.delivery?.status ?? null, commit: result.delivery?.commit ?? null,
        duration_ms: command.elapsed_ms(),
      }));
      return result;
    },
  }));

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}

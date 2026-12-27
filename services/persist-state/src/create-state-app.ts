/** Which routes does the state snapshot listener mount, and how is each command answered or refused? */
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import type { ReleaseStore } from "./call-release-assets";
import { createStateEvent, type StateEvent } from "./create-state-event";
import {
  GET_STATE_HEALTH_PATH, GET_STATE_SCHEMA_PATH, LOAD_STATE_SNAPSHOT_PATH, PUBLISH_STATE_SNAPSHOT_PATH,
} from "./declare-api-paths";
import {
  LoadStateSnapshotRequestSchema, LoadStateSnapshotResultSchema, PublishStateSnapshotRequestSchema,
  PublishStateSnapshotResultSchema, SnapshotDraftSchema, SnapshotManifestSchema, STATE_CONTRACT_VERSION,
  StateHealthSchema, StateRefusalSchema, type StateRefusalCode,
} from "./declare-state-contracts";
import { STATE_WORK_DIRECTORY } from "./keep-snapshot-directory";
import type { StateConfig } from "./load-state-config";
import { loadStateSnapshot } from "./load-state-snapshot";
import { publishStateSnapshot } from "./publish-state-snapshot";
import { STATE_REFUSAL_STATUS, StateRefusal } from "./refuse-state-request";
import { BrokenSnapshotError } from "./verify-snapshot-manifest";

export type StateAppInputs = {
  config: StateConfig;
  root: string;
  store: ReleaseStore;
  workDirectory?: string;
  now?: () => Date;
  writeEvent?: (event: StateEvent) => void;
};

const NO_STORE = { "Cache-Control": "no-store" } as const;
const BYTES_PER_MB = 1_000_000;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function refusalCode(error: unknown, failure: StateRefusalCode): StateRefusalCode {
  if (error instanceof StateRefusal) return error.code;
  if (error instanceof BrokenSnapshotError) return "STATE_UNUSABLE";
  if (error instanceof CommandBodyError) {
    return error.status === 413 ? "STATE_BODY_TOO_LARGE" : "STATE_INVALID_REQUEST";
  }
  return failure;
}

function describeCause(error: unknown): string[] {
  const chain: string[] = [];
  for (let next = error; next instanceof Error && chain.length < 4; next = next.cause) {
    const status = "status" in next && typeof next.status === "number" ? ` ${next.status}` : "";
    chain.push(`${next.name}${status}`.slice(0, 80));
  }
  return chain;
}

export function createStateApp(input: StateAppInputs): ApiApplication {
  const { config, root, store } = input;
  const workDirectory = input.workDirectory ?? STATE_WORK_DIRECTORY;
  const now = input.now ?? (() => new Date());
  const emit = input.writeEvent ?? writeEventLine;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context, allow: string) =>
    c.json({ error: "Method not allowed" }, 405, { Allow: allow, ...NO_STORE });
  // One operation at a time: two publishes in one process could both pass the head check.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <Result>(work: () => Promise<Result>) => {
    const next = turn.then(work, work);
    turn = next;
    return next;
  };
  // One listener serves one run, so this is the run's state download across its loads.
  let downloadedByRun = 0;

  function answerCommand<Command, Result extends object>(
    request: z.ZodType<Command>,
    failure: "STATE_LOAD_FAILED" | "STATE_PUBLISH_FAILED",
    handle: (command: Command, operation: OperationMetadata, signal: AbortSignal) => Promise<Result>,
  ) {
    return async (c: Context): Promise<Response> => {
      if (c.req.method !== "POST") return notAllowed(c, "POST");
      const started = performance.now();
      const operation = operationContext(c.req.raw);
      const headers = { ...NO_STORE, ...writeTraceContext(operation) };
      const refuse = (code: StateRefusalCode, error: unknown) => {
        emit(createStateEvent("persist_state_failed", operation, {
          code, status: STATE_REFUSAL_STATUS[code],
          detail: error instanceof StateRefusal ? error.message.slice(0, 200) : null,
          cause: describeCause(error), duration_ms: performance.now() - started,
        }));
        return c.json(StateRefusalSchema.parse({ version: STATE_CONTRACT_VERSION, status: "refused", code }),
          STATE_REFUSAL_STATUS[code], headers);
      };
      let command: Command;
      try {
        command = request.parse(await readOperatorCommand(c.req.raw, config.max_request_bytes, {
          ms: config.body_read_timeout_ms, onCleanupError: () => {},
        }));
      } catch (error) {
        return refuse(error instanceof SyntaxError || error instanceof z.ZodError
          ? "STATE_INVALID_REQUEST" : refusalCode(error, failure), error);
      }
      try {
        return c.json(await inTurn(() => handle(command, operation, c.req.raw.signal)), 200, headers);
      } catch (error) {
        return refuse(refusalCode(error, failure), error);
      }
    };
  }

  app.all(GET_STATE_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET") : c.json(StateHealthSchema.parse({
    version: STATE_CONTRACT_VERSION, status: "ok",
    release_tag: config.release_tag, snapshots_kept: config.snapshots_kept,
  }), 200, NO_STORE));

  app.all(GET_STATE_SCHEMA_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET") : c.json({
    version: STATE_CONTRACT_VERSION,
    load: {
      request: z.toJSONSchema(LoadStateSnapshotRequestSchema, { io: "input" }),
      result: z.toJSONSchema(LoadStateSnapshotResultSchema),
    },
    publish: {
      request: z.toJSONSchema(PublishStateSnapshotRequestSchema, { io: "input" }),
      result: z.toJSONSchema(PublishStateSnapshotResultSchema),
    },
    manifest: z.toJSONSchema(SnapshotManifestSchema),
    draft: z.toJSONSchema(SnapshotDraftSchema),
    refusal: z.toJSONSchema(StateRefusalSchema),
  }, 200, NO_STORE));

  app.all(LOAD_STATE_SNAPSHOT_PATH, answerCommand(LoadStateSnapshotRequestSchema, "STATE_LOAD_FAILED",
    async (request, operation, signal) => {
      const started = performance.now();
      const result = LoadStateSnapshotResultSchema.parse(await loadStateSnapshot({
        store, config, root, workDirectory, signal,
        passedOver: (snapshot_id, reason) =>
          emit(createStateEvent("state_snapshot_passed_over", operation, { snapshot_id, reason })),
      }, request));
      const warnBytes = config.warn_download_mb * BYTES_PER_MB;
      const before = downloadedByRun;
      downloadedByRun += result.downloaded_bytes;
      if (before <= warnBytes && downloadedByRun > warnBytes) {
        emit(createStateEvent("state_download_above_warning", operation, {
          downloaded_bytes: downloadedByRun, warn_bytes: warnBytes,
        }));
      }
      emit(createStateEvent("state_snapshot_loaded", operation, {
        head: result.head, base_snapshot_id: result.manifest?.snapshot_id ?? null,
        used_previous: result.used_previous, downloaded_bytes: result.downloaded_bytes,
        duration_ms: performance.now() - started,
      }));
      return result;
    }));

  app.all(PUBLISH_STATE_SNAPSHOT_PATH, answerCommand(PublishStateSnapshotRequestSchema, "STATE_PUBLISH_FAILED",
    async (request, operation, signal) => {
      const started = performance.now();
      const outcome = await publishStateSnapshot({
        store, config, root, workDirectory, signal, now,
        cleanupIncomplete: failed => emit(createStateEvent("state_cleanup_incomplete", operation, { failed })),
      }, request);
      const { manifest } = outcome;
      emit(createStateEvent("state_snapshot_published", operation, {
        snapshot_id: manifest.snapshot_id, base_snapshot_id: manifest.base_snapshot_id,
        assets: manifest.assets.length, uploaded: outcome.uploaded, uploaded_bytes: outcome.uploaded_bytes,
        deleted: outcome.deleted, duration_ms: performance.now() - started,
      }));
      return PublishStateSnapshotResultSchema.parse({ version: STATE_CONTRACT_VERSION, manifest });
    }));

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}

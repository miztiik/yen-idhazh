/** Which routes does the vector store listener mount, and how is each command answered or refused? */
import { join } from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { checkpointVectorStore } from "./checkpoint-vector-store";
import { createVectorEvent, type VectorEvent } from "./create-vector-event";
import {
  CHECKPOINT_VECTOR_STORE_PATH, DELETE_VECTOR_ROWS_PATH, GET_VECTOR_HEALTH_PATH, GET_VECTOR_SCHEMA_PATH,
  OPEN_VECTOR_STORE_PATH, READ_VECTOR_ROWS_PATH, RETIRE_VECTOR_ROWS_PATH, SEARCH_VECTOR_ROWS_PATH,
  UPSERT_VECTOR_ROWS_PATH,
} from "./declare-api-paths";
import * as contracts from "./declare-vector-contracts";
import { deleteVectorRows } from "./delete-vector-rows";
import type { VectorConfig } from "./load-vector-config";
import { closeVectorStore, describeStore, openVectorStore, type VectorStore } from "./open-vector-store";
import { readVectorRows } from "./read-vector-rows";
import { VECTOR_REFUSAL_STATUS, VectorRefusal } from "./refuse-vector-request";
import { retireVectorRows } from "./retire-vector-rows";
import { searchVectorRows } from "./search-vector-rows";
import { upsertVectorRows } from "./upsert-vector-rows";

export type VectorAppInputs = {
  config: VectorConfig;
  root: string;
  now?: () => Date;
  writeEvent?: (event: VectorEvent) => void;
};

const NO_STORE = { "Cache-Control": "no-store" } as const;
const { VECTOR_CONTRACT_VERSION } = contracts;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function refusalCode(error: unknown): contracts.VectorRefusalCode {
  if (error instanceof VectorRefusal) return error.code;
  if (error instanceof CommandBodyError) {
    return error.status === 413 ? "VECTOR_BODY_TOO_LARGE" : "VECTOR_INVALID_REQUEST";
  }
  return "VECTOR_OPERATION_FAILED";
}

function describeCause(error: unknown): string[] {
  const chain: string[] = [];
  for (let next = error; next instanceof Error && chain.length < 4; next = next.cause) chain.push(next.name.slice(0, 80));
  return chain;
}

// Which part of a request was refused, never the values it held.
function describeRefusal(error: unknown): string | null {
  if (error instanceof VectorRefusal) return error.message.slice(0, 300);
  if (error instanceof z.ZodError) return `refused: ${error.issues.map(issue => issue.path.join(".")).join(", ")}`.slice(0, 300);
  return null;
}

export function createVectorApp(input: VectorAppInputs): ApiApplication {
  const { config, root } = input;
  const now = input.now ?? (() => new Date());
  const emit = input.writeEvent ?? writeEventLine;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context, allow: string) =>
    c.json({ error: "Method not allowed" }, 405, { Allow: allow, ...NO_STORE });
  // One operation at a time, so a write never runs under a search or a checkpoint.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <Result>(work: () => Promise<Result>) => {
    const next = turn.then(work, work);
    turn = next;
    return next;
  };
  let store: VectorStore | null = null;

  function opened(): VectorStore {
    if (store === null) throw new VectorRefusal("VECTOR_NOT_OPEN", "open the store first");
    return store;
  }

  function answerCommand<Command, Result extends object>(
    request: z.ZodType<Command>,
    result: z.ZodType<Result>,
    handle: (command: Command, operation: OperationMetadata) => Promise<Result>,
  ) {
    return async (c: Context): Promise<Response> => {
      if (c.req.method !== "POST") return notAllowed(c, "POST");
      const started = performance.now();
      const operation = operationContext(c.req.raw);
      const headers = { ...NO_STORE, ...writeTraceContext(operation) };
      const refuse = (code: contracts.VectorRefusalCode, error: unknown) => {
        emit(createVectorEvent("store_vectors_failed", operation, {
          code, status: VECTOR_REFUSAL_STATUS[code],
          detail: describeRefusal(error),
          cause: describeCause(error), duration_ms: performance.now() - started,
        }));
        return c.json(contracts.VectorRefusalSchema.parse({ version: VECTOR_CONTRACT_VERSION, status: "refused", code }),
          VECTOR_REFUSAL_STATUS[code], headers);
      };
      let command: Command;
      try {
        command = request.parse(await readOperatorCommand(c.req.raw, config.max_request_bytes, {
          ms: config.body_read_timeout_ms, onCleanupError: () => {},
        }));
      } catch (error) {
        return refuse(error instanceof SyntaxError || error instanceof z.ZodError ? "VECTOR_INVALID_REQUEST" : refusalCode(error), error);
      }
      try {
        return c.json(await inTurn(async () => result.parse(await handle(command, operation))), 200, headers);
      } catch (error) {
        return refuse(refusalCode(error), error);
      }
    };
  }

  app.all(GET_VECTOR_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET") : c.json(contracts.VectorHealthSchema.parse({
    version: VECTOR_CONTRACT_VERSION, status: "ok",
    precision: config.precision, story_weeks: config.story_weeks, open: store !== null,
  }), 200, NO_STORE));

  app.all(GET_VECTOR_SCHEMA_PATH, c => {
    if (c.req.method !== "GET") return notAllowed(c, "GET");
    const operation = (request: z.ZodType, result: z.ZodType) =>
      ({ request: z.toJSONSchema(request, { io: "input" }), result: z.toJSONSchema(result) });
    return c.json({
      version: VECTOR_CONTRACT_VERSION,
      open: operation(contracts.OpenVectorStoreRequestSchema, contracts.OpenVectorStoreResultSchema),
      upsert: operation(contracts.UpsertVectorRowsRequestSchema, contracts.UpsertVectorRowsResultSchema),
      search: operation(contracts.SearchVectorRowsRequestSchema, contracts.SearchVectorRowsResultSchema),
      read: operation(contracts.ReadVectorRowsRequestSchema, contracts.ReadVectorRowsResultSchema),
      delete: operation(contracts.DeleteVectorRowsRequestSchema, contracts.DeleteVectorRowsResultSchema),
      retire: operation(contracts.RetireVectorRowsRequestSchema, contracts.RetireVectorRowsResultSchema),
      checkpoint: operation(contracts.CheckpointVectorStoreRequestSchema, contracts.CheckpointVectorStoreResultSchema),
      refusal: z.toJSONSchema(contracts.VectorRefusalSchema),
      tables: config.tables,
    }, 200, NO_STORE);
  });

  app.all(OPEN_VECTOR_STORE_PATH, answerCommand(contracts.OpenVectorStoreRequestSchema, contracts.OpenVectorStoreResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const next = await openVectorStore({
        config, directory: join(root, request.directory), recipe: request.recipe, now: now(),
        staleFound: table => emit(createVectorEvent("vector_table_stale", operation, { table })),
      });
      const previous = store;
      store = next;
      if (previous !== null) await closeVectorStore(previous);
      const result = { version: VECTOR_CONTRACT_VERSION, ...await describeStore(next) };
      emit(createVectorEvent("vector_store_opened", operation, {
        tables: result.tables.length, rows: result.tables.reduce((sum, table) => sum + table.rows, 0),
        stale: result.stale.length, duration_ms: performance.now() - started,
      }));
      return result;
    }));

  app.all(UPSERT_VECTOR_ROWS_PATH, answerCommand(contracts.UpsertVectorRowsRequestSchema, contracts.UpsertVectorRowsResultSchema,
    request => upsertVectorRows(opened(), request, now())));
  app.all(SEARCH_VECTOR_ROWS_PATH, answerCommand(contracts.SearchVectorRowsRequestSchema, contracts.SearchVectorRowsResultSchema,
    request => searchVectorRows(opened(), request)));
  app.all(READ_VECTOR_ROWS_PATH, answerCommand(contracts.ReadVectorRowsRequestSchema, contracts.ReadVectorRowsResultSchema,
    request => readVectorRows(opened(), request)));
  app.all(DELETE_VECTOR_ROWS_PATH, answerCommand(contracts.DeleteVectorRowsRequestSchema, contracts.DeleteVectorRowsResultSchema,
    request => deleteVectorRows(opened(), request)));
  app.all(RETIRE_VECTOR_ROWS_PATH, answerCommand(contracts.RetireVectorRowsRequestSchema, contracts.RetireVectorRowsResultSchema,
    request => retireVectorRows(opened(), request)));

  app.all(CHECKPOINT_VECTOR_STORE_PATH, answerCommand(
    contracts.CheckpointVectorStoreRequestSchema, contracts.CheckpointVectorStoreResultSchema,
    async (_request, operation) => {
      const started = performance.now();
      const current = opened();
      const { result, bytes, largestFileBytes } = await checkpointVectorStore(current, now());
      emit(createVectorEvent("vector_store_checkpointed", operation, {
        files: result.files.length, removed: result.removed.length,
        written_rows: current.written, retired_rows: current.retired,
        bytes, largest_file_bytes: largestFileBytes, duration_ms: performance.now() - started,
      }));
      return result;
    }));

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: () => inTurn(async () => {
      const current = store;
      store = null;
      if (current !== null) await closeVectorStore(current);
    }),
  };
}

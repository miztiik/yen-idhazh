/** Which routes does the graph store listener mount, and how is each command answered or refused? */
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { checkpointGraphStore } from "./checkpoint-graph-store";
import { countGraphRecords } from "./count-graph-records";
import { createGraphEvent, type GraphEvent, type GraphEventData } from "./create-graph-event";
import {
  CHECKPOINT_GRAPH_STORE_PATH, GET_GRAPH_HEALTH_PATH, GET_GRAPH_SCHEMA_PATH, OPEN_GRAPH_STORE_PATH,
  READ_GRAPH_CHANGES_PATH, READ_GRAPH_NEIGHBOURHOOD_PATH, READ_GRAPH_NODES_PATH, RECORD_GRAPH_CHANGES_PATH,
  RESOLVE_GRAPH_IDS_PATH, RETIRE_GRAPH_RECORDS_PATH, UPSERT_GRAPH_EDGES_PATH, UPSERT_GRAPH_NODES_PATH,
  WRITE_GRAPH_ALIASES_PATH, WRITE_GRAPH_PROPOSALS_PATH,
} from "./declare-api-paths";
import {
  CheckpointGraphStoreRequestSchema, CheckpointGraphStoreResultSchema, GRAPH_CONTRACT_VERSION, GraphAliasSchema,
  GraphChangeSchema, GraphEdgeSchema, GraphHealthSchema, GraphNodeSchema, GraphProposalSchema, GraphRefusalSchema,
  OpenGraphStoreRequestSchema, OpenGraphStoreResultSchema, ReadGraphChangesRequestSchema,
  ReadGraphChangesResultSchema, ReadGraphNeighbourhoodRequestSchema, ReadGraphNeighbourhoodResultSchema,
  ReadGraphNodesRequestSchema, ReadGraphNodesResultSchema, RecordGraphChangesRequestSchema,
  RecordGraphChangesResultSchema, ResolveGraphIdsRequestSchema, ResolveGraphIdsResultSchema,
  RetireGraphRecordsRequestSchema, RetireGraphRecordsResultSchema, UpsertGraphEdgesRequestSchema,
  UpsertGraphNodesRequestSchema, UpsertGraphRecordsResultSchema, WriteGraphAliasesRequestSchema,
  WriteGraphAliasesResultSchema, WriteGraphProposalsRequestSchema, WriteGraphProposalsResultSchema,
  type GraphRefusalCode,
} from "./declare-graph-contracts";
import type { GraphConfig } from "./load-graph-config";
import { closeGraphStore, GRAPH_WORK_DIRECTORY, openGraphStore, type GraphStore } from "./open-graph-store";
import { readGraphNeighbourhood, readGraphNodes } from "./read-graph-records";
import { readGraphChanges, recordGraphChanges } from "./record-graph-changes";
import { GRAPH_REFUSAL_STATUS, GraphRefusal } from "./refuse-graph-request";
import { retireGraphRecords } from "./retire-graph-records";
import { upsertGraphEdges, upsertGraphNodes } from "./upsert-graph-records";
import { resolveGraphIds, writeGraphAliases } from "./write-graph-aliases";
import { writeGraphProposals } from "./write-graph-proposals";

export type GraphAppInputs = {
  config: GraphConfig;
  root: string;
  workDirectory?: string;
  now?: () => Date;
  writeEvent?: (event: GraphEvent) => void;
};

const NO_STORE = { "Cache-Control": "no-store" } as const;
const version = GRAPH_CONTRACT_VERSION;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function refusalCode(error: unknown): GraphRefusalCode {
  if (error instanceof GraphRefusal) return error.code;
  if (error instanceof CommandBodyError) {
    return error.status === 413 ? "GRAPH_BODY_TOO_LARGE" : "GRAPH_INVALID_REQUEST";
  }
  return "GRAPH_OPERATION_FAILED";
}

// Field paths only: a value a caller sent can be fetched text.
function describeRefusal(error: unknown): string | null {
  if (error instanceof GraphRefusal) return error.message.slice(0, 200);
  if (error instanceof z.ZodError) return `refused: ${error.issues.map(issue => issue.path.join(".")).join(", ")}`.slice(0, 200);
  return null;
}

// Error names and SQLite or network codes, never messages: a message can quote a record.
function describeCause(error: unknown): string[] {
  const chain: string[] = [];
  for (let next = error; next instanceof Error && chain.length < 4; next = next.cause) {
    const code = "code" in next && typeof next.code === "string" && /^[A-Z0-9_]+$/.test(next.code) ? ` ${next.code}` : "";
    chain.push(`${next.name}${code}`.slice(0, 80));
  }
  return chain;
}

export function createGraphApp(input: GraphAppInputs): ApiApplication {
  const { config, root } = input;
  const workDirectory = input.workDirectory ?? GRAPH_WORK_DIRECTORY;
  const now = input.now ?? (() => new Date());
  const emit = input.writeEvent ?? writeEventLine;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context, allow: string) =>
    c.json({ error: "Method not allowed" }, 405, { Allow: allow, ...NO_STORE });
  // One operation at a time, so no write lands in the middle of a checkpoint.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <Result>(work: () => Promise<Result>) => {
    const next = turn.then(work, work);
    turn = next;
    return next;
  };
  let store: GraphStore | null = null;
  const openStore = () => {
    if (store === null) throw new GraphRefusal("GRAPH_NOT_OPEN", "open a graph store first");
    return store;
  };
  const bound = (value: number, max: number, what: string) => {
    if (value > max) throw new GraphRefusal("GRAPH_INVALID_REQUEST", `${what} above the configured limit ${max}`);
  };

  function answerCommand<Command, Result>(
    path: string,
    request: z.ZodType<Command>,
    result: z.ZodType<Result>,
    handle: (command: Command, operation: OperationMetadata) => Promise<unknown>,
  ) {
    app.all(path, async c => {
      if (c.req.method !== "POST") return notAllowed(c, "POST");
      const started = performance.now();
      const operation = operationContext(c.req.raw);
      const headers = { ...NO_STORE, ...writeTraceContext(operation) };
      const refuse = (code: GraphRefusalCode, error: unknown) => {
        emit(createGraphEvent("store_graph_failed", operation, {
          code, status: GRAPH_REFUSAL_STATUS[code], detail: describeRefusal(error), cause: describeCause(error),
          duration_ms: performance.now() - started,
        }));
        return c.json(GraphRefusalSchema.parse({ version, status: "refused", code }), GRAPH_REFUSAL_STATUS[code], headers);
      };
      let command: Command;
      try {
        command = request.parse(await readOperatorCommand(c.req.raw, config.max_request_bytes, {
          ms: config.body_read_timeout_ms, onCleanupError: () => {},
        }));
      } catch (error) {
        return refuse(error instanceof SyntaxError || error instanceof z.ZodError ? "GRAPH_INVALID_REQUEST" : refusalCode(error), error);
      }
      try {
        return c.json(result.parse(await inTurn(() => handle(command, operation))) as object, 200, headers);
      } catch (error) {
        return refuse(refusalCode(error), error);
      }
    });
  }

  function reportWritten(
    operation: OperationMetadata, started: number, what: GraphEventData<"graph_records_written">["operation"],
    written: number, refused: number,
  ) {
    emit(createGraphEvent("graph_records_written", operation, {
      operation: what, written, refused, duration_ms: performance.now() - started,
    }));
  }

  app.all(GET_GRAPH_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET")
    : c.json(GraphHealthSchema.parse({ version, status: "ok", store_open: store !== null }), 200, NO_STORE));

  app.all(GET_GRAPH_SCHEMA_PATH, c => {
    if (c.req.method !== "GET") return notAllowed(c, "GET");
    const operation = (request: z.ZodType, result: z.ZodType) => ({
      request: z.toJSONSchema(request, { io: "input" }), result: z.toJSONSchema(result),
    });
    return c.json({
      version,
      open: operation(OpenGraphStoreRequestSchema, OpenGraphStoreResultSchema),
      upsert_nodes: operation(UpsertGraphNodesRequestSchema, UpsertGraphRecordsResultSchema),
      upsert_edges: operation(UpsertGraphEdgesRequestSchema, UpsertGraphRecordsResultSchema),
      write_aliases: operation(WriteGraphAliasesRequestSchema, WriteGraphAliasesResultSchema),
      resolve_ids: operation(ResolveGraphIdsRequestSchema, ResolveGraphIdsResultSchema),
      read_nodes: operation(ReadGraphNodesRequestSchema, ReadGraphNodesResultSchema),
      read_neighbourhood: operation(ReadGraphNeighbourhoodRequestSchema, ReadGraphNeighbourhoodResultSchema),
      record_changes: operation(RecordGraphChangesRequestSchema, RecordGraphChangesResultSchema),
      read_changes: operation(ReadGraphChangesRequestSchema, ReadGraphChangesResultSchema),
      write_proposals: operation(WriteGraphProposalsRequestSchema, WriteGraphProposalsResultSchema),
      retire_records: operation(RetireGraphRecordsRequestSchema, RetireGraphRecordsResultSchema),
      checkpoint: operation(CheckpointGraphStoreRequestSchema, CheckpointGraphStoreResultSchema),
      node: z.toJSONSchema(GraphNodeSchema),
      edge: z.toJSONSchema(GraphEdgeSchema),
      alias: z.toJSONSchema(GraphAliasSchema),
      change: z.toJSONSchema(GraphChangeSchema),
      proposal: z.toJSONSchema(GraphProposalSchema),
      refusal: z.toJSONSchema(GraphRefusalSchema),
    }, 200, NO_STORE);
  });

  answerCommand(OPEN_GRAPH_STORE_PATH, OpenGraphStoreRequestSchema, OpenGraphStoreResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const next = await openGraphStore({ root, directory: request.directory, workDirectory, config });
      // The new store is open before the old one goes, so a refused open leaves the old one in use.
      if (store !== null) await closeGraphStore(store);
      store = next;
      const counts = countGraphRecords(next.db);
      const total = (by: Record<string, number>) => Object.values(by).reduce((sum, count) => sum + count, 0);
      emit(createGraphEvent("graph_store_opened", operation, {
        started_empty: next.startedEmpty, nodes: total(counts.nodes), edges: total(counts.edges),
        duration_ms: performance.now() - started,
      }));
      return { version, started_empty: next.startedEmpty, counts };
    });

  answerCommand(UPSERT_GRAPH_NODES_PATH, UpsertGraphNodesRequestSchema, UpsertGraphRecordsResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      bound(request.nodes.length, config.max_batch_records, "nodes");
      const outcome = upsertGraphNodes(db, request.nodes);
      reportWritten(operation, started, "upsert_nodes", outcome.written.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(UPSERT_GRAPH_EDGES_PATH, UpsertGraphEdgesRequestSchema, UpsertGraphRecordsResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      bound(request.edges.length, config.max_batch_records, "edges");
      const outcome = upsertGraphEdges(db, request.edges);
      reportWritten(operation, started, "upsert_edges", outcome.written.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(WRITE_GRAPH_ALIASES_PATH, WriteGraphAliasesRequestSchema, WriteGraphAliasesResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      bound(request.aliases.length, config.max_batch_records, "aliases");
      const outcome = writeGraphAliases(db, request.aliases);
      reportWritten(operation, started, "write_aliases", outcome.written.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(RESOLVE_GRAPH_IDS_PATH, ResolveGraphIdsRequestSchema, ResolveGraphIdsResultSchema,
    async request => {
      const { db } = openStore();
      bound(request.ids.length, config.max_read_records, "ids");
      return { version, ids: resolveGraphIds(db, request.ids) };
    });

  answerCommand(READ_GRAPH_NODES_PATH, ReadGraphNodesRequestSchema, ReadGraphNodesResultSchema,
    async request => {
      const { db } = openStore();
      bound("ids" in request ? request.ids.length : request.limit, config.max_read_records, "nodes");
      return { version, ...readGraphNodes(db, request) };
    });

  answerCommand(READ_GRAPH_NEIGHBOURHOOD_PATH, ReadGraphNeighbourhoodRequestSchema,
    ReadGraphNeighbourhoodResultSchema, async request => {
      const { db } = openStore();
      bound(request.limit, config.max_read_records, "nodes");
      bound(request.depth, config.max_neighbourhood_depth, "depth");
      return { version, ...readGraphNeighbourhood(db, request) };
    });

  answerCommand(RECORD_GRAPH_CHANGES_PATH, RecordGraphChangesRequestSchema, RecordGraphChangesResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      bound(request.changes.length, config.max_batch_records, "changes");
      const outcome = recordGraphChanges(db, request.changes);
      reportWritten(operation, started, "record_changes", outcome.recorded.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(READ_GRAPH_CHANGES_PATH, ReadGraphChangesRequestSchema, ReadGraphChangesResultSchema,
    async request => {
      const open = openStore();
      bound(request.limit, config.max_read_records, "changes");
      return { version, ...await readGraphChanges(open.db, open.directory, request) };
    });

  answerCommand(WRITE_GRAPH_PROPOSALS_PATH, WriteGraphProposalsRequestSchema, WriteGraphProposalsResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      bound(request.proposals.length, config.max_batch_records, "proposals");
      bound(request.checked_ids.length, config.max_batch_records, "checked ids");
      const outcome = writeGraphProposals(db, request, now().toISOString());
      reportWritten(operation, started, "write_proposals", outcome.proposals.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(RETIRE_GRAPH_RECORDS_PATH, RetireGraphRecordsRequestSchema, RetireGraphRecordsResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { db } = openStore();
      const asked = request.ids.length + request.history_only_ids.length;
      bound(asked, config.max_batch_records, "ids");
      const outcome = retireGraphRecords(db, request, now().toISOString());
      reportWritten(operation, started, "retire_records", asked - outcome.refused.length, outcome.refused.length);
      return { version, ...outcome };
    });

  answerCommand(CHECKPOINT_GRAPH_STORE_PATH, CheckpointGraphStoreRequestSchema, CheckpointGraphStoreResultSchema,
    async (request, operation) => {
      const started = performance.now();
      const { bytes, ...outcome } = await checkpointGraphStore(openStore(), request, now());
      emit(createGraphEvent("graph_store_checkpointed", operation, {
        integrity: outcome.integrity, violation_count: outcome.violation_count,
        change_files: outcome.change_files.length, removed_files: outcome.removed_files.length, bytes,
        duration_ms: performance.now() - started,
      }));
      return { version, ...outcome };
    });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    // In turn, so a stop waits for a write or checkpoint already running.
    close: () => inTurn(async () => {
      const open = store;
      store = null;
      if (open !== null) await closeGraphStore(open);
    }),
  };
}

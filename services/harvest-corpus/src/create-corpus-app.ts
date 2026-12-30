/** Mount the scratch-only harvest operation and read-only process and schema operations. */
import { Hono } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { CORPUS_VERSION, CorpusSealSchema, HarvestCorpusRequestSchema } from "./declare-corpus-contracts";
import type { CorpusStartup } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";
import { createCorpusEvent, createCorpusRefusal, emitCorpusEvent } from "./create-corpus-event";
import type { CorpusDiagnostic } from "./create-corpus-event";
import { runCorpusOperation } from "./run-corpus-operation";
import { publishCorpusOperation } from "./publish-corpus-operation";

// This date identifies the HTTP protocol independently of saved payload dates.
export const CORPUS_API_PREFIX = "/api/2026-12-06";
export const PREPARE_CORPUS_UPDATE_PATH = `${CORPUS_API_PREFIX}/prepare-corpus-update`;
export const HARVEST_CORPUS_PATH = `${CORPUS_API_PREFIX}/harvest-corpus`;
export const PUBLISH_CORPUS_PATH = `${CORPUS_API_PREFIX}/harvest-and-publish-corpus`;
export const CORPUS_LEASE_HEADER = "x-idhazh-corpus-lease";
export const CORPUS_HEALTH_PATH = `${CORPUS_API_PREFIX}/get-corpus-health`;
export const CORPUS_SCHEMA_PATH = `${CORPUS_API_PREFIX}/get-corpus-schema`;

export function createCorpusApp(input: {
  root: string; startup: CorpusStartup; settings: CorpusSettings; writeEvent?: (event: CorpusDiagnostic) => void;
}): ApiApplication {
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const cancellation = new AbortController();
  let consumed = false;
  let work: Promise<unknown> | undefined;
  const { settings } = input;
  const sink = input.writeEvent ?? writeEventLine;
  app.all(CORPUS_HEALTH_PATH, c => c.req.method === "GET"
    ? c.json({ version: CORPUS_VERSION, status: "ok", work_accepted: consumed, limits: settings }, 200, { "Cache-Control": "no-store" })
    : c.json({ code: "METHOD_NOT_ALLOWED" }, 405, { Allow: "GET" }));
  app.all(CORPUS_SCHEMA_PATH, c => c.req.method === "GET"
    ? c.json({ request: z.toJSONSchema(HarvestCorpusRequestSchema), result: z.toJSONSchema(CorpusSealSchema) }, 200, { "Cache-Control": "no-store" })
    : c.json({ code: "METHOD_NOT_ALLOWED" }, 405, { Allow: "GET" }));
  const publication = input.startup.publication;
  app.on("ALL", publication === undefined ? [PREPARE_CORPUS_UPDATE_PATH, HARVEST_CORPUS_PATH] : [PUBLISH_CORPUS_PATH], async c => {
    if (c.req.method !== "POST") return c.json({ code: "METHOD_NOT_ALLOWED" }, 405, { Allow: "POST" });
    if (publication !== undefined && (c.req.header("origin") !== undefined
      || c.req.header(CORPUS_LEASE_HEADER) !== publication.lease)) {
      return c.json({ code: "FORBIDDEN" }, 403, { "Cache-Control": "no-store" });
    }
    const parent = readTraceContext({
      traceparent: c.req.header("traceparent"), tracestate: c.req.header("tracestate"),
    });
    const context = parent === undefined ? createRootContext() : createChildContext(parent);
    const headers = { "Cache-Control": "no-store", ...writeTraceContext(context) };
    const refuse = (code: Parameters<typeof createCorpusRefusal>[1], status: number) => {
      emitCorpusEvent(settings, createCorpusRefusal(context, code, status), sink);
    };
    let raw: unknown;
    try {
      raw = await readOperatorCommand(c.req.raw, settings.max_request_bytes, {
        ms: settings.body_read_timeout_ms,
        onCleanupError: () => refuse("BODY_CLEANUP_FAILED", 400),
      });
    } catch (error) {
      const status = error instanceof CommandBodyError ? error.status : error instanceof SyntaxError ? 400 : 500;
      refuse(status === 413 ? "REQUEST_TOO_LARGE" : "INVALID_REQUEST", status);
      return c.json({ code: status === 413 ? "REQUEST_TOO_LARGE" : "INVALID_REQUEST" }, status, headers);
    }
    const parsed = HarvestCorpusRequestSchema.safeParse(raw);
    if (!parsed.success || (parsed.data.force_add && input.startup.import_file === undefined)) {
      refuse("INVALID_REQUEST", 400);
      return c.json({ code: "INVALID_REQUEST" }, 400, headers);
    }
    if (consumed) { refuse("WORK_ALREADY_ACCEPTED", 409); return c.json({ code: "WORK_ALREADY_ACCEPTED" }, 409, headers); }
    consumed = true;
    c.env?.disableIdleTimeout?.();
    // An HTTP disconnect must not interrupt confirmation of an admitted push.
    const signal = publication === undefined ? AbortSignal.any([cancellation.signal, c.req.raw.signal]) : cancellation.signal;
    const operation = (publication === undefined ? runCorpusOperation : publishCorpusOperation)({
      ...input, ...(parsed.data.max_items === undefined ? {} : { maxItems: parsed.data.max_items }),
      force: parsed.data.force_add ?? false, signal,
    });
    work = operation;
    try {
      const seal = await operation;
      emitCorpusEvent(settings, createCorpusEvent(context, seal.observation), sink);
      return c.json(seal, seal.observation.status === "failed" ? 422 : 200, headers);
    } catch {
      refuse("TERMINAL_EVIDENCE_UNAVAILABLE", 500);
      return c.json({ code: "CORPUS_TERMINAL_EVIDENCE_UNAVAILABLE" }, 500, headers);
    }
  });
  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, { "Cache-Control": "no-store" }));
  return {
    maxRequestBodyBytes: settings.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => {
      cancellation.abort();
      if (work !== undefined) await work;
    },
  };
}

/** Mount the publication decision, health and schema operations on one Hono application. */
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createPublishedCodeComparer } from "./compare-published-code";
import type { GitRun } from "./compare-published-code";
import { createGhEvidenceSource, GithubEvidenceError } from "./create-gh-evidence-source";
import type { GhRun } from "./create-gh-evidence-source";
import { createPagesEvent, writePagesEvent } from "./create-pages-event";
import type { PagesDiagnosticEvent } from "./create-pages-event";
import { decidePublication } from "./decide-publication";
import { DECIDE_PUBLICATION_PATH, GET_PAGES_HEALTH_PATH, GET_PAGES_SCHEMA_PATH } from "./declare-api-paths";
import {
  DecidePublicationRequestSchema, DecidePublicationResultSchema, PAGES_CONTRACT_VERSION, PagesHealthSchema,
  PagesRefusalSchema,
} from "./declare-publication-contracts";
import type { PagesRefusalCode } from "./declare-publication-contracts";
import { findPublicationEvidence } from "./find-ci-evidence";
import type { PagesConfig } from "./load-pages-config";

export type PagesAppInputs = {
  config: PagesConfig;
  gh: GhRun;
  git: GitRun;
  writeEvent?: (event: PagesDiagnosticEvent) => void;
};

type Refusal = Readonly<{ code: PagesRefusalCode; status: 400 | 413 | 500 | 502; http_status: number | null }>;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function describeRefusal(error: unknown): Refusal {
  if (error instanceof GithubEvidenceError) return { code: error.code, status: 502, http_status: error.httpStatus };
  if (error instanceof CommandBodyError) {
    return { code: error.status === 413 ? "PAGES_BODY_TOO_LARGE" : "PAGES_INVALID_REQUEST", status: error.status, http_status: null };
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return { code: "PAGES_INVALID_REQUEST", status: 400, http_status: null };
  }
  return { code: "PAGES_DECISION_FAILED", status: 500, http_status: null };
}

export function createPagesApp(input: PagesAppInputs): ApiApplication {
  const { config, gh, git } = input;
  const write = input.writeEvent ?? ((event: PagesDiagnosticEvent) => { console.error(JSON.stringify(event)); });
  const emit = (event: PagesDiagnosticEvent) => writePagesEvent(config.logging, write, event);
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const noStore = { "Cache-Control": "no-store" };
  const notAllowed = (c: Context, allow: string) => c.json({ error: "Method not allowed" }, 405, { Allow: allow, ...noStore });

  app.all(GET_PAGES_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET") : c.json(PagesHealthSchema.parse({
    version: PAGES_CONTRACT_VERSION, status: "ok",
    limits: { max_request_bytes: config.max_request_bytes, body_read_timeout_ms: config.body_read_timeout_ms },
  }), 200, noStore));

  app.all(GET_PAGES_SCHEMA_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET") : c.json({
    version: PAGES_CONTRACT_VERSION,
    decide: {
      request: z.toJSONSchema(DecidePublicationRequestSchema),
      result: z.toJSONSchema(DecidePublicationResultSchema),
      refusal: z.toJSONSchema(PagesRefusalSchema),
    },
  }, 200, noStore));

  app.all(DECIDE_PUBLICATION_PATH, async c => {
    if (c.req.method !== "POST") return notAllowed(c, "POST");
    const started = performance.now();
    const context = operationContext(c.req.raw);
    const headers = { ...noStore, ...writeTraceContext(context) };
    try {
      const request = DecidePublicationRequestSchema.parse(await readOperatorCommand(c.req.raw, config.max_request_bytes, {
        ms: config.body_read_timeout_ms, onCleanupError: () => {},
      }));
      // Evidence reads and a fetch of an older commit can outlast the listener's idle timeout.
      c.env?.disableIdleTimeout?.();
      const source = createGhEvidenceSource({ run: gh, repository: request.repository, settings: config.ci_evidence });
      const sameCode = createPublishedCodeComparer({
        git, dataOnly: config.data_only,
        unusable: (reason, commit) => emit(createPagesEvent("pages_publication_evidence_unusable", context, { reason, commit })),
      });
      const result = DecidePublicationResultSchema.parse(await decidePublication({
        request, sameCode, readEvidence: () => findPublicationEvidence(source, request.default_branch),
      }));
      emit(createPagesEvent("pages_publication_decided", context, {
        publish: result.publish, ref: result.ref, reason_code: result.reason_code,
        evidence_conclusion: result.evidence?.conclusion ?? null,
        checked: result.evidence?.checked ?? null, deployed: result.evidence?.deployed ?? null,
        duration_ms: Math.max(0, performance.now() - started),
      }));
      return c.json(result, 200, headers);
    } catch (error) {
      const refusal = describeRefusal(error);
      emit(createPagesEvent("pages_publication_failed", context, {
        code: refusal.code, status: refusal.status, http_status: refusal.http_status,
        duration_ms: Math.max(0, performance.now() - started),
      }));
      return c.json(PagesRefusalSchema.parse({ version: PAGES_CONTRACT_VERSION, status: "refused", code: refusal.code }),
        refusal.status, headers);
    }
  });

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, noStore));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}

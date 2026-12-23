/** How is one JSON command read, answered or safely refused on the publication listener? */
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createPagesEvent } from "./create-pages-event";
import type { PagesDiagnosticEvent } from "./create-pages-event";
import { GithubEvidenceError } from "./create-gh-evidence-source";
import { PAGES_CONTRACT_VERSION, PagesRefusalSchema } from "./declare-publication-contracts";
import type { PagesRefusalCode } from "./declare-publication-contracts";
import type { PagesConfig } from "./load-pages-config";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export type PagesCommand = Readonly<{
  operation: OperationMetadata;
  emit: (event: PagesDiagnosticEvent) => void;
  elapsed_ms: () => number;
}>;

type Refusal = Readonly<{ code: PagesRefusalCode; status: 400 | 413 | 500 | 502; http_status: number | null }>;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function describeRefusal(error: unknown, failure: PagesRefusalCode): Refusal {
  if (error instanceof GithubEvidenceError) return { code: error.code, status: 502, http_status: error.httpStatus };
  if (error instanceof CommandBodyError) {
    return { code: error.status === 413 ? "PAGES_BODY_TOO_LARGE" : "PAGES_INVALID_REQUEST", status: error.status, http_status: null };
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return { code: "PAGES_INVALID_REQUEST", status: 400, http_status: null };
  }
  return { code: failure, status: 500, http_status: null };
}

export function answerCommand<Command, Result extends object>(input: {
  config: PagesConfig;
  emit: (event: PagesDiagnosticEvent) => void;
  request: z.ZodType<Command>;
  failure: PagesRefusalCode;
  handle: (request: Command, command: PagesCommand) => Promise<Result>;
}) {
  return async (c: Context<{ Bindings: ApiBindings }>): Promise<Response> => {
    if (c.req.method !== "POST") return c.json({ error: "Method not allowed" }, 405, { Allow: "POST", ...NO_STORE });
    const started = performance.now();
    const operation = operationContext(c.req.raw);
    const headers = { ...NO_STORE, ...writeTraceContext(operation) };
    const elapsed_ms = () => Math.max(0, performance.now() - started);
    try {
      const request = input.request.parse(await readOperatorCommand(c.req.raw, input.config.max_request_bytes, {
        ms: input.config.body_read_timeout_ms, onCleanupError: () => {},
      }));
      // Evidence reads, a fetch of an older commit or a push can outlast the listener's idle timeout.
      c.env?.disableIdleTimeout?.();
      return c.json(await input.handle(request, { operation, emit: input.emit, elapsed_ms }), 200, headers);
    } catch (error) {
      const refusal = describeRefusal(error, input.failure);
      input.emit(createPagesEvent("pages_publication_failed", operation, {
        code: refusal.code, status: refusal.status, http_status: refusal.http_status, duration_ms: elapsed_ms(),
      }));
      return c.json(PagesRefusalSchema.parse({ version: PAGES_CONTRACT_VERSION, status: "refused", code: refusal.code }),
        refusal.status, headers);
    }
  };
}

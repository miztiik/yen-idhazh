/** How is one JSON command read, answered or safely refused on the live telemetry listener? */
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { PeriodMaintenanceFailure } from "@idhazh/ledger-file-writer";
import type { ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createLiveEvent } from "./create-live-event";
import type { LiveDiagnosticEvent } from "./create-live-event";
import { LIVE_CONTRACT_VERSION, LiveRefusalSchema } from "./declare-live-contracts";
import type { LiveRefusalCode } from "./declare-live-contracts";
import type { LiveConfig } from "./load-live-config";
import { RefusedBranchError } from "./push-live-snapshot";
import { LiveGitError } from "./run-git";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export type LiveCommand = Readonly<{
  operation: OperationMetadata;
  emit: (event: LiveDiagnosticEvent) => void;
  elapsed_ms: () => number;
}>;

type Refusal = Readonly<{ code: LiveRefusalCode; status: 400 | 409 | 413 | 500 }>;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function describeRefusal(error: unknown, failure: LiveRefusalCode): Refusal {
  if (error instanceof RefusedBranchError) return { code: "LIVE_BRANCH_REFUSED", status: 409 };
  if (error instanceof CommandBodyError) {
    return { code: error.status === 413 ? "LIVE_BODY_TOO_LARGE" : "LIVE_INVALID_REQUEST", status: error.status };
  }
  return { code: failure, status: 500 };
}

function describeCause(error: unknown): string[] {
  const chain: string[] = [];
  for (let next = error; next instanceof Error && chain.length < 4; next = next.cause) {
    const codes = next instanceof LiveGitError ? ` ${next.command} ${next.exitCode}`
      : next instanceof PeriodMaintenanceFailure ? ` ${next.stage} ${next.code}` : "";
    chain.push(`${next.name}${codes}`.slice(0, 80));
  }
  return chain;
}

export function answerCommand<Command, Result extends object>(input: {
  config: LiveConfig;
  emit: (event: LiveDiagnosticEvent) => void;
  request: z.ZodType<Command>;
  failure: LiveRefusalCode;
  handle: (request: Command, command: LiveCommand) => Promise<Result>;
}) {
  return async (c: Context<{ Bindings: ApiBindings }>): Promise<Response> => {
    if (c.req.method !== "POST") return c.json({ error: "Method not allowed" }, 405, { Allow: "POST", ...NO_STORE });
    const started = performance.now();
    const operation = operationContext(c.req.raw);
    const headers = { ...NO_STORE, ...writeTraceContext(operation) };
    const elapsed_ms = () => Math.max(0, performance.now() - started);
    const refuse = (refusal: Refusal, error: unknown) => {
      input.emit(createLiveEvent("live_telemetry_failed", operation,
        { ...refusal, cause: describeCause(error), duration_ms: elapsed_ms() }));
      return c.json(LiveRefusalSchema.parse({ version: LIVE_CONTRACT_VERSION, status: "refused", code: refusal.code }),
        refusal.status, headers);
    };
    let request: Command;
    try {
      request = input.request.parse(await readOperatorCommand(c.req.raw, input.config.max_request_bytes, {
        ms: input.config.body_read_timeout_ms, onCleanupError: () => {},
      }));
    } catch (error) {
      return refuse(error instanceof SyntaxError || error instanceof z.ZodError
        ? { code: "LIVE_INVALID_REQUEST", status: 400 }
        : describeRefusal(error, input.failure), error);
    }
    try {
      // A build or a push can outlast the listener's idle timeout.
      c.env?.disableIdleTimeout?.();
      return c.json(await input.handle(request, { operation, emit: input.emit, elapsed_ms }), 200, headers);
    } catch (error) {
      return refuse(describeRefusal(error, input.failure), error);
    }
  };
}

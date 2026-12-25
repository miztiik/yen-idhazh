/** How does one HTTP request return only a bounded summary with its own trace carriers? */
import { performance } from "node:perf_hooks";
import { createChildContext, createRootContext } from "@idhazh/common-contracts/create-operation-context";
import { createCloudEvent } from "@idhazh/common-contracts/create-cloud-event";
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts/propagate-trace-context";
import type { OperationMetadata } from "@idhazh/common-contracts/schemas/operation-metadata";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { SUMMARY_GENERATOR_EVENT_SOURCE } from "../declare-event-source.js";
import { GeneratorLoggingSchema, type GeneratorConfig } from "../config/load-generator-config.js";
import type { CompletionClient, ModelRuntime } from "../config/load-model-runtime.js";
import { SummarizeRequestSchema } from "../schemas/request-payload.schema.js";
import { summarizeText } from "../services/summarize-text.service.js";
import { BodyLimitError, cancelResponseBody, isHttpTimeout, readBoundedText } from "./read-http-body.js";
import { GENERATE_SUMMARY_PATH, SUMMARY_GENERATOR_HEALTH_PATH } from "./api-paths.js";

export type SummaryHandlerOptions = {
  config: GeneratorConfig;
  runtime: ModelRuntime;
  systemPrompt: string;
  connectModel: (context: OperationMetadata, signal: AbortSignal) => CompletionClient;
  writeEvent?: (event: unknown) => void;
};
const failureDiagnostic = z.object({
  kind: z.enum(["validation", "invalid_json", "body_limit", "timeout", "caller_cancelled", "native_failure"]),
  issue_code: z.nativeEnum(z.ZodIssueCode).optional(),
  issue_path: z.array(z.union([z.string(), z.number()])).optional(),
  expected_type: z.nativeEnum(z.ZodParsedType).optional(),
  received_type: z.nativeEnum(z.ZodParsedType).optional(),
}).strict();
const diagnostic = z.object({
  code: z.string(),
  duration_ms: z.number().nonnegative().finite(),
  prompt_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  failure: failureDiagnostic.optional(),
}).strict();

function describeFailure(error: unknown): z.infer<typeof failureDiagnostic> {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return {
      kind: "validation", issue_code: issue?.code, issue_path: issue?.path,
      ...(issue?.code === "invalid_type" ? {
        expected_type: issue.expected, received_type: issue.received,
      } : {}),
    };
  }
  if (error instanceof SyntaxError) return { kind: "invalid_json" };
  if (error instanceof BodyLimitError) return { kind: "body_limit" };
  if (isHttpTimeout(error) || error instanceof ServingApiError && error.code === "MODEL_TIMED_OUT") {
    return { kind: "timeout" };
  }
  return { kind: "native_failure" };
}

export function createSummaryHandler(options: SummaryHandlerOptions) {
  return async (request: Request): Promise<Response> => {
    const incoming = readTraceContext(Object.fromEntries(request.headers));
    const context = incoming ? createChildContext(incoming) : createRootContext();
    const headers = { "Content-Type": "application/json", ...writeTraceContext(context) };
    const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers });
    const started = performance.now();
    const emit = (code: string, promptSha256?: string, failure?: z.infer<typeof failureDiagnostic>) => {
      const levels = GeneratorLoggingSchema.shape.level.options;
      const level = code === "SUMMARY_GENERATOR_COMPLETED" ? "INFO" :
        code === "GENERATE_SUMMARY_FAILED" ? "ERROR" : "WARNING";
      if (levels.indexOf(level) < levels.indexOf(options.config.logging.level)) return;
      const data = {
        code, duration_ms: performance.now() - started,
        ...(promptSha256 === undefined ? {} : { prompt_sha256: promptSha256 }),
        ...(failure === undefined ? {} : { failure }),
      };
      const event = createCloudEvent({
        source: SUMMARY_GENERATOR_EVENT_SOURCE, type: code, context, data,
        parseData: value => diagnostic.parse(value),
      });
      const line = JSON.stringify(event);
      if (Buffer.byteLength(line, "utf8") > options.config.logging.max_event_bytes) {
        throw new Error("The diagnostic envelope exceeds its configured allowance.");
      }
      (options.writeEvent ?? (value => console.error(recordEventLine(value))))(event);
    };
    const path = new URL(request.url).pathname;
    if (path === SUMMARY_GENERATOR_HEALTH_PATH && request.method !== "GET"
      || path === GENERATE_SUMMARY_PATH && request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }), {
        status: 405,
        headers: { ...headers, Allow: path === SUMMARY_GENERATOR_HEALTH_PATH ? "GET" : "POST" },
      });
    }
    if (path === SUMMARY_GENERATOR_HEALTH_PATH) {
      return reply({ status: "ok", version: options.config.version }, 200);
    }
    if (path !== GENERATE_SUMMARY_PATH) {
      return reply({ error: "Not found.", code: "NOT_FOUND" }, 404);
    }
    const fail = (
      code: string, status: number, message: string, failure?: z.infer<typeof failureDiagnostic>,
    ) => {
      try {
        emit(code, undefined, failure);
      } catch {
        return reply({ error: "Summary diagnostics could not be recorded.", code: "GENERATE_SUMMARY_FAILED" }, 500);
      }
      return reply({ error: message, code }, status);
    };
    const deadline = new AbortController();
    const timeout = setTimeout(() => deadline.abort(), options.config.body_read_timeout_ms);
    let text: string;
    try {
      const declaredBytes = request.headers.get("content-length");
      if (declaredBytes !== null && /^\d+$/.test(declaredBytes)
        && Number(declaredBytes) > options.config.max_request_bytes) {
        try {
          await cancelResponseBody(request.body, AbortSignal.any([request.signal, deadline.signal]));
        } catch (cause) {
          throw new BodyLimitError("request", { cause });
        }
        throw new BodyLimitError("request");
      }
      text = await readBoundedText(request.body, options.config.max_request_bytes,
        AbortSignal.any([request.signal, deadline.signal]), "request");
    } catch (error) {
      if (error instanceof BodyLimitError) return fail("REQUEST_TOO_LARGE", 413, "The request is too large.");
      if (deadline.signal.aborted) return fail("REQUEST_BODY_TIMEOUT", 408, "The request body timed out.");
      return fail("INVALID_REQUEST", 400, "The summary request is invalid.");
    } finally {
      clearTimeout(timeout);
    }
    let input: z.infer<typeof SummarizeRequestSchema>;
    try {
      input = SummarizeRequestSchema.parse(JSON.parse(text));
    } catch {
      return fail("INVALID_REQUEST", 400, "The summary request contains invalid or unsupported fields.");
    }
    try {
      const result = await summarizeText(input, options.connectModel(context, request.signal),
        options.runtime, options.systemPrompt, options.config, request.signal);
      emit("SUMMARY_GENERATOR_COMPLETED", result.prompt_sha256);
      return reply(result, 200);
    } catch (error) {
      if (error instanceof BodyLimitError && error.boundary === "request"
        || error instanceof ServingApiError && error.code === "REQUEST_TOO_LARGE") {
        return fail("REQUEST_TOO_LARGE", 413, "The native summary request is too large.");
      }
      return fail("GENERATE_SUMMARY_FAILED", 500, "The summary could not be generated.",
        request.signal.aborted ? { kind: "caller_cancelled" } : describeFailure(error));
    }
  };
}

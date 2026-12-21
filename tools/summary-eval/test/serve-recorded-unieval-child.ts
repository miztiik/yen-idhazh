/** Serve recorded UniEval health, evaluation, and CloudEvents over a real loopback socket for caller tests. */
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import {
  SUMMARY_EVALUATOR_HEALTH_PATH,
  SUMMARY_EVALUATOR_SERVER_VERSION,
  UNIEVAL_EVALUATE_PATH,
  UNIEVAL_HEALTH_PATH,
  UNIEVAL_RESULT_VERSION,
  UNIEVAL_VERSION,
  UnievalModelIdentitySchema,
  UnievalRequestSchema,
} from "../src/contracts/unieval-wire.schema";

const repoRoot = Bun.argv[2]!;
const port = Number(Bun.argv[3]!);
const mode = Bun.argv[4] ?? "ok";
const logDirRel = Bun.argv[5] ?? null;

const serviceInstanceId = randomUUID();
const workerPid = process.pid + 100_000;
const serviceOperation = createRootContext();

const rawIdentity: unknown = JSON.parse(
  readFileSync(join(repoRoot, "tests", "fixtures", "unieval-evaluator", "model-identity.json"), "utf8"),
);
const modelIdentity = UnievalModelIdentitySchema.parse(rawIdentity);

const logFilename = logDirRel !== null ? `fastapi-server_unieval_2026_12_17_test_1.log` : null;
let logAvailable = false;
if (logDirRel !== null && logFilename !== null) {
  try {
    mkdirSync(join(repoRoot, logDirRel), { recursive: true });
    appendFileSync(join(repoRoot, logDirRel, logFilename), "", "utf8");
    logAvailable = true;
  } catch {
    logAvailable = false;
  }
}

function emitDiagnostic(
  component: "api" | "unieval",
  action: "started" | "ready" | "completed" | "stopped" | "failed",
  level: "INFO" | "ERROR",
  carrier?: Record<string, string>,
): void {
  const envelope = {
    specversion: "1.0",
    id: randomUUID(),
    source: "/fastapi-server",
    type: `fastapi-server.${component}.${action}`,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    ...(carrier ?? {}),
    data: {
      component,
      action,
      level,
      code: level === "ERROR" ? "MODEL_SCORING_FAILED" : null,
      execution_id: null,
      duration_ms: null,
      log_file: null,
    },
  };
  const line = `${JSON.stringify(envelope)}\n`;
  process.stderr.write(line);
  if (logAvailable && logDirRel !== null && logFilename !== null) {
    appendFileSync(join(repoRoot, logDirRel, logFilename), line, "utf8");
  }
}

if (mode === "crash-startup") {
  emitDiagnostic("api", "failed", "ERROR", writeTraceContext(serviceOperation));
  process.exit(1);
}

emitDiagnostic("api", "started", "INFO", writeTraceContext(serviceOperation));

const workerIdentity = {
  generation: 1,
  pid: workerPid,
  start_ticks: "987654",
  pin_unavailable_reason: null,
};

const unievalHealth = {
  version: UNIEVAL_VERSION,
  service_instance_id: serviceInstanceId,
  status: mode === "fail-health" ? "failed" : "ready",
  model: mode === "fail-health" ? null : modelIdentity,
  worker: mode === "fail-health" ? null : workerIdentity,
  queue_depth: 0,
  queue_capacity: 8,
  failure_code: mode === "fail-health" ? "MODEL_LOAD_FAILED" : null,
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const incomingCarrier: Record<string, string> = {};
    const tp = req.headers.get("traceparent");
    const ts = req.headers.get("tracestate");
    if (tp !== null) incomingCarrier.traceparent = tp;
    if (ts !== null) incomingCarrier.tracestate = ts;
    const parentOp = readTraceContext(incomingCarrier);
    const receivingOp = parentOp ? createChildContext(parentOp) : createRootContext();
    const responseHeaders = {
      "content-type": "application/json",
      ...writeTraceContext(receivingOp),
    };

    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === SUMMARY_EVALUATOR_HEALTH_PATH) {
      const status = unievalHealth.status === "ready" ? "ready" : "failed";
      return new Response(
        JSON.stringify({
          version: SUMMARY_EVALUATOR_SERVER_VERSION,
          service_instance_id: serviceInstanceId,
          enabled_routes: ["unieval"],
          status,
          unieval: unievalHealth,
          log_file: logFilename,
          log_available: logAvailable,
        }),
        { status: status === "ready" ? 200 : 503, headers: responseHeaders },
      );
    }

    if (req.method === "GET" && url.pathname === UNIEVAL_HEALTH_PATH) {
      return new Response(
        JSON.stringify(unievalHealth),
        { status: unievalHealth.status === "ready" ? 200 : 503, headers: responseHeaders },
      );
    }

    if (req.method === "POST" && url.pathname === UNIEVAL_EVALUATE_PATH) {
      const rawBody: unknown = await req.json();
      const parsedReq = UnievalRequestSchema.parse(rawBody);
      const refHash = parsedReq.reference_summary_text !== undefined
        ? createHash("sha256").update(parsedReq.reference_summary_text, "utf8").digest("hex")
        : null;
      const evalRel = parsedReq.evaluate_relevance ?? false;
      const skipReason = !evalRel ? "disabled" : refHash === null ? "reference_not_supplied" : null;
      const consistencyMode = parsedReq.consistency_source_mode ?? "full_source_prompt";
      const sourceChars = Array.from(parsedReq.source_text).length;

      if (mode === "fail-evaluate") {
        emitDiagnostic("unieval", "failed", "ERROR", writeTraceContext(receivingOp));
        return new Response(
          JSON.stringify({
            version: UNIEVAL_RESULT_VERSION,
            status: "failed",
            execution_id: randomUUID(),
            request_id: parsedReq.request_id ?? randomUUID(),
            correlation_id: parsedReq.correlation_id ?? randomUUID(),
            reference_summary_sha256: refHash,
            relevance_skip_reason: skipReason,
            model: modelIdentity,
            worker: workerIdentity,
            effective_settings: {
              consistency_source_mode: consistencyMode,
              evaluate_relevance: evalRel,
              max_input_tokens: 6144,
              source_window_tokens: 512,
              source_overlap_tokens: 64,
              max_source_windows: 256,
              max_comparisons: 4096,
              source_budget_tokens: consistencyMode === "full_source_prompt" ? null : 480,
            },
            scores: { fluency: null, coherence: null, consistency: null, relevance: null },
            work: {
              fluency: { planned: 1, completed: 0 },
              coherence: { planned: 1, completed: 0 },
              consistency: { planned: 1, completed: 0 },
              relevance: { planned: null, completed: 0 },
              summary_sentences: 1,
              source_characters: sourceChars,
              source_spans: [{ start: 0, end: sourceChars }],
            },
            timings_ms: { queue_wait: 1, scoring: 2, total: 3 },
            errors: [
              {
                code: "MODEL_SCORING_FAILED",
                dimension: "fluency",
                index: 0,
                message: "The scoring model could not finish the window.",
                input_tokens: null,
                allowed_tokens: null,
              },
            ],
          }),
          { status: 500, headers: responseHeaders },
        );
      }

      emitDiagnostic("unieval", "completed", "INFO", writeTraceContext(receivingOp));
      return new Response(
        JSON.stringify({
          version: UNIEVAL_RESULT_VERSION,
          status: "complete",
          execution_id: randomUUID(),
          request_id: parsedReq.request_id ?? randomUUID(),
          correlation_id: parsedReq.correlation_id ?? randomUUID(),
          reference_summary_sha256: refHash,
          relevance_skip_reason: skipReason,
          model: modelIdentity,
          worker: workerIdentity,
          effective_settings: {
            consistency_source_mode: consistencyMode,
            evaluate_relevance: evalRel,
            max_input_tokens: 6144,
            source_window_tokens: 512,
            source_overlap_tokens: 64,
            max_source_windows: 256,
            max_comparisons: 4096,
            source_budget_tokens: consistencyMode === "full_source_prompt" ? null : 480,
          },
          scores: {
            fluency: 0.91,
            coherence: 0.88,
            consistency: 0.93,
            relevance: skipReason === null ? 0.86 : null,
          },
          work: {
            fluency: { planned: 1, completed: 1 },
            coherence: { planned: 1, completed: 1 },
            consistency: { planned: 1, completed: 1 },
            relevance: skipReason === null ? { planned: 1, completed: 1 } : { planned: null, completed: 0 },
            summary_sentences: 1,
            source_characters: sourceChars,
            source_spans: [{ start: 0, end: sourceChars }],
          },
          timings_ms: { queue_wait: 1.2, scoring: 14.5, total: 15.7 },
          errors: [],
        }),
        { status: 200, headers: responseHeaders },
      );
    }

    return new Response("Not Found", { status: 404 });
  },
});

emitDiagnostic("api", "ready", "INFO", writeTraceContext(serviceOperation));

const shutdown = () => {
  void server.stop(true).finally(() => {
    emitDiagnostic("api", "stopped", "INFO", writeTraceContext(serviceOperation));
    process.exit(0);
  });
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

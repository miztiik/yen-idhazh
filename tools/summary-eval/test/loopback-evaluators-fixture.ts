/** Provide a real loopback HTTP faithfulness-scorer supervisor backed by recorded HHEM fixtures. */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { SERVER_EVIDENCE_VERSION, serverLogFilename } from "@idhazh/serve-pipeline-apis/evidence";
import {
  EVALUATE_FAITHFULNESS_PATH,
  EvaluateFaithfulnessRequestSchema,
  FAITHFULNESS_EVALUATE_VERSION,
  FAITHFULNESS_HEALTH_PATH,
  FAITHFULNESS_LEASE_HEADER,
  FaithfulnessEvaluatorBindingSchema,
  FaithfulnessModelIdentitySchema,
} from "../src/contracts/faithfulness-wire.schema";
import type { FaithfulnessSupervisorFn } from "../src/supervise-faithfulness-api";
import { writeTextAtomic } from "../src/write-atomic-result";

export async function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer();
    srv.once("error", rejectPort);
    srv.listen({ host: "127.0.0.1", port: 0 }, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      srv.close(err => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

export function createLoopbackFaithfulnessSupervisor(
  fixtureRoot: string,
  mode: "ok" | "fail-evaluate" | "fail-startup" | "wrong-correlation" = "ok",
): FaithfulnessSupervisorFn {
  const inputsRaw = JSON.parse(
    readFileSync(join(fixtureRoot, "tests", "fixtures", "hhem-evaluator", "model-inputs.json"), "utf8"),
  ) as { cases: { id: string; source_text: string; summary_text: string }[] };
  const predsRaw = JSON.parse(
    readFileSync(join(fixtureRoot, "tests", "fixtures", "hhem-evaluator", "model-predictions.json"), "utf8"),
  ) as { cases: { id: string; score: number }[] };
  const scoreMap = new Map<string, number>();
  for (const item of inputsRaw.cases) {
    const pred = predsRaw.cases.find(p => p.id === item.id);
    if (pred !== undefined) {
      scoreMap.set(`${item.source_text}\n==>\n${item.summary_text}`, pred.score);
    }
  }
  const defaultScore = predsRaw.cases[0]?.score ?? 0.944246768951416;

  return async function superviseLoopbackFaithfulness(input) {
    if (mode === "fail-startup") {
      throw new Error("Simulated faithfulness startup failure");
    }
    const serviceInstanceId = randomUUID();
    const lease = randomBytes(32).toString("hex");
    const serverPid = process.pid + 200_000;
    const modelIdentity = FaithfulnessModelIdentitySchema.parse({
      checkpoint: "vectara/hallucination_evaluation_model",
      conversion: "FamiliarTools/HHEM-2.1-Open-onnx",
      foundation: "google/flan-t5-base",
      revision: "8e4a2e6e96c708cc76c2344f7e4757df2515292c",
      weights_sha256: "1".repeat(64),
      graph_sha256: "2".repeat(64),
      tokenizer_sha256: "3".repeat(64),
      runtime_versions: {
        bun: "1.3.13",
        onnxruntime: "1.31.1",
        tokenizers: "1.0.0",
      },
    });

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        if (req.headers.get(FAITHFULNESS_LEASE_HEADER) !== lease) {
          return Response.json(
            { version: FAITHFULNESS_EVALUATE_VERSION, status: "refused", code: "LEASE_FORBIDDEN" },
            { status: 403 },
          );
        }
        const carrier: Record<string, string> = {};
        const tp = req.headers.get("traceparent");
        const ts = req.headers.get("tracestate");
        if (tp !== null) carrier.traceparent = tp;
        if (ts !== null) carrier.tracestate = ts;
        const parentOp = readTraceContext(carrier);
        const receivingOp = parentOp ? createChildContext(parentOp) : createRootContext();
        const headers = {
          "cache-control": "no-store",
          ...writeTraceContext(receivingOp),
        };

        const url = new URL(req.url);
        if (req.method === "GET" && url.pathname === FAITHFULNESS_HEALTH_PATH) {
          return Response.json(
            {
              version: FAITHFULNESS_EVALUATE_VERSION,
              service_instance_id: serviceInstanceId,
              status: "ready",
              pid: serverPid,
              model: modelIdentity,
              queue_depth: 0,
              queue_capacity: 8,
              failure_code: null,
            },
            { status: 200, headers },
          );
        }

        if (req.method === "POST" && url.pathname === EVALUATE_FAITHFULNESS_PATH) {
          const parsedReq = EvaluateFaithfulnessRequestSchema.parse(await req.json());
          if (mode === "fail-evaluate") {
            return Response.json(
              {
                version: FAITHFULNESS_EVALUATE_VERSION,
                status: "failed",
                service_instance_id: serviceInstanceId,
                pid: serverPid,
                execution_id: randomUUID(),
                request_id: parsedReq.request_id ?? randomUUID(),
                correlation_id: parsedReq.correlation_id ?? randomUUID(),
                hhem: null,
                hhem_full: null,
                hhem_delta: null,
                effective_settings: {
                  chunk_words: 5000,
                  chunk_overlap_words: 500,
                  hhem_full: false,
                  include_window_details: false,
                },
                windows: { primary: { planned: 1, scored: 0 }, full: null, full_reused_primary: false },
                model: modelIdentity,
                timings_ms: { queue_wait: 0.5, primary_scoring: 1.0, full_scoring: null, total: 1.5 },
                errors: [
                  {
                    code: "MODEL_SCORING_FAILED",
                    phase: "primary",
                    field: null,
                    window_index: 0,
                    message: "The scoring model could not finish the window.",
                  },
                ],
              },
              { status: 500, headers },
            );
          }

          const score = scoreMap.get(`${parsedReq.source_text}\n==>\n${parsedReq.summary_text}`) ?? defaultScore;
          return Response.json(
            {
              version: FAITHFULNESS_EVALUATE_VERSION,
              status: "complete",
              service_instance_id: serviceInstanceId,
              pid: serverPid,
              execution_id: randomUUID(),
              request_id: parsedReq.request_id ?? randomUUID(),
              correlation_id: mode === "wrong-correlation" ? randomUUID() : parsedReq.correlation_id ?? randomUUID(),
              hhem: score,
              hhem_full: null,
              hhem_delta: null,
              effective_settings: {
                chunk_words: 5000,
                chunk_overlap_words: 500,
                hhem_full: false,
                include_window_details: false,
              },
              windows: { primary: { planned: 1, scored: 1 }, full: null, full_reused_primary: false },
              model: modelIdentity,
              timings_ms: { queue_wait: 0.4, primary_scoring: 8.2, total: 8.6, full_scoring: null },
              errors: [],
            },
            { status: 200, headers },
          );
        }

        return new Response("Not Found", { status: 404 });
      },
    });

    const origin = `http://127.0.0.1:${server.port}`;
    const binding = FaithfulnessEvaluatorBindingSchema.parse({
      version: FAITHFULNESS_EVALUATE_VERSION,
      origin,
      service_instance_id: serviceInstanceId,
      pid: serverPid,
      lease,
      model: modelIdentity,
      request_timeout_ms: 120_000,
      max_request_bytes: 1_048_576,
    });

    try {
      const result = await input.request(binding, input.signal ?? new AbortController().signal);
      if (input.run === undefined) throw new Error("Missing run for scorer lifecycle evidence");
      writeTextAtomic(
        join(input.root, input.directory, "hono-server-faithfulness-scorer.json"),
        `${JSON.stringify({
          version: SERVER_EVIDENCE_VERSION,
          server_name: "hono-server",
          group: "faithfulness-scorer",
          run_id: input.run.run_id,
          attempt: input.run.attempt,
          started_at: input.run.started_at,
          pid: serverPid,
          listener: { hostname: "127.0.0.1", port: server.port },
          identity: {
            event: "typescript_api_ready",
            nonce: serviceInstanceId,
            pid: serverPid,
            port: server.port,
            group: "faithfulness-scorer",
            modules: ["faithfulness-scorer"],
            enabled: true,
          },
          startup: "ready",
          startup_ms: 5.5,
          shutdown: "stopped",
          exit_code: 0,
          log_filename: serverLogFilename("faithfulness-scorer", input.run),
          log_available: true,
          error_code: null,
          cleanup_error_code: null,
          reported_profiles: [],
        })}\n`,
      );
      return result;
    } finally {
      await server.stop(true);
    }
  };
}

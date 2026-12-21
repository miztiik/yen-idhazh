/** How does the caller perform proxy-free, redirect-refusing, byte-bounded loopback HTTP calls with W3C trace propagation? */
import http from "node:http";
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { z } from "zod";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type { FailurePhase, ServiceName } from "./contracts/summary-eval-artifacts.schema";

const PROXY_ENV_NAMES = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
] as const;

interface ResponseTraceObservation {
  readonly traceparent: string | null;
  readonly tracestate: string | null;
  readonly valid_operation: OperationMetadata | null;
}

export function assertNoProxyEnvironment(
  env: Readonly<Record<string, string | undefined>> = process.env,
  phase: FailurePhase = "evaluation",
  service: ServiceName = "caller",
): void {
  for (const name of PROXY_ENV_NAMES) {
    const value = env[name];
    if (value !== undefined && value.trim() !== "") {
      throw new WorkflowError("HTTP_FAILED", phase, service);
    }
  }
}

function observeTraceHeaders(headers: http.IncomingHttpHeaders): ResponseTraceObservation {
  const rawParent = headers.traceparent;
  const rawState = headers.tracestate;
  const traceparent = typeof rawParent === "string"
    ? rawParent
    : Array.isArray(rawParent)
    ? rawParent.join(", ")
    : null;
  const tracestate = typeof rawState === "string"
    ? rawState
    : Array.isArray(rawState)
    ? rawState.join(", ")
    : null;
  const carrier: Record<string, string> = {};
  if (traceparent !== null) carrier.traceparent = traceparent;
  if (tracestate !== null) carrier.tracestate = tracestate;
  return {
    traceparent,
    tracestate,
    valid_operation: traceparent === null ? null : (readTraceContext(carrier) ?? null),
  };
}

export async function callLocalJsonApi<T>(input: {
  method: "GET" | "POST";
  url: string;
  schema: z.ZodType<T>;
  timeoutMs: number;
  maxResponseBytes: number;
  service: ServiceName;
  phase: FailurePhase;
  bodyBytes?: Uint8Array | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
  operationMetadata?: OperationMetadata | undefined;
  signal?: AbortSignal | undefined;
  responseTrace?: "required" | "absent";
  env?: Readonly<Record<string, string | undefined>> | undefined;
}): Promise<{ status: number; data: T; headers: http.IncomingHttpHeaders }> {
  assertNoProxyEnvironment(input.env ?? process.env, input.phase, input.service);
  const target = new URL(input.url);
  if (target.protocol !== "http:" || (target.hostname !== "127.0.0.1" && target.hostname !== "[::1]")) {
    throw new WorkflowError("HTTP_FAILED", input.phase, input.service);
  }
  const combinedSignal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(input.timeoutMs)])
    : AbortSignal.timeout(input.timeoutMs);

  const outgoingHeaders: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "identity",
    ...(input.bodyBytes !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(input.operationMetadata !== undefined ? writeTraceContext(input.operationMetadata) : {}),
    ...input.headers,
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: WorkflowError) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      reject(error);
    };
    const succeed = (value: { status: number; data: T; headers: http.IncomingHttpHeaders }) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      resolve(value);
    };

    const req = http.request(
      target,
      {
        method: input.method,
        headers: outgoingHeaders,
        agent: false,
      },
      res => {
        const status = res.statusCode ?? 500;
        if (status >= 300 && status < 400) {
          res.destroy();
          fail(new WorkflowError("HTTP_FAILED", input.phase, input.service, status));
          return;
        }
        const encoding = res.headers["content-encoding"];
        if (encoding !== undefined && encoding !== "identity") {
          res.destroy();
          fail(new WorkflowError("RESPONSE_INVALID", input.phase, input.service, status));
          return;
        }
        if (input.responseTrace !== undefined) {
          const observed = observeTraceHeaders(res.headers);
          const sent = input.operationMetadata;
          const valid = input.responseTrace === "absent"
            ? observed.traceparent === null && observed.tracestate === null
            : sent !== undefined && observed.valid_operation !== null
              && observed.valid_operation.traceId === sent.traceId
              && observed.valid_operation.spanId !== sent.spanId;
          if (!valid) {
            res.destroy();
            fail(new WorkflowError("RECEIPT_INVALID", input.phase, input.service, status));
            return;
          }
        }
        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        res.on("data", (chunk: Buffer | Uint8Array) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          receivedBytes += buf.byteLength;
          if (receivedBytes > input.maxResponseBytes) {
            res.destroy();
            fail(new WorkflowError("RESPONSE_TOO_LARGE", input.phase, input.service, status));
            return;
          }
          chunks.push(buf);
        });
        res.once("error", () => {
          if (input.signal?.aborted) {
            fail(new WorkflowError("TASK_CANCELLED", input.phase, input.service));
          } else {
            fail(new WorkflowError("HTTP_FAILED", input.phase, input.service, status));
          }
        });
        res.once("end", () => {
          if (settled) return;
          if (!res.complete) {
            fail(new WorkflowError("HTTP_FAILED", input.phase, input.service, status));
            return;
          }
          let parsedJson: unknown;
          try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(
              Buffer.concat(chunks, receivedBytes),
            );
            parsedJson = JSON.parse(text);
          } catch {
            fail(new WorkflowError("RESPONSE_INVALID", input.phase, input.service, status));
            return;
          }
          const validated = input.schema.safeParse(parsedJson);
          if (!validated.success) {
            fail(new WorkflowError("RESPONSE_INVALID", input.phase, input.service, status));
            return;
          }
          succeed({ status, data: validated.data, headers: res.headers });
        });
      },
    );

    const onAbort = () => {
      req.destroy();
      if (input.signal?.aborted) {
        fail(new WorkflowError("TASK_CANCELLED", input.phase, input.service));
      } else {
        fail(new WorkflowError("HTTP_FAILED", input.phase, input.service));
      }
    };

    req.once("error", () => {
      if (input.signal?.aborted) {
        fail(new WorkflowError("TASK_CANCELLED", input.phase, input.service));
      } else {
        fail(new WorkflowError("HTTP_FAILED", input.phase, input.service));
      }
    });
    if (combinedSignal.aborted) {
      onAbort();
      return;
    }
    combinedSignal.addEventListener("abort", onAbort, { once: true });
    req.setTimeout(0);
    if (input.bodyBytes !== undefined) {
      req.write(input.bodyBytes);
    }
    req.end();
  });
}

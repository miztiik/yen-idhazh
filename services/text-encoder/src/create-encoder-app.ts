/** Guard the native vector and pair-verification routes and drain admitted work before disposal. */
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import type { OperationMetadata } from "@idhazh/common-contracts";
import {
  boundedEncodeRequest, describeEncoderRoutes, ENCODE_PATH, ENCODER_VERSION, EncoderHealthSchema,
  EncoderRefusalSchema, HEALTH_PATH, LEASE_HEADER, SCHEMA_PATH,
} from "./declare-encoder-contracts";
import type { EncoderErrorCode, EncoderIdentity, EncoderSettings } from "./declare-encoder-contracts";
import { boundedVerifyRequest, VERIFY_STORY_PAIRS_PATH, VERIFY_STORY_PAIRS_VERSION } from "./declare-verifier-contracts";
import { emitEncoderEvent, requestContext } from "./create-encoder-event";
import { encodeTexts, EncodingFailure } from "./encode-texts";
import type { EncoderModel } from "./load-encoder-model";
import type { VerifierModel } from "./load-verifier-model";
import { VerificationFailure, verifyStoryPairs } from "./verify-story-pairs";

function reply(body: unknown, status = 200, extra?: Record<string, string>) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

function refusal(code: EncoderErrorCode, status: number, headers?: Record<string, string>) {
  return reply(EncoderRefusalSchema.parse({ version: ENCODER_VERSION, status: "refused", code }), status, headers);
}

export function createEncoderApp(input: {
  settings: EncoderSettings; encoder: EncoderIdentity; model: EncoderModel;
  verifierModel?: VerifierModel | null;
  lease: string; host: string; context: OperationMetadata;
}): ApiApplication {
  const { settings, encoder, model, context } = input;
  const verifierModel = input.verifierModel ?? null;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const requestSchema = boundedEncodeRequest(settings.max_texts);
  const verifyRequestSchema = boundedVerifyRequest(settings.max_verify_pairs);
  const schema = describeEncoderRoutes(requestSchema, verifyRequestSchema);
  const lease = Buffer.from(input.lease);
  let task: Promise<Response> | undefined;
  let closing = false;
  let failed = false;

  const refuse = (request: Request, code: EncoderErrorCode, status: number, headers?: Record<string, string>) => {
    emitEncoderEvent("text-encoder.request", { version: ENCODER_VERSION, phase: "refused", code },
      requestContext(request, context));
    return refusal(code, status, headers);
  };
  const refuseVerify = (request: Request, code: EncoderErrorCode, status: number, headers?: Record<string, string>) => {
    emitEncoderEvent("text-encoder.verify", { version: VERIFY_STORY_PAIRS_VERSION, phase: "refused", code },
      requestContext(request, context));
    return refusal(code, status, headers);
  };
  async function handleEncode(request: Request, disableIdleTimeout?: () => void) {
    const started = performance.now();
    const operation = requestContext(request, context);
    let body: unknown;
    try {
      body = await readOperatorCommand(request, settings.max_body_bytes, {
        ms: settings.body_read_timeout_ms,
        onCleanupError: () => emitEncoderEvent("text-encoder.request",
          { version: ENCODER_VERSION, phase: "refused", code: "INPUT_TIMEOUT" }, operation),
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        return refuse(request, error.reason, error.status === 413 ? 413 : 422);
      }
      if (error instanceof SyntaxError) return refuse(request, "INVALID_REQUEST", 422);
      throw error;
    }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return refuse(request, "INVALID_REQUEST", 422);
    }
    disableIdleTimeout?.();
    let result: Awaited<ReturnType<typeof encodeTexts>>;
    try {
      result = await encodeTexts({ texts: parsed.data.texts, settings, encoder, model, started });
    } catch (error) {
      if (!(error instanceof EncodingFailure)) throw error;
      failed = true;
      emitEncoderEvent("text-encoder.request",
        { version: ENCODER_VERSION, phase: "failed", code: "ENCODING_FAILED", work: error.work }, operation);
      return refusal("ENCODING_FAILED", 500);
    }
    const encoded = JSON.stringify(result);
    if (Buffer.byteLength(encoded) > settings.max_response_bytes) {
      emitEncoderEvent("text-encoder.request",
        { version: ENCODER_VERSION, phase: "failed", code: "RESPONSE_TOO_LARGE", work: result.work }, operation);
      return refusal("RESPONSE_TOO_LARGE", 500);
    }
    emitEncoderEvent("text-encoder.request", { version: ENCODER_VERSION, phase: "completed", work: result.work }, operation);
    return new Response(encoded, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  async function handleVerify(request: Request, disableIdleTimeout?: () => void) {
    const started = performance.now();
    const operation = requestContext(request, context);
    let body: unknown;
    try {
      body = await readOperatorCommand(request, settings.max_body_bytes, {
        ms: settings.body_read_timeout_ms,
        onCleanupError: () => emitEncoderEvent("text-encoder.verify",
          { version: VERIFY_STORY_PAIRS_VERSION, phase: "refused", code: "INPUT_TIMEOUT" }, operation),
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        return refuseVerify(request, error.reason, error.status === 413 ? 413 : 422);
      }
      if (error instanceof SyntaxError) return refuseVerify(request, "INVALID_REQUEST", 422);
      throw error;
    }
    const parsed = verifyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return refuseVerify(request, "INVALID_REQUEST", 422);
    }
    disableIdleTimeout?.();
    let result: Awaited<ReturnType<typeof verifyStoryPairs>>;
    try {
      result = await verifyStoryPairs({
        pairs: parsed.data.pairs,
        maxVerifiedPairs: parsed.data.max_verified_pairs,
        maxVerifyMs: parsed.data.max_verify_ms,
        settings,
        verifierModel,
        started,
      });
    } catch (error) {
      if (!(error instanceof VerificationFailure)) throw error;
      failed = true;
      emitEncoderEvent("text-encoder.verify",
        { version: VERIFY_STORY_PAIRS_VERSION, phase: "failed", code: "ENCODING_FAILED", work: error.work }, operation);
      return refusal("ENCODING_FAILED", 500);
    }
    const encoded = JSON.stringify(result);
    if (Buffer.byteLength(encoded) > settings.max_response_bytes) {
      emitEncoderEvent("text-encoder.verify",
        { version: VERIFY_STORY_PAIRS_VERSION, phase: "failed", code: "RESPONSE_TOO_LARGE", work: result.work }, operation);
      return refusal("RESPONSE_TOO_LARGE", 500);
    }
    emitEncoderEvent("text-encoder.verify",
      { version: VERIFY_STORY_PAIRS_VERSION, phase: "completed", status: result.status, work: result.work }, operation);
    return new Response(encoded, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  app.get(HEALTH_PATH, () => reply(EncoderHealthSchema.parse({
    version: ENCODER_VERSION, status: failed || closing ? "failed" : "ready", pid: process.pid, encoder,
  })));
  app.get(SCHEMA_PATH, () => reply(schema));
  app.post(ENCODE_PATH, async c => {
    if (failed) return refuse(c.req.raw, "ENCODING_FAILED", 503);
    if (task !== undefined || closing) return refuse(c.req.raw, "BUSY", 503);
    task = handleEncode(c.req.raw, c.env?.disableIdleTimeout);
    try { return await task; }
    finally { task = undefined; }
  });
  app.post(VERIFY_STORY_PAIRS_PATH, async c => {
    if (failed) return refuseVerify(c.req.raw, "ENCODING_FAILED", 503);
    if (task !== undefined || closing) return refuseVerify(c.req.raw, "BUSY", 503);
    task = handleVerify(c.req.raw, c.env?.disableIdleTimeout);
    try { return await task; }
    finally { task = undefined; }
  });
  app.onError((_, c) => {
    failed = true;
    return refuse(c.req.raw, "ENCODING_FAILED", 500);
  });
  const methods = new Map([
    [ENCODE_PATH, "POST"],
    [VERIFY_STORY_PAIRS_PATH, "POST"],
    [HEALTH_PATH, "GET"],
    [SCHEMA_PATH, "GET"],
  ]);
  return {
    maxRequestBodyBytes: settings.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch(request, bindings) {
      if (request.headers.get("host") !== input.host) return refuse(request, "HOST_FORBIDDEN", 403);
      if (request.headers.has("origin")) return refuse(request, "ORIGIN_FORBIDDEN", 403);
      const supplied = Buffer.from(request.headers.get(LEASE_HEADER) ?? "");
      if (supplied.length !== lease.length || !timingSafeEqual(supplied, lease)) {
        return refuse(request, "LEASE_FORBIDDEN", 403);
      }
      const path = new URL(request.url).pathname;
      const method = methods.get(path);
      if (method === undefined) return refuse(request, "NOT_FOUND", 404);
      if (request.method !== method) return refuse(request, "METHOD_NOT_ALLOWED", 405, { Allow: method });
      return app.fetch(request, bindings);
    },
    async close() {
      closing = true;
      try { await task; }
      finally {
        const results = await Promise.allSettled([model.close(), verifierModel?.close()]);
        const errors = results.flatMap(res => res.status === "rejected" ? [res.reason] : []);
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, "Encoder model cleanup failed");
      }
    },
  };
}

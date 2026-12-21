/** Which operation does a request select, and what do an unknown path, a wrong method or a refused body get? */
import type { z } from "zod";
import {
  BLOB_PLACEHOLDER, deriveSanitizerIdentity, explainSurvivingTurnMarker, LINK_PLACEHOLDER, sanitizeText,
  UNTRUSTED_CLOSE, UNTRUSTED_OPEN, untrustedBlock,
} from "@idhazh/common-contracts/source-text";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import {
  CHECK_TURN_MARKER_PATH, CheckTurnMarkerRequestSchema, CheckTurnMarkerResponseSchema,
  CLEAN_SOURCE_TEXT_PATH, CleanSourceTextRequestSchema, CleanSourceTextResponseSchema,
  FENCE_SOURCE_TEXT_PATH, FenceSourceTextRequestSchema, FenceSourceTextResponseSchema,
  GET_SOURCE_TEXT_DECLARATION_PATH, SOURCE_TEXT_HTTP_VERSION, SourceTextDeclarationSchema, SourceTextRefusalSchema,
} from "./declare-source-text-api";
import type { SourceTextRefusalCode } from "./declare-source-text-api";
import type { SourceTextConfig } from "./declare-source-text-config";
import { readSourceTextRequest } from "./read-source-text-request";

type Operation = { method: "GET" | "POST"; handle: (request: Request) => Response | Promise<Response> };

const NO_STORE = { "Cache-Control": "no-store" };
const answer = (body: unknown) => Response.json(body, { headers: NO_STORE });
const refuse = (status: 400 | 404 | 405 | 413, code: SourceTextRefusalCode, headers: Record<string, string> = {}) =>
  Response.json(SourceTextRefusalSchema.parse({ code }), { status, headers: { ...NO_STORE, ...headers } });

export function createSourceTextApp(input: { config: SourceTextConfig }): ApiApplication {
  const { config } = input;
  const declaration = SourceTextDeclarationSchema.parse({
    version: SOURCE_TEXT_HTTP_VERSION, identity: deriveSanitizerIdentity(),
    fence_open: UNTRUSTED_OPEN, fence_close: UNTRUSTED_CLOSE,
    link_placeholder: LINK_PLACEHOLDER, blob_placeholder: BLOB_PLACEHOLDER, limits: config,
  });
  const post = <Asked, Answered>(
    asked: z.ZodType<Asked>, answered: z.ZodType<Answered>, compute: (value: Asked) => Answered,
  ): Operation => ({
    method: "POST",
    async handle(request) {
      const read = await readSourceTextRequest(request, asked, config.max_request_bytes);
      return read.ok ? answer(answered.parse(compute(read.value))) : refuse(read.status, read.code);
    },
  });
  const operations = new Map<string, Operation>([
    [CLEAN_SOURCE_TEXT_PATH, post(CleanSourceTextRequestSchema, CleanSourceTextResponseSchema,
      ({ text }) => ({ text: sanitizeText(text) }))],
    [FENCE_SOURCE_TEXT_PATH, post(FenceSourceTextRequestSchema, FenceSourceTextResponseSchema,
      ({ text }) => ({ block: untrustedBlock(text) }))],
    [CHECK_TURN_MARKER_PATH, post(CheckTurnMarkerRequestSchema, CheckTurnMarkerResponseSchema,
      ({ marker }) => ({ reason: explainSurvivingTurnMarker(marker) }))],
    [GET_SOURCE_TEXT_DECLARATION_PATH, { method: "GET", handle: () => answer(declaration) }],
  ]);
  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch(request) {
      const operation = operations.get(new URL(request.url).pathname);
      if (operation === undefined) return refuse(404, "NOT_FOUND");
      if (request.method !== operation.method) return refuse(405, "METHOD_NOT_ALLOWED", { Allow: operation.method });
      return operation.handle(request);
    },
    close: async () => undefined,
  };
}

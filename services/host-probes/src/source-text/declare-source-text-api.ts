/** Which dated paths and which request and answer shapes does the source-text API speak? */
import { z } from "zod";
import { SourceTextConfigSchema } from "./declare-source-text-config";

// This date names the HTTP protocol. It moves with a breaking change to a path or a shape, never with the clock.
export const SOURCE_TEXT_HTTP_VERSION = "2026-12-14" as const;
const route = `/api/${SOURCE_TEXT_HTTP_VERSION}`;
export const CLEAN_SOURCE_TEXT_PATH = `${route}/clean-source-text` as const;
export const FENCE_SOURCE_TEXT_PATH = `${route}/fence-source-text` as const;
export const CHECK_TURN_MARKER_PATH = `${route}/check-turn-marker` as const;
export const GET_SOURCE_TEXT_DECLARATION_PATH = `${route}/get-source-text-declaration` as const;
export const SOURCE_TEXT_PATHS = [
  CLEAN_SOURCE_TEXT_PATH, FENCE_SOURCE_TEXT_PATH, CHECK_TURN_MARKER_PATH, GET_SOURCE_TEXT_DECLARATION_PATH,
] as const;

const contract = {
  version: SOURCE_TEXT_HTTP_VERSION,
  readCompatibility: "current_only; the listener and its callers change together",
  changelog: [{ version: SOURCE_TEXT_HTTP_VERSION, change: "Declare cleaning, fencing and turn-marker checks for source text." }],
};

export const CleanSourceTextRequestSchema = z.strictObject({ text: z.string() }).meta(contract);
export const CleanSourceTextResponseSchema = z.strictObject({ text: z.string() }).meta(contract);
export const FenceSourceTextRequestSchema = z.strictObject({ text: z.string() }).meta(contract);
export const FenceSourceTextResponseSchema = z.strictObject({ block: z.string() }).meta(contract);
export const CheckTurnMarkerRequestSchema = z.strictObject({ marker: z.string() }).meta(contract);
export const CheckTurnMarkerResponseSchema = z.strictObject({ reason: z.string().nullable() }).meta(contract);

export const SourceTextDeclarationSchema = z.strictObject({
  version: z.literal(SOURCE_TEXT_HTTP_VERSION),
  identity: z.string().regex(/^idhazh-sanitizer-[0-9]+-[0-9a-f]{16}$/),
  fence_open: z.string().min(1),
  fence_close: z.string().min(1),
  link_placeholder: z.string().min(1),
  blob_placeholder: z.string().min(1),
  limits: SourceTextConfigSchema,
}).meta(contract);

// A refusal names its code and nothing else, so no text a stranger wrote can come back inside one.
export const SourceTextRefusalSchema = z.strictObject({
  code: z.enum(["SOURCE_TEXT_INVALID_REQUEST", "SOURCE_TEXT_BODY_TOO_LARGE", "METHOD_NOT_ALLOWED", "NOT_FOUND"]),
}).meta(contract);
export type SourceTextRefusalCode = z.infer<typeof SourceTextRefusalSchema>["code"];

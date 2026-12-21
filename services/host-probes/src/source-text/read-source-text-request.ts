/** Can one bounded JSON request be read and checked against its shape, with every refusal naming a code and nothing the caller sent? */
import type { z } from "zod";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import type { SourceTextRefusalCode } from "./declare-source-text-api";

export type SourceTextRead<T> = { ok: true; value: T } | { ok: false; status: 400 | 413; code: SourceTextRefusalCode };

export async function readSourceTextRequest<T>(
  request: Request, schema: z.ZodType<T>, maxBytes: number,
): Promise<SourceTextRead<T>> {
  let body: unknown;
  try {
    body = await readOperatorCommand(request, maxBytes);
  } catch (error) {
    if (error instanceof CommandBodyError) {
      return error.reason === "BODY_TOO_LARGE"
        ? { ok: false, status: 413, code: "SOURCE_TEXT_BODY_TOO_LARGE" }
        : { ok: false, status: 400, code: "SOURCE_TEXT_INVALID_REQUEST" };
    }
    if (error instanceof SyntaxError) return { ok: false, status: 400, code: "SOURCE_TEXT_INVALID_REQUEST" };
    throw error;
  }
  const parsed = schema.safeParse(body);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, status: 400, code: "SOURCE_TEXT_INVALID_REQUEST" };
}

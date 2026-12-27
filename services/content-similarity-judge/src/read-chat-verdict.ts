/** Accept only normally finished assistant verdicts. */
import { z } from "zod";
import { VerdictSchema } from "./read-similarity-config";
import type { ExplanationKnobs } from "./declare-similarity-settings";

const VerdictContent = z.strictObject({ verdict: VerdictSchema });
const { $schema: _dialect, ...schema } = z.toJSONSchema(VerdictContent, { target: "draft-7" });
export const VERDICT_JSON_SCHEMA = schema;

function explainedContent(maxChars: number) {
  return z.union([
    z.strictObject({ verdict: z.literal("YES") }),
    z.strictObject({
      verdict: z.enum(["NO", "UNCLEAR"]),
      reason: z.string().min(1).max(maxChars),
    }),
  ]);
}
export function verdictJsonSchema(explanation?: ExplanationKnobs) {
  if (!explanation?.enabled) return VERDICT_JSON_SCHEMA;
  // The decoder's pattern branch ignores maxLength; its native JSON-char rule bounds escaped characters.
  const { $schema: _dialect, ...schema } = z.toJSONSchema(explainedContent(explanation.max_chars), { target: "draft-7" });
  return schema;
}

const Reply = z.object({
  choices: z.tuple([z.object({
    index: z.literal(0),
    finish_reason: z.literal("stop"),
    message: z.object({
      role: z.literal("assistant"), content: z.string(), refusal: z.null().optional(),
      tool_calls: z.tuple([]).nullable().optional(), function_call: z.null().optional(),
    }),
  })]),
});
const refused = { verdict: null, reason: null, margin: null, window: null };

/** The JSON a normally finished assistant reply carries, or undefined for any other reply. */
export function readChatContent(reply: Record<string, unknown>): unknown {
  if ("error" in reply) return undefined;
  const parsed = Reply.safeParse(reply);
  if (!parsed.success) return undefined;
  try {
    return JSON.parse(parsed.data.choices[0].message.content);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export function readChatVerdict(reply: Record<string, unknown>, explanation?: ExplanationKnobs) {
  const content = readChatContent(reply);
  if (content === undefined) return refused;
  const answer = (explanation?.enabled ? explainedContent(explanation.max_chars) : VerdictContent).safeParse(content);
  if (!answer.success) return refused;
  const reason = "reason" in answer.data && typeof answer.data.reason === "string" ? answer.data.reason : null;
  if (reason !== null && (/[^\x20-\x7e]/.test(reason) || !reason.trim())) return refused;
  return { verdict: answer.data.verdict, reason, margin: null, window: null };
}

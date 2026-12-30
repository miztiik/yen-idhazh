/** Accept only normally finished assistant verdicts. */
import { z } from "zod";
import { cleanReason } from "./declare-similarity-reasons";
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
// With notes on, the verdict is read whatever its note holds; the grammar above still asks for a bounded one.
const NotedContent = z.strictObject({ verdict: VerdictSchema, reason: z.unknown().optional() });
const refused = {
  verdict: null, reason: null, reason_cleaned: false, reason_other_characters: false, margin: null, window: null,
};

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
  if (!explanation?.enabled) {
    const answer = VerdictContent.safeParse(content);
    return answer.success ? { ...refused, verdict: answer.data.verdict } : refused;
  }
  const answer = NotedContent.safeParse(content);
  if (!answer.success) return refused;
  const { verdict } = answer.data;
  const { reason, ...changed } = cleanReason(answer.data.reason, explanation.max_chars);
  // Only a NO or UNCLEAR keeps its note.
  return { verdict, reason: verdict === "YES" ? null : reason || null, ...changed, margin: null, window: null };
}

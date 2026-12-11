/** Accept only one normally finished assistant verdict, never its reasoning or logprobs. */
import { z } from "zod";
import { VerdictSchema } from "./read-similarity-config";

const VerdictContent = z.strictObject({ verdict: VerdictSchema });
const { $schema: _dialect, ...schema } = z.toJSONSchema(VerdictContent, { target: "draft-7" });
export const VERDICT_JSON_SCHEMA = schema;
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
const refused = { verdict: null, margin: null, window: null };
export function readChatVerdict(reply: Record<string, unknown>) {
  if ("error" in reply) return refused;
  const parsed = Reply.safeParse(reply);
  if (!parsed.success) return refused;
  let content: unknown;
  try {
    content = JSON.parse(parsed.data.choices[0].message.content);
  } catch (error) {
    if (error instanceof SyntaxError) return refused;
    throw error;
  }
  const answer = VerdictContent.safeParse(content);
  if (!answer.success) return refused;
  return { verdict: answer.data.verdict, margin: null, window: null };
}

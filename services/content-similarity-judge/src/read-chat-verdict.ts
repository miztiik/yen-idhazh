/** Accept only one normally finished assistant verdict, never its reasoning or logprobs. */
import { z } from "zod";
import { VerdictSchema } from "./read-similarity-config";

export const REPLIES = ["", " "].flatMap(prefix => VerdictSchema.options.map(word => prefix + word));
export const WORD_GRAMMAR = `" "? (${VerdictSchema.options.map(word => `"${word}"`).join(" | ")})`;
export const VERDICT_GRAMMAR = `root ::= ${WORD_GRAMMAR}`;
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
  const literal = parsed.data.choices[0].message.content;
  if (!REPLIES.includes(literal)) return refused;
  return { verdict: VerdictSchema.parse(literal.startsWith(" ") ? literal.slice(1) : literal), margin: null, window: null };
}

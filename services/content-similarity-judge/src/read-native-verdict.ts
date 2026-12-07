/** Which selected native emission proves a verdict following bounded thought? */
import { z } from "zod";
import { VerdictSchema } from "./read-similarity-config";

export type Verdict = z.infer<typeof VerdictSchema>;
export const REPLIES = ["", " "].flatMap(prefix => VerdictSchema.options.map(word => prefix + word));
export const WORD_GRAMMAR = `" "? (${VerdictSchema.options.map(word => `"${word}"`).join(" | ")})`;
export const ALTERNATIVES = new Set(REPLIES.flatMap(reply =>
  Array.from({ length: reply.length }, (_, index) => reply.slice(0, index + 1)))).size;
const TokenId = z.int().nonnegative();
const Token = z.object({
  id: TokenId, token: z.string(), bytes: z.array(z.int().min(0).max(255)),
  top_logprobs: z.unknown().optional(),
});
const Alternatives = z.array(z.object({ id: TokenId, token: z.string(), logprob: z.number().nonpositive() }));
type Position = z.infer<typeof Token>;
type Choices = z.infer<typeof Alternatives>;
export type Envelope = {
  grammar: string; limit: number; budget: number; end: readonly number[]; closingText: string;
};
export function boundedEnvelope(budget: number, end: readonly number[], closingText: string): Envelope {
  return {
    grammar: `root ::= !<[${end[0]}]>{0,${budget}} ${end.map(id => `<[${id}]>`).join(" ")} word\nword ::= ${WORD_GRAMMAR}`,
    limit: budget + end.length + Math.max(...REPLIES.map(reply => reply.length)) + 1,
    budget, end, closingText,
  };
}

export function openings(piece: string) {
  const prefix = piece.startsWith(" ") ? piece.slice(1) : piece;
  return VerdictSchema.options.filter(verdict => verdict.startsWith(prefix));
}
export const asciiJson = (value: unknown) => JSON.stringify(value).replace(/[\u007f-\uffff]/g,
  char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function pythonFloat(value: number) {
  if (Object.is(value, -0)) return "-0.0";
  if (value !== 0 && Math.abs(value) < 0.0001) {
    const [decimal, exponent] = value.toExponential().split("e") as [string, string];
    return `${decimal}e-${exponent.slice(1).padStart(2, "0")}`;
  }
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function roundSix(value: number) {
  const scaled = value * 1e6;
  const lower = Math.floor(scaled);
  return scaled - lower === 0.5 ? (lower + Math.abs(lower % 2)) / 1e6 : Number(value.toFixed(6));
}

function readChoices(choices: Choices) {
  const weight = { YES: 0, NO: 0, UNCLEAR: 0 };
  for (const choice of choices) {
    const named = openings(choice.token);
    if (named.length === 1) weight[named[0]!] += Math.exp(choice.logprob);
  }
  const live = Object.values(weight).filter(value => value > 0).sort((a, b) => b - a);
  const margin = live.length < 2 ? null : Math.max(0, Math.min(1,
    (live[0]! - live[1]!) / (weight.YES + weight.NO + weight.UNCLEAR)));
  // The persisted window is a one-line printable field, not a second native request.
  const window = choices.length === 0 ? null : `[${choices.map(choice =>
    `[${asciiJson(choice.token)},${pythonFloat(roundSix(choice.logprob))}]`).join(",")}]`.replace(/ +/g, " ").slice(0, 1024);
  return { margin, window };
}

const refused = { verdict: null, margin: null, window: null };
function spells(positions: Position[]) {
  if (positions.some(position => !position.token
    || !Buffer.from(position.token).equals(Buffer.from(position.bytes)))) return null;
  return positions.map(position => position.token).join("");
}

export function readNativeVerdict(reply: Record<string, unknown>, envelope: Envelope) {
  const [closing, ...frame] = envelope.end;
  if ("choices" in reply || "error" in reply || typeof reply.content !== "string"
    || reply.stop_type !== "eos" || reply.truncated !== false) return refused;
  const decoder = z.object({
    grammar: z.literal(envelope.grammar), grammar_lazy: z.literal(false), preserved_tokens: z.tuple([z.literal(closing!)]),
    stop: z.tuple([]), n_predict: z.literal(envelope.limit), n_probs: z.literal(ALTERNATIVES),
    post_sampling_probs: z.literal(false), temperature: z.literal(0),
  });
  if (!decoder.safeParse(reply.generation_settings).success) return refused;
  const tokens = z.array(TokenId).min(1).max(envelope.limit).safeParse(reply.tokens);
  const locations = z.array(Token).min(1).max(envelope.limit).safeParse(reply.completion_probabilities);
  if (!tokens.success || !locations.success) return refused;
  const ids = tokens.data;
  const positions = locations.data;
  if (positions.length > ids.length
    || TokenId.safeParse(reply.tokens_predicted).success && reply.tokens_predicted !== ids.length) return refused;
  const boundary = ids.indexOf(closing!);
  if (boundary === -1 || boundary > envelope.budget || boundary !== ids.lastIndexOf(closing!)
    || frame.some((id, index) => ids[boundary + index + 1] !== id)) return refused;
  // A UTF-8 thought token may be coalesced by the native server; the ASCII tail must match one for one.
  const tail = ids.slice(boundary);
  const closeAt = positions.length - tail.length;
  if (closeAt < 0 || tail.some((id, index) => positions[closeAt + index]!.id !== id)
    || positions.slice(0, closeAt).some(position => position.id === closing)) return refused;
  const verdictAt = closeAt + envelope.end.length;
  const end = positions.at(-1)!;
  if (spells(positions.slice(closeAt, verdictAt)) !== envelope.closingText || verdictAt >= positions.length - 1
    || end.token || end.bytes.length !== 0
    || !Buffer.concat(positions.map(position => Buffer.from(position.bytes))).equals(Buffer.from(reply.content))) return refused;
  const literal = spells(positions.slice(verdictAt, -1));
  if (literal === null || !REPLIES.includes(literal)) return refused;
  const verdict = VerdictSchema.parse(literal.trimStart());
  const alternatives = Alternatives.safeParse(positions[verdictAt]!.top_logprobs);
  const choices = alternatives.success ? alternatives.data.sort((a, b) => b.logprob - a.logprob) : [];
  return { verdict, ...readChoices(choices) };
}

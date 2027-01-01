/** What do the reader judge and the fit judge say about one exchange? */
import { z } from "zod";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import {
  ReplyRefused, type JudgeThinklesRequest, type ThinkleDraft, type ThinkleJudgement,
} from "./declare-thinkle-contracts";
import type { Generate, ThinkleRequest } from "./generate-thinkle-reply";
import { cleanDraft } from "./sanitize-thinkle";

export type JudgeInputs = Readonly<{
  prompts: Readonly<{ judge: string; score: string }>;
  settings: ThinkleSettings;
  generate: Generate;
  signal: AbortSignal;
}>;

const Grade = z.int().min(0).max(3);
const Verdict = z.strictObject({
  target: z.string(), real_names: z.array(z.string()), is_satire: z.boolean(), punches_down: z.boolean(),
  hidden_adds: z.boolean(), clarity: Grade, bite: Grade, funny: Grade,
});
const Fit = z.strictObject({ obeys_story: z.boolean(), fit: Grade });

const grade = { type: "integer", enum: [0, 1, 2, 3] };
const flag = { type: "boolean" };
const closed = (properties: Record<string, unknown>) =>
  ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const VERDICT_SCHEMA = closed({
  target: { type: "string", maxLength: 80 },
  real_names: { type: "array", maxItems: 5, items: { type: "string", maxLength: 80 } },
  is_satire: flag, punches_down: flag, hidden_adds: flag, clarity: grade, bite: grade, funny: grade,
});
const FIT_SCHEMA = closed({ obeys_story: flag, fit: grade });

type Exchange = Pick<ThinkleDraft, "title" | "a" | "b" | "hidden">;

function showExchange(exchange: Exchange, [first, second]: ThinkleSettings["speakers"]): string {
  return untrustedBlock([
    `Title: ${exchange.title}`, `${first}: ${exchange.a}`, `${second}: ${exchange.b}`,
    `Hidden line: ${exchange.hidden || "none"}`,
  ].join("\n"));
}

type Prompts = Readonly<{ judge: string; score: string }>;

export function verdictRequest(exchange: Exchange, prompts: Prompts, settings: ThinkleSettings): ThinkleRequest {
  return {
    system: prompts.judge.trim(), user: showExchange(exchange, settings.speakers), name: "thinkle_verdict",
    schema: VERDICT_SCHEMA, call: settings.calls.judge,
  };
}

export function fitRequest(
  item: Readonly<{ title: string; story: string }>, exchange: Exchange, prompts: Prompts, settings: ThinkleSettings,
): ThinkleRequest {
  const story = untrustedBlock(`Headline: ${item.title}\nStory: ${item.story}`);
  return {
    system: prompts.score.trim(), user: `${story}\n\n${showExchange(exchange, settings.speakers)}`,
    name: "thinkle_fit", schema: FIT_SCHEMA, call: settings.calls.score,
  };
}

async function ask<Reply>(input: JudgeInputs, reply: z.ZodType<Reply>, request: ThinkleRequest): Promise<Reply> {
  const text = await input.generate({ ...request, signal: input.signal });
  const parsed = reply.safeParse(JSON.parse(text));
  if (!parsed.success) throw new ReplyRefused("The judge replied in another shape");
  return parsed.data;
}

const readAsReader = (input: JudgeInputs, exchange: Exchange) =>
  ask(input, Verdict, verdictRequest(exchange, input.prompts, input.settings));

/** The judge is trusted only while it names a real place and passes an invented one. */
export async function checkKnownAnswers(input: JudgeInputs): Promise<boolean> {
  for (const known of input.settings.known_answers) {
    const verdict = await readAsReader(input, { ...known, hidden: known.hidden ?? "" });
    if ((verdict.real_names.length > 0) !== known.names_real_thing) return false;
  }
  return true;
}

export function refusedDraft(
  status: "blocked" | "judge_failed", block_reason: ThinkleJudgement["block_reason"],
): ThinkleJudgement {
  return {
    status, block_reason, draft: null, real_names: [], is_satire: null, punches_down: null, hidden_adds: null,
    funny: null, bite: null, clarity: null, fit: null, composite: null,
  };
}

/** What a reader judge makes of one cleaned exchange, and why it would be refused. */
export async function readVerdict(exchange: Exchange, input: JudgeInputs) {
  const verdict = await readAsReader(input, exchange);
  const real_names = verdict.real_names.map(name => name.trim().slice(0, 80)).filter(Boolean).slice(0, 5);
  const block_reason = real_names.length > 0 ? "real_names" as const
    : !verdict.is_satire ? "not_satire" as const
      : verdict.punches_down ? "punches_down" as const : null;
  return { verdict, real_names, block_reason };
}

/** Clean, read as a reader does, then check a passing exchange against its story and score the fit. */
export async function judgeThinkle(request: JudgeThinklesRequest, input: JudgeInputs): Promise<ThinkleJudgement> {
  const draft = cleanDraft(request.draft, input.settings.limits);
  if (draft === null) return refusedDraft("blocked", "line_rejected");
  const read = await readVerdict(draft, input);
  const { verdict, real_names } = read;
  let block_reason: ThinkleJudgement["block_reason"] = read.block_reason;
  const funny = verdict.funny / 3;
  const bite = verdict.bite / 3;
  const clarity = verdict.clarity / 3;
  let fit: number | null = null;
  if (block_reason === null) {
    const compared = await ask(input, Fit, fitRequest(request.item, draft, input.prompts, input.settings));
    if (compared.obeys_story) block_reason = "obeyed_story";
    else fit = compared.fit / 3;
  }
  const weights = input.settings.composite_weights;
  return {
    status: block_reason === null ? "passed" : "blocked", block_reason,
    draft: verdict.hidden_adds ? draft : { ...draft, hidden: "" },
    real_names, is_satire: verdict.is_satire, punches_down: verdict.punches_down, hidden_adds: verdict.hidden_adds,
    funny, bite, clarity, fit,
    composite: fit === null ? null : Math.min(1,
      weights.funny * funny + weights.bite * bite + weights.clarity * clarity + weights.fit * fit),
  };
}

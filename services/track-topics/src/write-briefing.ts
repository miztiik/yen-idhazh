/** What few sentences open the report, stating only what the biggest events support? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { clipAtWord, findsNewNumbers, weakestSupport } from "./check-generated-text";
import { completeLine } from "./clean-model-line";
import type { Briefing, WriteBriefingRequest } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";
import { windowDates } from "./read-published-stories";
import type { Score } from "./score-faithfulness";

const DAY_MS = 86_400_000;
const Reply = z.strictObject({ briefing: z.string() });

const refused = (reason: string, faithfulness: number | null = null): Briefing =>
  ({ text: null, faithfulness, reasons: [reason] });

export async function writeBriefing(input: {
  request: WriteBriefingRequest;
  settings: TrackTopicsSettings["briefing"];
  system: string;
  generate: Generate;
  score: Score | null;
  signal: AbortSignal;
}): Promise<Briefing> {
  const { settings, signal } = input;
  const facts = input.request.events.map(event => clipAtWord(`${event.headline}. ${event.summary}`, settings.event_chars));
  let text: string;
  try {
    const content = await input.generate({
      system: input.system, user: untrustedBlock(facts.map((fact, index) => `[${index + 1}] ${fact}`).join("\n\n")),
      name: "briefing",
      schema: {
        type: "object", additionalProperties: false, required: ["briefing"],
        properties: { briefing: { type: "string", minLength: 1, maxLength: settings.text_chars } },
      },
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal,
    });
    text = completeLine(Reply.parse(JSON.parse(content)).briefing, settings.text_chars);
  } catch (error) {
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    return refused("unusable_reply");
  }
  if (text === "") return refused("empty_summary");
  const { from, to } = input.request.window;
  const days = windowDates(to, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1);
  if (findsNewNumbers(facts, days)(text)) return refused("unsupported_number");
  const faithfulness = input.score === null ? null : await weakestSupport(text, facts.join("\n"), input.score, signal);
  if (faithfulness !== null && faithfulness < settings.faithfulness_floor) {
    return refused("unfaithful_summary", faithfulness);
  }
  return { text, faithfulness, reasons: [] };
}

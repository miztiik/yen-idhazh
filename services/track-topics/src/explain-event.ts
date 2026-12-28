/** Why and how did one event happen, as far as its reports say? */
import { sanitizeText, untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { clipAtWord, findsNewNumbers, plainWord, wordsIn } from "./check-generated-text";
import { completeLine } from "./clean-model-line";
import type { EventExplanation, EventReport } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";
import type { Score } from "./score-faithfulness";

const Reply = z.strictObject({ why: z.string(), how: z.string() });

const replySchema = (chars: number) => ({
  type: "object", additionalProperties: false, required: ["why", "how"],
  properties: { why: { type: "string", maxLength: chars }, how: { type: "string", maxLength: chars } },
});

/** Reports whose words differ: a copy states nothing more. */
function distinctReports(reports: readonly EventReport[]): EventReport[] {
  const held = new Map<string, EventReport>();
  for (const report of reports) {
    const words = wordsIn(`${report.title} ${report.summary}`).map(plainWord).join(" ");
    if (!held.has(words)) held.set(words, report);
  }
  return [...held.values()];
}

/** Whether the text repeats `run` consecutive words of a source: a copied sentence, not the model's words. */
function copiesText(text: string, sources: readonly string[], run: number): boolean {
  const runsIn = (value: string) => {
    const words = wordsIn(value).map(plainWord);
    return Array.from({ length: Math.max(0, words.length - run + 1) }, (_, at) => words.slice(at, at + run).join(" "));
  };
  const held = new Set(sources.flatMap(runsIn));
  return runsIn(text).some(one => held.has(one));
}

export async function explainEvent(input: {
  reports: readonly EventReport[];
  settings: TrackTopicsSettings["explanations"];
  system: string;
  generate: Generate;
  score: Score | null;
  signal: AbortSignal;
}): Promise<EventExplanation> {
  const { settings, signal } = input;
  const reports = distinctReports(input.reports).slice(0, settings.max_reports);
  const nothing = (read: readonly EventReport[], reason: string): EventExplanation =>
    ({ why: null, how: null, report_story_ids: read.map(report => report.story_id), reasons: [reason] });
  // Copies are one report, which states no more than its own summary already shows.
  if (reports.length < 2) return nothing(input.reports, "single_report");

  const texts = reports.map(report => clipAtWord(`${report.title}. ${report.summary}`, settings.report_chars));
  const sources = reports.map((report, index) => `(${report.date}) ${texts[index]}`);
  const user = untrustedBlock(reports.map((report, index) => `[${index + 1}] ${report.source_name}: ${sources[index]}`).join("\n\n"));
  let reply: z.infer<typeof Reply>;
  try {
    reply = Reply.parse(JSON.parse(await input.generate({
      system: input.system, user, name: "event_explanation", schema: replySchema(settings.answer_chars),
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal,
    })));
  } catch (error) {
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    return nothing(reports, "unusable_reply");
  }

  const invents = findsNewNumbers(texts, reports.map(report => report.date));
  const reasons = new Set<string>();
  const dropped = (reason: string) => {
    reasons.add(reason);
    return null;
  };
  const answer = async (value: string): Promise<string | null> => {
    const line = completeLine(sanitizeText(value), settings.answer_chars);
    if (line === "" || /^unknown\W*$/iu.test(line)) return null;
    if (invents(line)) return dropped("unsupported_number_dropped");
    if (copiesText(line, texts, settings.copied_words)) return dropped("copied_text_dropped");
    const support = await input.score?.(sources.join("\n"), line, signal) ?? null;
    return support !== null && support < settings.faithfulness_floor ? dropped("unsupported_detail_dropped") : line;
  };
  return {
    why: await answer(reply.why),
    how: await answer(reply.how),
    report_story_ids: reports.map(report => report.story_id),
    reasons: [...reasons],
  };
}

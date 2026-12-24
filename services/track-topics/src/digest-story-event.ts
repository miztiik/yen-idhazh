/** What one consolidated summary do several reports of an event support, and does it stay true to them? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import nlp from "compromise";
import { z } from "zod";
import { cleanLine } from "./clean-model-line";
import type { EventDigest, EventReport } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";
import type { Score } from "./score-faithfulness";

const MAX_WHO = 4;
const MAX_UPDATES = 4;

function replySchema(reports: number) {
  const text = (maxLength: number) => ({ type: "string", maxLength });
  const report = { type: "integer", enum: Array.from({ length: reports }, (_, index) => index + 1) };
  return {
    type: "object",
    additionalProperties: false,
    required: ["headline", "summary", "who", "where", "when", "why_how", "updates", "conflicts"],
    properties: {
      headline: { ...text(90), minLength: 1 },
      summary: { ...text(450), minLength: 1 },
      who: { type: "array", maxItems: MAX_WHO, items: text(30) },
      where: text(60),
      when: text(40),
      why_how: text(160),
      updates: { type: "array", maxItems: MAX_UPDATES, items: {
        type: "object", additionalProperties: false, required: ["report", "adds"],
        properties: { report, adds: text(120) },
      } },
      conflicts: { type: "array", maxItems: 1, items: {
        type: "object", additionalProperties: false, required: ["reports", "point"],
        properties: { reports: { type: "array", minItems: 2, maxItems: 4, items: report }, point: text(120) },
      } },
    },
  };
}

const Reply = z.strictObject({
  headline: z.string(),
  summary: z.string(),
  who: z.array(z.string()),
  where: z.string(),
  when: z.string(),
  why_how: z.string(),
  updates: z.array(z.strictObject({ report: z.int(), adds: z.string() })),
  conflicts: z.array(z.strictObject({ reports: z.array(z.int()), point: z.string() })),
});

export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*/gu) ?? []).map(number => number.replaceAll(",", ""));
}

const sentences = (text: string): string[] =>
  // compromise treats the "Rs." before an amount as the end of a sentence.
  nlp(text.replace(/\bRs\.(?=\s*\d)/gu, "Rs")).sentences().out("array");

/** A summary is only as supported as its weakest sentence, read against every report it merged. */
async function scoreSummary(summary: string, premise: string, score: Score, signal: AbortSignal) {
  let weakest: number | null = null;
  for (const sentence of sentences(summary)) {
    const value = await score(premise, sentence, signal);
    if (value !== null && (weakest === null || value < weakest)) weakest = value;
  }
  return weakest;
}

function fallbackDigest(
  reports: readonly EventReport[], chars: number, faithfulness: number | null, reasons: string[], rejected: string | null,
): EventDigest {
  return {
    headline: cleanLine(reports[0]!.title),
    summary: cleanLine(reports[0]!.summary).slice(0, chars),
    who: [], where: "", when: "", why_how: "", updates: [], conflicts: [],
    report_story_ids: reports.map(report => report.story_id),
    faithfulness,
    fallback: true,
    reasons,
    rejected_summary: rejected,
  };
}

export async function digestStoryEvent(input: {
  reports: readonly EventReport[];
  settings: TrackTopicsSettings["digests"];
  system: string;
  generate: Generate;
  score: Score | null;
  signal: AbortSignal;
}): Promise<EventDigest> {
  const { settings, signal } = input;
  const reports = input.reports.slice(0, settings.max_reports);
  // The date is part of what a report says, so a date the digest states is not an invented number.
  const sources = reports.map(report => `(${report.date}) ${report.title}. ${report.summary}`.slice(0, settings.report_chars));
  const user = untrustedBlock(reports.map((report, index) => `[${index + 1}] ${report.source_name}: ${sources[index]}`).join("\n\n"));
  let reply: z.infer<typeof Reply>;
  try {
    reply = Reply.parse(JSON.parse(await input.generate({
      system: input.system, user, name: "event_digest", schema: replySchema(reports.length),
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal,
    })));
  } catch (error) {
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    return fallbackDigest(reports, settings.report_chars, null, ["unusable_reply"], null);
  }
  const headline = cleanLine(reply.headline);
  const summary = cleanLine(reply.summary);
  let updates = reply.updates
    .filter(update => update.report >= 1 && update.report <= reports.length)
    .map(update => ({ report: update.report, adds: cleanLine(update.adds) }))
    .filter(update => update.adds !== "");
  const known = new Set(sources.flatMap(numbersIn));
  const invented = numbersIn([headline, summary, ...updates.map(update => update.adds)].join(" "))
    .filter(number => !known.has(number));
  if (summary === "" || headline === "") return fallbackDigest(reports, settings.report_chars, null, ["empty_summary"], null);
  if (invented.length > 0) return fallbackDigest(reports, settings.report_chars, null, ["unsupported_number"], summary);
  let faithfulness: number | null = null;
  const reasons: string[] = [];
  if (input.score !== null) {
    faithfulness = await scoreSummary(summary, sources.join("\n"), input.score, signal);
    if (faithfulness !== null && faithfulness < settings.faithfulness_floor) {
      return fallbackDigest(reports, settings.report_chars, faithfulness, ["unfaithful_summary"], summary);
    }
    const supported = [];
    for (const update of updates) {
      const value = await input.score(sources[update.report - 1]!, update.adds, signal);
      if (value === null || value >= settings.faithfulness_floor) supported.push(update);
    }
    if (supported.length < updates.length) reasons.push("unsupported_update_dropped");
    updates = supported;
  }
  return {
    headline,
    summary,
    who: reply.who.map(cleanLine).filter(Boolean).slice(0, MAX_WHO),
    where: cleanLine(reply.where),
    when: cleanLine(reply.when),
    why_how: cleanLine(reply.why_how),
    updates,
    conflicts: reply.conflicts
      .map(conflict => ({ reports: conflict.reports.filter(report => report >= 1 && report <= reports.length), point: cleanLine(conflict.point) }))
      .filter(conflict => conflict.reports.length >= 2 && conflict.point !== ""),
    report_story_ids: reports.map(report => report.story_id),
    faithfulness,
    fallback: false,
    reasons,
    rejected_summary: null,
  };
}

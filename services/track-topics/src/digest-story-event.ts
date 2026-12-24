/** What one consolidated summary do several reports of an event support, and does it stay true to them? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { cleanLine, completeLine } from "./clean-model-line";
import type { EventDigest, EventReport } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";
import type { Score } from "./score-faithfulness";
import { splitSentences } from "./split-sentences";

const MAX_WHO = 4;
const MAX_UPDATES = 4;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const MONTH = `(?:${[...MONTHS, ...MONTHS.map(month => month.slice(0, 3))].join("|")})\\.?`;
const MONTH_THEN_DAYS = new RegExp(`\\b(${MONTH}) (\\d{1,2}) ?[-\\u2013] ?(\\d{1,2})\\b`, "giu");
const DAYS_THEN_MONTH = new RegExp(`\\b(\\d{1,2}) ?[-\\u2013] ?(\\d{1,2}) (${MONTH})`, "giu");
// A conflict cites reports by their number, which the sources need not state.
const REPORT_REFERENCE = /\breports? (?:10|[1-9])(?![\d%]|[.,]\d)(?:(?:, ?(?:and )?| and )(?:10|[1-9])(?![\d%]|[.,]\d))*/giu;

// The caps sit well above the lengths the prompt asks for, so a reply is rarely cut by the grammar.
function replySchema(reports: number, settings: TrackTopicsSettings["digests"]) {
  const text = (maxLength: number) => ({ type: "string", maxLength });
  const detail = text(settings.detail_chars);
  const report = { type: "integer", enum: Array.from({ length: reports }, (_, index) => index + 1) };
  return {
    type: "object",
    additionalProperties: false,
    required: ["headline", "summary", "who", "where", "when", "why_how", "updates", "conflicts"],
    properties: {
      headline: { ...text(settings.headline_chars), minLength: 1 },
      summary: { ...text(settings.summary_chars), minLength: 1 },
      who: { type: "array", maxItems: MAX_WHO, items: text(settings.name_chars) },
      where: detail,
      when: detail,
      why_how: detail,
      updates: { type: "array", maxItems: MAX_UPDATES, items: {
        type: "object", additionalProperties: false, required: ["report", "adds"],
        properties: { report, adds: detail },
      } },
      conflicts: { type: "array", maxItems: 1, items: {
        type: "object", additionalProperties: false, required: ["reports", "point"],
        properties: { reports: { type: "array", minItems: 2, maxItems: 4, items: report }, point: detail },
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

/** The ways a report's own day may be written, whose digits therefore add no fact. */
function writtenDay(date: string): RegExp {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const name = `(?:${MONTHS[month - 1]}|${MONTHS[month - 1]!.slice(0, 3)}\\.?)`;
  const dayOfMonth = `0?${day}(?:st|nd|rd|th)?`;
  return new RegExp(`\\b(?:${date}|${name} ${dayOfMonth}(?:, ${year})?|${dayOfMonth} ${name}(?:,? ${year})?)\\b`, "giu");
}

/** A check for figures that neither a report's words nor its date state. */
function findsNewNumbers(facts: readonly string[], dates: readonly string[]) {
  const known = new Set(facts.flatMap(numbersIn));
  // Whole dates go before bare years, so no date is left half removed.
  const forms = [
    ...[...new Set(dates)].map(writtenDay),
    ...[...new Set(dates.map(date => date.slice(0, 4)))].map(year => new RegExp(`\\b${year}\\b`, "gu")),
  ];
  return (text: string) => {
    const spread = text.replace(MONTH_THEN_DAYS, "$1 $2 $1 $3").replace(DAYS_THEN_MONTH, "$1 $3 $2 $3");
    return numbersIn(forms.reduce((rest, form) => rest.replace(form, " "), spread)).some(number => !known.has(number));
  };
}

/** A summary is only as supported as its weakest sentence, read against every report it merged. */
async function scoreSummary(summary: string, premise: string, score: Score, signal: AbortSignal) {
  let weakest: number | null = null;
  for (const sentence of splitSentences(summary)) {
    const value = await score(premise, sentence, signal);
    if (value !== null && (weakest === null || value < weakest)) weakest = value;
  }
  return weakest;
}

function fallbackDigest(
  reports: readonly EventReport[], faithfulness: number | null, reasons: string[], rejected: string | null,
): EventDigest {
  return {
    headline: cleanLine(reports[0]!.title),
    summary: cleanLine(reports[0]!.summary),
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
  const facts = reports.map(report => `${report.title}. ${report.summary}`.slice(0, settings.report_chars));
  const sources = reports.map((report, index) => `(${report.date}) ${facts[index]}`);
  const user = untrustedBlock(reports.map((report, index) => `[${index + 1}] ${report.source_name}: ${sources[index]}`).join("\n\n"));
  let reply: z.infer<typeof Reply>;
  try {
    reply = Reply.parse(JSON.parse(await input.generate({
      system: input.system, user, name: "event_digest", schema: replySchema(reports.length, settings),
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal,
    })));
  } catch (error) {
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    return fallbackDigest(reports, null, ["unusable_reply"], null);
  }
  const headline = completeLine(reply.headline, settings.headline_chars);
  const summary = completeLine(reply.summary, settings.summary_chars);
  const invents = findsNewNumbers(facts, reports.map(report => report.date));
  if (summary === "" || headline === "") return fallbackDigest(reports, null, ["empty_summary"], null);
  if (invents(headline) || invents(summary)) return fallbackDigest(reports, null, ["unsupported_number"], summary);

  const reasons = new Set<string>();
  const supportedFigures = (value: string) => {
    if (!invents(value)) return true;
    reasons.add("unsupported_number_dropped");
    return false;
  };
  const detail = (value: string) => {
    const line = completeLine(value, settings.detail_chars);
    return supportedFigures(line) ? line : "";
  };
  const known = (report: number) => report >= 1 && report <= reports.length;
  const who = reply.who.filter(name => name.length < settings.name_chars).map(cleanLine)
    .filter(name => name !== "" && supportedFigures(name)).slice(0, MAX_WHO);
  const where = detail(reply.where);
  const when = detail(reply.when);
  let whyHow = detail(reply.why_how);
  let updates = reply.updates.filter(update => known(update.report))
    .map(update => ({ report: update.report, adds: detail(update.adds) }))
    .filter(update => update.adds !== "");
  const conflicts = reply.conflicts
    .map(conflict => {
      const point = completeLine(conflict.point, settings.detail_chars);
      return { reports: conflict.reports.filter(known), point: supportedFigures(point.replace(REPORT_REFERENCE, " ")) ? point : "" };
    })
    .filter(conflict => conflict.reports.length >= 2 && conflict.point !== "");

  let faithfulness: number | null = null;
  if (input.score !== null) {
    const premise = sources.join("\n");
    faithfulness = await scoreSummary(summary, premise, input.score, signal);
    if (faithfulness !== null && faithfulness < settings.faithfulness_floor) {
      return fallbackDigest(reports, faithfulness, ["unfaithful_summary"], summary);
    }
    if (whyHow !== "" && (await input.score(premise, whyHow, signal) ?? 1) < settings.faithfulness_floor) {
      reasons.add("unsupported_detail_dropped");
      whyHow = "";
    }
    const supported = [];
    for (const update of updates) {
      const value = await input.score(sources[update.report - 1]!, update.adds, signal);
      if (value === null || value >= settings.faithfulness_floor) supported.push(update);
    }
    if (supported.length < updates.length) reasons.add("unsupported_update_dropped");
    updates = supported;
  }
  return {
    headline,
    summary,
    who,
    where,
    when,
    why_how: whyHow,
    updates,
    conflicts,
    report_story_ids: reports.map(report => report.story_id),
    faithfulness,
    fallback: false,
    reasons: [...reasons],
    rejected_summary: null,
  };
}

/** Which UTC period does a date phrase name, read from the article's publication time? */
import * as chrono from "chrono-node";
import type { StoryPeriodPrecision } from "@idhazh/common-contracts";

export type StoryPeriod = { from: string; to: string; precision: StoryPeriodPrecision };

const DAY_MS = 86_400_000;
const COUNT = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|few|several|couple of)";
const UNIT = "(?:hour|day|week|month|year|decade)";
// A span of time, a recurrence, a quarter or a date counted from another event names no period of its own.
const UNSUPPORTED = [
  new RegExp(`\\b(?:past|last|next|previous|coming|first)\\s+${COUNT}\\s+${UNIT}s?\\b`, "iu"),
  new RegExp(`\\bpast\\s+${UNIT}\\b`, "iu"),
  new RegExp(`\\bthe\\s+(?:next|following|previous)\\s+${UNIT}\\b`, "iu"),
  new RegExp(`\\b${UNIT}s?\\s+(?:after|before|earlier|later)\\b`, "iu"),
  new RegExp(`\\b\\d+\\s+${UNIT}s?\\s+(?:to|through|ending|until)\\b`, "iu"),
  /\bwithin\b|\bfirst time in\b|\bevery\b|\beach\b|\bquarter\b|\bhalf\b|\bweekends\b/iu,
];
// Read forward only when the action is planned: said of a past one, these count back from somewhere unknown.
const AHEAD = new RegExp(`\\bin\\s+${COUNT}\\s+${UNIT}s?\\b|\\bend of (?:the )?(?:week|month|year)\\b`, "iu");
// Chrono reads these against the publication day itself.
const CHRONO_RELATIVE = /\b(?:last|next|past)\b/iu;
// spaCy marks a bare year as a date, which chrono does not read.
const BARE_YEAR = /^(?:(?:in|by|during|early|mid|late|all of|the year|the (?:whole|entire)(?: of)?)[\s-]+)*((?:19|20)\d{2})$/iu;

const weekendPhrase = (lead: string) =>
  new RegExp(`^(?:(?:over|on|during|at)\\s+)?${lead}weekend(?:['\\u2019]s)?$`, "iu");
// Only these are counted from the publication day; any other weekend is dated by the date it names.
const BARE_WEEKEND = weekendPhrase("(?:the\\s+)?");
const THIS_WEEKEND = weekendPhrase("this\\s+");
const COMING_WEEKEND = weekendPhrase("(?:(?:this|the)\\s+)?(?:up)?coming\\s+");
const LAST_OR_NEXT_WEEKEND = weekendPhrase("(?:the\\s+)?(?:(?:this\\s+)?past|last|next)\\s+");
const WEEKEND_WORDS = /\b(?:(?:the|a|one)\s+)?(?:(?:first|second|third|fourth|fifth|last|next|opening|final|\d+(?:st|nd|rd|th))\s+)?weekend(?:['\u2019]s)?(?:\s+(?:of|in)\b)?/giu;

const utcDay = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day);
const stamp = (at: number) => new Date(at).toISOString().slice(0, 10);
const weekday = (at: number) => new Date(at).getUTCDay();
const periodOf = (held: { from: number; to: number }, precision: StoryPeriodPrecision): StoryPeriod =>
  ({ from: stamp(held.from), to: stamp(held.to), precision });

function bucket(at: number, precision: StoryPeriodPrecision | "weekend"): { from: number; to: number } {
  const date = new Date(at);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const monday = at - ((weekday(at) + 6) % 7) * DAY_MS;
  if (precision === "weekend") return { from: monday + 5 * DAY_MS, to: monday + 6 * DAY_MS };
  if (precision === "week") return { from: monday, to: monday + 6 * DAY_MS };
  if (precision === "month") return { from: utcDay(year, month, 1), to: utcDay(year, month + 1, 0) };
  if (precision === "year") return { from: utcDay(year, 1, 1), to: utcDay(year, 12, 31) };
  return { from: at, to: at };
}

function precisionOf(phrase: string, start: chrono.ParsedComponents): StoryPeriodPrecision | "weekend" | null {
  const certain = (part: chrono.Component) => start.isCertain(part);
  if (/\bweekend\b/iu.test(phrase)) return "weekend";
  // "the third week of January" names no week chrono can place; "the week of 3 March" does.
  if (/\bweek of\b/iu.test(phrase) && !certain("day")) return certain("month") ? "month" : null;
  if (/\bweeks?\b/iu.test(phrase) && !certain("weekday")) return "week";
  // A clock time alone names no day, but "this morning" names the day of publication.
  if (certain("day") || certain("weekday") || /\bthis\s+(?:morning|afternoon|evening)\b/iu.test(phrase)) return "day";
  if (certain("month")) return "month";
  return certain("year") ? "year" : null;
}

function shiftYear(period: { from: number; to: number }, years: number): { from: number; to: number } {
  const move = (at: number) => {
    const date = new Date(at);
    return utcDay(date.getUTCFullYear() + years, date.getUTCMonth() + 1, date.getUTCDate());
  };
  return { from: move(period.from), to: move(period.to) };
}

/**
 * A planned action looks ahead and a reported one looks back, so a weekday or a month without a year takes that
 * side of the publication day. Returns null for a phrase that names no day, week, month or year.
 */
export function resolveStoryDate(
  phrase: string, publishedAt: string, planned: boolean, presentTense = false,
): StoryPeriod | null {
  if (UNSUPPORTED.some(pattern => pattern.test(phrase)) || (!planned && AHEAD.test(phrase))) return null;
  const year = Number(BARE_YEAR.exec(phrase)?.[1]);
  if (year) {
    // A past action cannot fall in a year after publication.
    return !planned && year > Number(publishedAt.slice(0, 4)) ? null
      : periodOf({ from: utcDay(year, 1, 1), to: utcDay(year, 12, 31) }, "year");
  }
  const published = Date.parse(`${publishedAt.slice(0, 10)}T00:00:00Z`);
  const comingSaturday = published + ((6 - weekday(published) + 7) % 7) * DAY_MS;
  const lastSaturday = published - ((weekday(published) + 1) % 7) * DAY_MS;
  if (THIS_WEEKEND.test(phrase)) return periodOf(bucket(published, "weekend"), "day");
  if (COMING_WEEKEND.test(phrase)) return periodOf(bucket(comingSaturday, "weekend"), "day");
  if (BARE_WEEKEND.test(phrase)) return periodOf(bucket(planned ? comingSaturday : lastSaturday, "weekend"), "day");
  // "the weekend of March 3" names March 3; a weekend that names no date stays unknown.
  if (/\bweekend\b/iu.test(phrase) && !LAST_OR_NEXT_WEEKEND.test(phrase)) {
    return resolveStoryDate(phrase.replace(WEEKEND_WORDS, " ").trim(), publishedAt, planned, presentTense);
  }
  const result = chrono.en.parse(phrase, { instant: new Date(publishedAt), timezone: 0 })[0];
  if (result === undefined) return null;
  const precision = precisionOf(phrase, result.start);
  if (precision === null) return null;
  const dayOf = (parts: chrono.ParsedComponents) => utcDay(parts.get("year")!, parts.get("month")!, parts.get("day")!);
  const certain = (part: chrono.Component) => result.start.isCertain(part);
  let start = dayOf(result.start);
  let shift = 0;
  if (precision === "week" && /\bthis\s+week\b/iu.test(phrase)) start = published;
  else if (precision === "day" && certain("weekday") && !certain("day") && !CHRONO_RELATIVE.test(phrase)) {
    // A "coming" Friday, and the "this Friday" of a present-tense schedule, are still ahead.
    const forward = planned || /\b(?:up)?coming\b/iu.test(phrase) || (presentTense && /\bthis\b/iu.test(phrase));
    const until = (result.start.get("weekday")! - weekday(published) + 7) % 7;
    const onSide = published + (forward ? until : -((7 - until) % 7)) * DAY_MS;
    shift = onSide - start;
    start = onSide;
  }
  let period = bucket(start, precision);
  if (result.end) {
    // A weekday that closes a range moves with the weekday that opens it.
    const end = dayOf(result.end) + (result.end.isCertain("day") ? 0 : shift);
    period = { from: period.from, to: Math.max(period.to, bucket(end, precision).to) };
  }
  if (certain("month") && !certain("year")) {
    if (planned && period.to < published) period = shiftYear(period, 1);
    if (!planned && period.from > published) period = shiftYear(period, -1);
  }
  return periodOf(period, precision === "weekend" ? "day" : precision);
}

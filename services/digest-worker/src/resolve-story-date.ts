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
  /\bwithin\b|\bfirst time in\b|\bevery\b|\beach\b|\bquarter\b|\bhalf\b/iu,
];
// Read forward only when the action is planned: said of a past one, these count back from somewhere unknown.
const AHEAD = new RegExp(`\\bin\\s+${COUNT}\\s+${UNIT}s?\\b|\\bend of (?:the )?(?:week|month|year)\\b`, "iu");
const MODIFIED = /\b(?:last|next|this)\b/iu;

const utcDay = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day);
const stamp = (at: number) => new Date(at).toISOString().slice(0, 10);
const weekday = (at: number) => new Date(at).getUTCDay();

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
export function resolveStoryDate(phrase: string, publishedAt: string, planned: boolean): StoryPeriod | null {
  if (UNSUPPORTED.some(pattern => pattern.test(phrase)) || (!planned && AHEAD.test(phrase))) return null;
  const result = chrono.en.parse(phrase, { instant: new Date(publishedAt), timezone: 0 })[0];
  if (result === undefined) return null;
  const precision = precisionOf(phrase, result.start);
  if (precision === null) return null;
  const published = Date.parse(`${publishedAt.slice(0, 10)}T00:00:00Z`);
  const dayOf = (parts: chrono.ParsedComponents) => utcDay(parts.get("year")!, parts.get("month")!, parts.get("day")!);
  const certain = (part: chrono.Component) => result.start.isCertain(part);
  const modified = MODIFIED.test(phrase);
  let start = dayOf(result.start);
  if (precision === "week" && /\bthis\s+week\b/iu.test(phrase)) start = published;
  if (precision === "weekend" && !modified) {
    // The Saturday of the weekend ahead of, or behind, the publication day.
    start = planned ? published + ((6 - weekday(published) + 7) % 7) * DAY_MS
      : published - ((weekday(published) + 1) % 7) * DAY_MS;
  } else if (precision === "day" && certain("weekday") && !certain("day") && !modified) {
    const ahead = (result.start.get("weekday")! - weekday(published) + 7) % 7;
    start = planned ? published + ahead * DAY_MS : published - ((7 - ahead) % 7) * DAY_MS;
  }
  let period = bucket(start, precision);
  if (result.end) period = { from: period.from, to: Math.max(period.to, bucket(dayOf(result.end), precision).to) };
  if (certain("month") && !certain("year")) {
    if (planned && period.to < published) period = shiftYear(period, 1);
    if (!planned && period.from > published) period = shiftYear(period, -1);
  }
  return { from: stamp(period.from), to: stamp(period.to), precision: precision === "weekend" ? "day" : precision };
}

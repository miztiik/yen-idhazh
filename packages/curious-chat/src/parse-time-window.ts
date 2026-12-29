/** Which UTC days does a question ask about? */
import type { BrowserChatSettings } from "./declare-chat-config";

/** First and last UTC day, both included, as YYYY-MM-DD. */
export interface TimeWindow {
  from: string;
  to: string;
}

/** A named period as days since 1970, read against today's day number. */
export type DatePeriod = (today: number) => { first: number; last: number };

type Groups = Record<string, string | undefined>;
interface DateRule {
  pattern: string;
  read: (groups: Groups) => DatePeriod | null;
}

const DAY_MS = 86_400_000;
const dayNumber = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY_MS;
const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const yearOf = (day: number) => new Date(day * DAY_MS).getUTCFullYear();
const monthOf = (day: number) => new Date(day * DAY_MS).getUTCMonth() + 1;

// English calendar words are the grammar of a date, not tuning: changing one changes what a date means.
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const ANY_MONTH = `(?:${MONTHS.join("|")}|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)`;
const monthNumber = (name: string) => MONTHS.findIndex(full => full.startsWith(name.slice(0, 3).toLowerCase())) + 1;

const wholeMonth = (month: number, year: number | null): DatePeriod | null => {
  if (month < 1 || month > 12) return null;
  return today => {
    // A month with no year is the last one that has started.
    const named = year ?? (month > monthOf(today) ? yearOf(today) - 1 : yearOf(today));
    return { first: dayNumber(named, month, 1), last: dayNumber(named, month + 1, 0) };
  };
};

const oneDay = (month: number, day: number, year: number | null): DatePeriod | null => {
  // 2000 is a leap year, so 29 February passes until the year is known.
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2000, month, 0)).getUTCDate()) return null;
  return today => {
    const named = year ?? (dayNumber(yearOf(today), month, day) > today ? yearOf(today) - 1 : yearOf(today));
    const number = dayNumber(named, month, day);
    return { first: number, last: number };
  };
};

const daysAgo = (days: number): DatePeriod => today => ({ first: today - days, last: today - days });

// Weeks run Monday to Sunday; "this" period ends today, "last" is the whole one before it.
const weekAgo = (weeks: number): DatePeriod => today => {
  const monday = today - ((new Date(today * DAY_MS).getUTCDay() + 6) % 7) - 7 * weeks;
  return { first: monday, last: monday + 6 };
};
const monthAgo = (months: number): DatePeriod => today => ({
  first: dayNumber(yearOf(today), monthOf(today) - months, 1),
  last: dayNumber(yearOf(today), monthOf(today) - months + 1, 0),
});

const year = (groups: Groups) => (groups.y ? Number(groups.y) : null);
const PREPOSITION = "(?:\\b(?<prep>in|on|from|during|since|for|of|over|until|between|around|early|late|mid)[\\s-]+(?:the\\s+)?)?";
const POSSESSIVE = "(?:['\\u2019]s)?";

// Most specific first, so "20 December" is one day before "December" can claim the month.
const RULES: DateRule[] = [
  {
    pattern: "\\b(?<y>\\d{4})-(?<m>\\d{2})(?:-(?<d>\\d{2}))?\\b",
    read: g => (g.d ? oneDay(Number(g.m), Number(g.d), year(g)) : wholeMonth(Number(g.m), year(g))),
  },
  {
    pattern: `\\b(?<d>\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(?<mn>${ANY_MONTH})\\b\\.?(?:,?\\s+(?<y>\\d{4}))?`,
    read: g => oneDay(monthNumber(g.mn!), Number(g.d), year(g)),
  },
  {
    pattern: `\\b(?<mn>${ANY_MONTH})\\b\\.?\\s+(?<d>\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(?<y>\\d{4}))?`,
    read: g => oneDay(monthNumber(g.mn!), Number(g.d), year(g)),
  },
  { pattern: `\\b(?<mn>${ANY_MONTH})\\b\\.?\\s+(?<y>\\d{4})\\b`, read: g => wholeMonth(monthNumber(g.mn!), year(g)) },
  {
    pattern: "\\b(?<mn>january|february|april|june|july|september|october|november|december)\\b",
    read: g => wholeMonth(monthNumber(g.mn!), null),
  },
  {
    // "may", "march" and "august" are also English words, so they are months only after a date preposition.
    pattern: "(?<=\\b(?:in|during|since|early|late|mid|last|this|of|from|until|between)[\\s-])(?<mn>march|may|august)\\b",
    read: g => wholeMonth(monthNumber(g.mn!), null),
  },
  {
    pattern: `\\b(?<word>today|tonight|yesterday)${POSSESSIVE}\\b`,
    read: g => daysAgo(g.word!.toLowerCase() === "yesterday" ? 1 : 0),
  },
  { pattern: "\\bthis\\s+(?:morning|afternoon|evening)\\b", read: () => daysAgo(0) },
  {
    pattern: `\\b(?<which>this|last|past)\\s+(?<unit>week|month)${POSSESSIVE}\\b`,
    read: g => {
      const which = g.which!.toLowerCase();
      const week = g.unit!.toLowerCase() === "week";
      if (which === "past") return today => ({ first: today - (week ? 6 : 29), last: today });
      const ago = which === "last" ? 1 : 0;
      return week ? weekAgo(ago) : monthAgo(ago);
    },
  },
];

/** The question without its date words, the periods they name, and whether they say when things happened. */
export function readDateWords(question: string): { rest: string; periods: DatePeriod[]; happened: boolean } {
  let rest = question;
  let happened = false;
  const periods: DatePeriod[] = [];
  for (const rule of RULES) {
    rest = rest.replace(new RegExp(PREPOSITION + rule.pattern, "giu"), (match: string, ...args: unknown[]) => {
      const groups = args.at(-1) as Groups;
      const period = rule.read(groups);
      if (!period) return match;
      const prep = groups.prep?.toLowerCase();
      // "In October" says when it happened; "October's news" or "from October" when it was reported.
      happened ||= prep === "in" || prep === "during";
      periods.push(prep === "since"
        ? today => ({ first: period(today).first, last: today })
        : period);
      return " ";
    });
  }
  return { rest: rest.replace(/\s+/gu, " ").trim(), periods, happened };
}

/**
 * The days an answer may read: the default window ending today, or the span of every named period,
 * kept inside the oldest reachable day. Null when the named dates lie wholly outside that reach.
 */
export function resolveTimeWindow(
  periods: readonly DatePeriod[], today: string, settings: BrowserChatSettings,
): TimeWindow | null {
  const now = Date.parse(`${today}T00:00:00Z`) / DAY_MS;
  const spans = periods.length > 0
    ? periods.map(period => period(now))
    : [{ first: now - (settings.window_days - 1), last: now }];
  const first = Math.max(now - (settings.max_window_days - 1), Math.min(...spans.map(span => span.first)));
  const last = Math.min(now, Math.max(...spans.map(span => span.last)));
  return first <= last ? { from: isoDay(first), to: isoDay(last) } : null;
}

/**
 * The days before `window`, back to `days` ending today, whose stories give background; null when the
 * window already reaches that far.
 */
export function resolveBackgroundWindow(window: TimeWindow, today: string, days: number): TimeWindow | null {
  const from = isoDay(Date.parse(`${today}T00:00:00Z`) / DAY_MS - (days - 1));
  const to = isoDay(Date.parse(`${window.from}T00:00:00Z`) / DAY_MS - 1);
  return from <= to ? { from, to } : null;
}

export function inWindow(date: string, window: TimeWindow | null): boolean {
  return window !== null && date >= window.from && date <= window.to;
}

/** True when the question names no dates and its window stops short of the furthest reachable day. */
export function canLookFurther(question: string, window: TimeWindow | null, settings: BrowserChatSettings): boolean {
  if (window === null || readDateWords(question).periods.length > 0) return false;
  return (Date.parse(window.to) - Date.parse(window.from)) / DAY_MS + 1 < settings.max_window_days;
}

/** What do the planner's history and the publication census say about each active source? */
import {
  countsAgainstSource, SOURCE_HEALTH_VIEW_VERSION, SourceHealthViewSchema,
} from "@idhazh/common-contracts";
import type { SourceAvailability, SourceDayYield, SourceHealthRow, SourceHealthView } from "@idhazh/common-contracts";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";

export type SourceHealthSettings = Readonly<{
  reliability_floor: number; reliability_window_days: number; penalty_enabled: boolean;
  min_complete_days: number; dwell_days: number; alarm_point: number; alarm_min_decisions: number;
  auto_retire: boolean;
}>;

/** The planner's saved view of one source; `observed` says whether its history names the address at all. */
export type SourceEvidence = Readonly<{
  observed: boolean; lifecycle: "eligible" | "resting" | "retired" | "unknown"; strikes: number | null;
  retired_at: string | null; availability_updated_at: string | null;
  article_pass_rate: number | null; article_captures: number | null;
}>;

export type CensusItem = Pick<ItemHealthRow, "date" | "url_key" | "source_id" | "outcome" | "code">;
/** One address the planner refused, on one day, for a reason the source owns. */
export type SourceRefusal = Readonly<{ date: string; source_id: string; url_key: string }>;

type Counts = { opportunities: number; publications: number; source_failures: number };

function censusDates(items: readonly CensusItem[], today: string, keep: number): string[] {
  return [...new Set(items.filter(item => item.date < today).map(item => item.date))].sort().slice(-keep);
}

// One address on one day is one offer however many runs tried or refused it, and a publication outranks a loss.
function countOffers(items: readonly CensusItem[], refusals: readonly SourceRefusal[]): Counts {
  const offered = new Set<string>(), published = new Set<string>(), lost = new Set<string>();
  for (const item of items) {
    const address = `${item.date} ${item.url_key}`;
    offered.add(address);
    if (item.outcome === "ok") published.add(address);
    else if (countsAgainstSource(item)) lost.add(address);
  }
  for (const refusal of refusals) {
    const address = `${refusal.date} ${refusal.url_key}`;
    offered.add(address);
    lost.add(address);
  }
  return {
    opportunities: offered.size,
    publications: published.size,
    source_failures: [...lost].filter(address => !published.has(address)).length,
  };
}

function availability(evidence: SourceEvidence | undefined): SourceAvailability {
  if (!evidence?.observed) return "never_asked";
  if (evidence.retired_at !== null) return "failing";
  if (evidence.lifecycle === "resting") return "resting";
  if (evidence.lifecycle === "unknown" || evidence.strikes === null) return "unavailable";
  if (evidence.strikes > 0) return "failing";
  return evidence.availability_updated_at === null ? "never_asked" : "answering";
}

/** The unbroken run of below-the-mark days at the newest end; a day with no decisions neither counts nor breaks it. */
function daysUnderTheMark(days: readonly SourceDayYield[], alarmPoint: number): number {
  let run = 0;
  for (let index = days.length - 1; index >= 0; index--) {
    const day = days[index]!;
    const decided = day.publications + day.source_failures;
    if (decided === 0) continue;
    if (day.publications / decided >= alarmPoint) return run;
    run++;
  }
  return run;
}

// Counted from the newest day on the axis, never from a wall clock.
function retiresOn(days: readonly SourceDayYield[], under: number, dwellDays: number): string | null {
  if (under <= 0 || days.length === 0) return null;
  const date = new Date(`${days.at(-1)!.date}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Math.max(dwellDays - under, 0));
  return date.toISOString().slice(0, 10);
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

function headline(rows: readonly SourceHealthRow[], completeDates: number, settings: SourceHealthSettings): string {
  if (rows.length === 0) return "No source is configured, so there is no figure on this page yet.";
  const floored = rows.filter(row => !row.retired && row.reliability_articles > 0
    && row.reliability <= settings.reliability_floor);
  if (floored.length) {
    return `${floored.length} of ${rows.length} feeds are discounted to the ${percent(settings.reliability_floor)} floor, `
      + "which is as far as the ranking takes one.";
  }
  const thin = rows.filter(row => {
    const decided = row.publications + row.source_failures;
    return !row.retired && row.availability === "answering" && decided >= settings.alarm_min_decisions
      && row.publications / decided < settings.alarm_point;
  });
  if (thin.length) {
    return `${thin.length} of ${rows.length} sources decided ${settings.alarm_min_decisions} or more addresses and `
      + `published under ${percent(settings.alarm_point)} of them, over ${completeDates} complete day(s).`;
  }
  const missing = rows.filter(row => row.reliability_articles === 0).length
    + rows.filter(row => row.publications + row.source_failures === 0).length
    + rows.filter(row => row.availability === "unavailable").length;
  return missing ? `${missing} figures on this page are not computed yet.` : "Nothing on this page is outside its bound.";
}

export function buildSourceHealthView(input: {
  feeds: readonly { id: string; title: string }[];
  evidence: ReadonlyMap<string, SourceEvidence>;
  items: readonly CensusItem[];
  refusals: readonly SourceRefusal[];
  settings: SourceHealthSettings;
  today: string;
  run_id: string;
  generated_at: string;
}): SourceHealthView {
  const { settings } = input;
  const dates = censusDates(input.items, input.today, settings.min_complete_days);
  const inside = new Set(dates);
  const axis = dates.slice(-settings.dwell_days);
  const itemsBySource = Map.groupBy(input.items.filter(item => inside.has(item.date)), item => item.source_id);
  const refusalsBySource = Map.groupBy(input.refusals.filter(refusal => inside.has(refusal.date)), refusal => refusal.source_id);
  const rows = [...input.feeds].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map((feed): SourceHealthRow => {
    const items = itemsBySource.get(feed.id) ?? [];
    const refused = refusalsBySource.get(feed.id) ?? [];
    const byDate = Map.groupBy(items, item => item.date);
    const refusedByDate = Map.groupBy(refused, refusal => refusal.date);
    const days = axis.map(date => ({ date, ...countOffers(byDate.get(date) ?? [], refusedByDate.get(date) ?? []) }));
    const totals = countOffers(items, refused);
    const evidence = input.evidence.get(feed.id);
    const rate = settings.penalty_enabled ? evidence?.article_pass_rate ?? null : null;
    const retiredAt = evidence?.retired_at ?? null;
    const under = daysUnderTheMark(days, settings.alarm_point);
    // A date is a claim, so it needs a full record and enough decisions.
    const judged = retiredAt === null && dates.length >= settings.min_complete_days
      && totals.publications + totals.source_failures >= settings.alarm_min_decisions;
    return {
      source_id: feed.id,
      title: feed.title,
      availability: availability(evidence),
      retired: retiredAt !== null,
      retired_on: retiredAt?.slice(0, 10) ?? null,
      ...totals,
      reliability: rate === null ? 1 : Math.max(settings.reliability_floor, Math.min(1, rate)),
      reliability_articles: rate === null ? 0 : evidence!.article_captures ?? 0,
      recent_days: days,
      days_under_the_mark: under,
      retires_on: judged ? retiresOn(days, under, settings.dwell_days) : null,
    };
  });
  return SourceHealthViewSchema.parse({
    version: SOURCE_HEALTH_VIEW_VERSION,
    generated_at: input.generated_at,
    run_id: input.run_id,
    headline_sentence: headline(rows, dates.length, settings),
    reliability_floor: settings.reliability_floor,
    reliability_window_days: settings.reliability_window_days,
    min_complete_days: settings.min_complete_days,
    complete_dates: dates.length,
    yield_readable: dates.length >= settings.min_complete_days,
    first_date: dates[0] ?? null,
    last_date: dates.at(-1) ?? null,
    yield_alarm_point: settings.alarm_point,
    yield_alarm_min_decisions: settings.alarm_min_decisions,
    dwell_days: settings.dwell_days,
    auto_retire: settings.auto_retire,
    dwell_dates: axis,
    sources: rows,
  });
}

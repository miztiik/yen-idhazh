/** Which committed knobs, sources and planner history feed one source view? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { FeedIngestConfigSchema, SourceArticleRefusalReasonSchema, SourcesFileSchema } from "@idhazh/common-contracts";
import { endpointKey, readFeedHistory } from "../../feed-ingest-plan/src/read-ledger-history/read-feed-history";
import { daysAscending } from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { readDayMetricsLedger } from "../../../backend/digest-publication/src/read-day-metrics-ledger";
import type { CensusItem, SourceEvidence, SourceHealthSettings, SourceRefusals } from "./build-source-health-view";

const PLANNER_HISTORY = "feed-health-state";
const App = z.object({
  collect: z.object({
    reliability_floor: z.number().gt(0).max(1).default(0.5),
    reliability_window_days: z.int().positive().default(30),
    source_yield_min_complete_days: z.int().positive().default(30),
    source_quality_dwell_days: z.int().positive().default(14),
    source_yield_alarm_point: z.number().gt(0).max(1).default(0.5),
    source_yield_alarm_min_decisions: z.int().positive().default(30),
    source_quality_auto_retire: z.boolean().default(false),
  }),
});

export async function readSourceHealthConfig(configRoot: string) {
  const read = async (name: string) => JSON.parse(await readFile(join(configRoot, name), "utf8")) as unknown;
  const [app, planner, sources, ledgers] = await Promise.all([
    read("idhazh.json").then(value => App.parse(value)),
    read("feed-ingest-plan.json").then(value => FeedIngestConfigSchema.parse(value)),
    read("sources.json").then(value => SourcesFileSchema.parse(value)),
    read("ledgers.json").then(parseLedgerCatalog),
  ]);
  const family = ledgers.families.find(held => held.ledgers.some(entry => entry.name === PLANNER_HISTORY));
  if (family === undefined) throw new Error("The planner history ledger is not registered");
  const health = {
    name: PLANNER_HISTORY, family: family.name, grain: "raw-and-compact" as const,
    lifecycle_status: family.lifecycle_status, prefix: ledgers.require(PLANNER_HISTORY).prefix.split("/"),
  };
  const { collect } = app;
  const settings: SourceHealthSettings = {
    reliability_floor: collect.reliability_floor, reliability_window_days: collect.reliability_window_days,
    penalty_enabled: planner.curate_articles.source_reliability_penalty_enabled,
    min_complete_days: collect.source_yield_min_complete_days, dwell_days: collect.source_quality_dwell_days,
    alarm_point: collect.source_yield_alarm_point, alarm_min_decisions: collect.source_yield_alarm_min_decisions,
    auto_retire: collect.source_quality_auto_retire,
  };
  return {
    settings, health, planner,
    sources: sources.feeds.filter(feed => feed.status === "active"),
  };
}
export type SourceHealthConfig = Awaited<ReturnType<typeof readSourceHealthConfig>>;

function daysBefore(today: string, count: number): string {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - count);
  return day.toISOString().slice(0, 10);
}

/** The named days one view may read. Twice the census window tolerates quiet days without an unbounded read. */
export function sourceHealthDays(config: SourceHealthConfig, today: string) {
  const { feedback } = config.planner;
  const planner = Math.max(feedback.lifecycle_window_days, config.settings.reliability_window_days)
    + feedback.request_report_closed_days;
  return {
    census: daysAscending(daysBefore(today, 2 * config.settings.min_complete_days), daysBefore(today, 1)),
    planner: daysAscending(daysBefore(today, planner - 1), today),
  };
}

/** `root` holds `state/` with the named days already in place. */
export async function readSourceHealthEvidence(input: {
  root: string; configRoot: string; config: SourceHealthConfig; now: string;
}) {
  const { root, config, now } = input;
  const { planner, settings } = config;
  const days = sourceHealthDays(config, now.slice(0, 10));
  const history = await readFeedHistory({
    root, now, concurrency: planner.harvest.concurrency, health: config.health,
    health_days: days.planner.map(day => ({ day })),
    sources: config.sources.map(feed => ({
      feed_id: feed.id, publisher_id: feed.publisher_id, feed_url: feed.url, title: feed.title,
      status: feed.status, weight: feed.weight,
    })),
    policy: { reliability_window_days: settings.reliability_window_days, reliability_floor: settings.reliability_floor },
    lifecycle_policy: planner.availability, lifecycle_window_days: planner.feedback.lifecycle_window_days,
    request_report_closed_days: planner.feedback.request_report_closed_days,
  });
  const endpoints = new Map(config.sources.map(feed => [feed.id, endpointKey(feed.url)]));
  const observed = new Set([...history.uses.feed_rest.rows, ...history.uses.feed_rest.partial_rows]
    .filter(row => row.feed_id !== undefined && endpoints.get(row.feed_id) === row.endpoint_key)
    .map(row => row.feed_id!));
  const evidence = new Map<string, SourceEvidence>([...history.sources].map(([id, held]) => [id, {
    observed: observed.has(id), lifecycle: held.lifecycle, strikes: held.strikes, retired_at: held.retired_at,
    availability_updated_at: held.availability_updated_at,
    article_pass_rate: held.article_pass_rate ?? null, article_captures: held.article_captures ?? null,
  }]));

  // A later attempt of one run replaces its first, so only the highest attempt counts.
  const admissions = new Map<string, (typeof history.uses.article_admission.rows)[number]>();
  for (const row of history.uses.article_admission.rows) {
    if (endpoints.get(row.feed_id) !== row.endpoint_key) continue;
    const key = JSON.stringify([row.date, row.run_id, row.feed_id]);
    if ((admissions.get(key)?.attempt ?? 0) <= row.attempt) admissions.set(key, row);
  }
  const refusals: SourceRefusals[] = [...admissions.values()].map(row => ({
    date: row.date, source_id: row.feed_id,
    count: row.rejection_counts.filter(reason => reason.subject === "article" && reason.attribution === "feed"
      && SourceArticleRefusalReasonSchema.safeParse(reason.reason_code).success)
      .reduce((sum, reason) => sum + reason.count, 0),
  }));

  const items: CensusItem[] = [];
  let recorded = 0, warnings = 0;
  for (const date of [...days.census].reverse()) {
    if (recorded === settings.min_complete_days) break;
    const day = await readDayMetricsLedger({
      stateRoot: join(root, "state"), configRoot: input.configRoot, date, ledger: "item-health",
    });
    warnings += day.warnings.length;
    if (day.rows.length === 0) continue;
    recorded++;
    items.push(...day.rows);
  }
  return {
    feeds: config.sources.map(({ id, title }) => ({ id, title })), evidence, items, refusals,
    warnings: warnings + history.days.filter(day => !day.complete).length,
  };
}

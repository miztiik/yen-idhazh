/** Which active sources, planner history and refused addresses feed one source view? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RejectedArticleRowContract, SourcesFileSchema } from "@idhazh/common-contracts";
import { isSourceRefusal } from "../../../packages/common-contracts/src/attribute-ingest-outcomes";
import { mapPool } from "../../feed-ingest-plan/src/map-pool";
import { endpointKey, readFeedHistory } from "../../feed-ingest-plan/src/read-ledger-history/read-feed-history";
import { readPlannerDay } from "../../feed-ingest-plan/src/read-ledger-history/read-planner-history";
import { daysAscending } from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { readDayMetricsLedger } from "../../../backend/digest-publication/src/read-day-metrics-ledger";
import type { CensusItem, SourceEvidence, SourceRefusal } from "./build-source-health-view";
import { readSourceHealthSettings } from "./read-source-health-settings";

export async function readSourceHealthConfig(configRoot: string) {
  const read = async (name: string) => JSON.parse(await readFile(join(configRoot, name), "utf8")) as unknown;
  const [{ settings, planner }, sources, ledgers] = await Promise.all([
    readSourceHealthSettings(configRoot),
    read("sources.json").then(value => SourcesFileSchema.parse(value)),
    read("ledgers.json").then(parseLedgerCatalog),
  ]);
  const registration = (name: "feed-health-state" | "rejected-articles") => {
    const family = ledgers.families.find(held => held.ledgers.some(entry => entry.name === name));
    if (family === undefined) throw new Error(`The planner ledger ${name} is not registered`);
    return {
      name, family: family.name, grain: "raw-and-compact" as const,
      lifecycle_status: family.lifecycle_status, prefix: ledgers.require(name).prefix.split("/"),
    };
  };
  return {
    settings, planner,
    health: registration("feed-health-state"), refused: registration("rejected-articles"),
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

  const items: CensusItem[] = [];
  const recorded: string[] = [];
  let warnings = 0;
  for (const date of [...days.census].reverse()) {
    if (recorded.length === settings.min_complete_days) break;
    const day = await readDayMetricsLedger({
      stateRoot: join(root, "state"), configRoot: input.configRoot, date, ledger: "item-health",
    });
    warnings += day.warnings.length;
    if (day.rows.length === 0) continue;
    recorded.push(date);
    items.push(...day.rows);
  }
  const refusedDays = await mapPool(recorded, planner.harvest.concurrency,
    date => readPlannerDay(root, config.refused, { day: date }, RejectedArticleRowContract));
  const refusals: SourceRefusal[] = refusedDays.flatMap(day => day.rows.filter(isSourceRefusal)
    .map(row => ({ date: row.date, source_id: row.feed_id, url_key: row.url_key })));
  return {
    feeds: config.sources.map(({ id, title }) => ({ id, title })), evidence, items, refusals,
    warnings: warnings + history.days.filter(day => !day.complete).length + refusedDays.filter(day => !day.complete).length,
  };
}

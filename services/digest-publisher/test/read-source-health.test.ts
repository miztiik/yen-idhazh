/** Does the source view read the planner's saved history and the census from named days? */
import { afterEach, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FeedHealthStateRowContract, ItemHealthRowContract, RejectedArticleRowContract, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { endpointKey } from "../../feed-ingest-plan/src/read-ledger-history/read-feed-history";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { buildSourceHealthView } from "../src/build-source-health-view";
import { readSourceHealthConfig, readSourceHealthEvidence } from "../src/read-source-health";

const repository = join(import.meta.dir, "..", "..", "..");
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const DAY = "2026-01-03";
const FEED_URL = "https://example.test/feed.xml";
const settings = { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "snappy" as const };
const writer = (job: "plan" | "assemble") => WriterIdentitySchema.parse({
  run_id: `${DAY}-7`, attempt: 1, job, shard: 0, producer: "tests.source-health", git_sha: "a".repeat(40),
});

async function fixtureRoot() {
  const root = await mkdtemp(join(tmpdir(), "source-health-"));
  roots.push(root);
  const configRoot = join(root, "config");
  await mkdir(configRoot);
  for (const name of ["feed-ingest-plan.json", "ledgers.json"]) {
    await copyFile(join(repository, "config", name), join(configRoot, name));
  }
  const app = JSON.parse(await readFile(join(repository, "config", "idhazh.json"), "utf8"));
  app.collect.reliability_window_days = 1;
  app.collect.source_yield_min_complete_days = 1;
  await writeFile(join(configRoot, "idhazh.json"), JSON.stringify(app));
  await writeFile(join(configRoot, "sources.json"), JSON.stringify({ feeds: [{
    id: "a", title: "A", url: FEED_URL, tier: 1, weight: 1, status: "active", retired_on: null,
  }] }));
  return { root, configRoot };
}

test("planner history, source refusals and census rows reach one view", async () => {
  const { root, configRoot } = await fixtureRoot();
  const stateRoot = join(root, "state");
  const health = FeedHealthStateRowContract.schema.parse({
    date: DAY, run_id: `${DAY}-7`, attempt: 1, feed_id: "a", publisher_id: null, endpoint_key: endpointKey(FEED_URL),
    checked_at: `${DAY}T08:00:00Z`, availability: "eligible", strikes: 0, links: [], check_result: null,
    rest_until: null, first_confirmed_failure_at: null, failed_recovery_checks: 0, retired_at: null,
    retirement_reason: null, availability_updated_at: `${DAY}T08:00:00Z`, availability_complete: true,
    last_failure_code: null, status: 200, reliability: null, feed_reads: 1, productive_reads: 1, failed_reads: 0,
    article_candidates: 3, articles_selected: 1, feed_requests: 1, article_requests: 4, article_request_outcomes: null, counts_complete: true,
    items: 5, outcome: "ok", rejection_counts: [
      { reason_code: "PAYWALL_OR_BLOCKED", count: 1, subject: "article", stage: "screen-article-candidates", attribution: "feed" },
      { reason_code: "ALREADY_PUBLISHED", count: 4, subject: "article", stage: "harvest-feeds", attribution: null },
    ],
  });
  const published = ItemHealthRowContract.schema.parse({
    ...JSON.parse(await readFile(join(repository, "tests", "fixtures", "contracts", "item-health-row", "published.json"), "utf8")),
    date: DAY, run_id: `${DAY}-7`, source_id: "a", url_key: "b".repeat(64), vertical: null,
  });
  const refused = (candidate: number, reason_code: "PAYWALL_OR_BLOCKED" | "ALREADY_PUBLISHED") =>
    RejectedArticleRowContract.schema.parse({
      date: DAY, run_id: `${DAY}-7`, attempt: 1, candidate_id: `00000000-0000-4000-8000-00000000000${candidate}`,
      url_key: "c".repeat(64), feed_id: "a", stage: "screen-article-candidates", reason_code,
      freshness_cutoff_at: null, http_status: null, fetch_failure: null, error_code: null,
      pacing_time_ms: null, pacing_settings: null,
    });
  const plannerEntry = (name: "feed-health-state" | "rejected-articles") => ({
    name, family: "feed-ingest-plan", grain: "raw-and-compact" as const,
    lifecycle_status: "active" as const, prefix: ["feed-ingest-plan", name],
  });
  await persistLedger({
    ledger: "feed-health-state", outputRoot: stateRoot, rowContract: FeedHealthStateRowContract, rows: [health],
    registryEntry: plannerEntry("feed-health-state"),
    ledgerSettings: settings, period: { tier: "raw", covers: DAY }, writerContext: writer("plan"),
    updatedAt: `${DAY}T08:00:00.000Z`,
  });
  await persistLedger({
    ledger: "rejected-articles", outputRoot: stateRoot, rowContract: RejectedArticleRowContract,
    rows: [refused(1, "PAYWALL_OR_BLOCKED"), refused(2, "PAYWALL_OR_BLOCKED"), refused(3, "ALREADY_PUBLISHED")],
    registryEntry: plannerEntry("rejected-articles"),
    ledgerSettings: settings, period: { tier: "raw", covers: DAY }, writerContext: writer("plan"),
    updatedAt: `${DAY}T08:00:00.000Z`,
  });
  await persistLedger({
    ledger: "item-health", outputRoot: stateRoot, rowContract: ItemHealthRowContract, rows: [published],
    registryEntry: { name: "item-health", family: "item-health", grain: "raw-and-compact",
      lifecycle_status: "active", prefix: ["item-health"] },
    ledgerSettings: settings, period: { tier: "raw", covers: DAY }, writerContext: writer("assemble"),
  });
  const config = await readSourceHealthConfig(configRoot);
  const evidence = await readSourceHealthEvidence({ root, configRoot, config, now: "2026-01-04T06:00:00Z" });
  expect(evidence.refusals).toEqual([
    { date: DAY, source_id: "a", url_key: "c".repeat(64) }, { date: DAY, source_id: "a", url_key: "c".repeat(64) },
  ]);
  const view = buildSourceHealthView({
    ...evidence, settings: config.settings, today: "2026-01-04", run_id: "2026-01-04-8", generated_at: "2026-01-04T06:00:00Z",
  });
  expect(view.sources[0]).toMatchObject({
    availability: "answering", retired: false, opportunities: 2, publications: 1, source_failures: 1,
    reliability: 0.75, reliability_articles: 4,
  });
}, 30000);

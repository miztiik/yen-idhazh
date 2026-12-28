/** Which feed reads does a test copy of the site hold, saved the way the planner saves them? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  CompressionSchema, DateStampSchema, deriveUrlKey, FeedHealthStateRowContract, FeedHealthStateRowSchema,
} from "@idhazh/common-contracts";
import type { FeedHealthStateRow } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { persistLedger } from "@idhazh/ledger-file-writer";

const LEDGER = "feed-health-state";
const RUNS = [1, 2, 3] as const;
const AppSettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

type Answer = Pick<FeedHealthStateRow, "outcome" | "status" | "items">;
type Standing = Pick<FeedHealthStateRow, "availability" | "retired_at" | "retirement_reason">;
const NOT_ASKED: Answer = { outcome: null, status: null, items: null };
const ELIGIBLE: Standing = { availability: "eligible", retired_at: null, retirement_reason: null };

const hourOf = (run: number) => String(run * 6).padStart(2, "0");

function feedRow(day: string, run: number, feed: string, answer: Answer, standing = ELIGIBLE): FeedHealthStateRow {
  return FeedHealthStateRowSchema.parse({
    ...standing, ...answer,
    feed_id: feed, publisher_id: null, endpoint_key: deriveUrlKey(`https://${feed}.example.com/feed.xml`),
    checked_at: answer.outcome === null ? null : `${day}T${hourOf(run)}:01:00Z`,
    date: day, run_id: `${day}-${run}`, attempt: 1,
    strikes: null, links: [], check_result: null, rest_until: null, first_confirmed_failure_at: null,
    failed_recovery_checks: null, availability_updated_at: null, availability_complete: true,
    last_failure_code: null, reliability: null, feed_reads: null, productive_reads: null, failed_reads: null,
    article_candidates: null, articles_selected: null, feed_requests: null, article_requests: null, article_request_outcomes: null,
    counts_complete: false, rejection_counts: [],
  });
}

/** One feed of each kind the Voices page tells apart: answering, failing and never asked. */
function runRows(day: string, run: number, firstDay: string, lastDay: string): FeedHealthStateRow[] {
  const rows = [
    feedRow(day, run, "canary-steady", { outcome: "ok", status: 200, items: 7 }),
    feedRow(day, run, "canary-flaky", { outcome: "transient", status: 503, items: 0 }),
    feedRow(day, run, "canary-polite", NOT_ASKED),
    feedRow(day, run, "canary-quiet", NOT_ASKED, { ...ELIGIBLE, availability: "resting" }),
    feedRow(day, run, "canary-retired", NOT_ASKED, {
      availability: "retired", retired_at: `${firstDay}T00:00:00Z`, retirement_reason: "confirmed-recovery-failures",
    }),
    feedRow(day, run, "canary-unruled", NOT_ASKED, { ...ELIGIBLE, availability: "unknown" }),
  ];
  if (day !== lastDay) return rows;
  // An answer with no entries costs the digest as much as a refusal.
  rows.push(feedRow(day, run, "canary-empty", { outcome: "ok", status: 200, items: run === 1 ? 4 : 0 }));
  if (run === 1) rows.push(feedRow(day, run, "canary-gone", { outcome: "permanent", status: 404, items: 0 }));
  return rows;
}

export async function writeFixtureFeedHealth(
  input: Readonly<{ configRoot: string; stateRoot: string; date: string }>,
): Promise<number> {
  const [app, catalog] = await Promise.all([
    readFile(join(input.configRoot, "idhazh.json"), "utf8").then(text => AppSettingsSchema.parse(JSON.parse(text))),
    readFile(join(input.configRoot, "ledgers.json"), "utf8").then(text => parseLedgerCatalog(JSON.parse(text))),
  ]);
  const entry = catalog.require(LEDGER);
  const family = catalog.families.find(held => held.ledgers.includes(entry))!;
  const dayBefore = new Date(Date.parse(`${input.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let records = 0;
  for (const day of [dayBefore, input.date]) {
    for (const run of RUNS) {
      const written = await persistLedger({
        ledger: LEDGER, rowContract: FeedHealthStateRowContract, ledgerSettings: app.ledger,
        registryEntry: {
          name: LEDGER, family: family.name, grain: "raw-and-compact",
          lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
        },
        outputRoot: input.stateRoot, period: { tier: "raw", covers: day },
        rows: runRows(day, run, dayBefore, input.date),
      });
      records += written.files.reduce((sum, file) => sum + file.row_count, 0);
    }
  }
  return records;
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: { "state-root": { type: "string" }, date: { type: "string" } } });
  const given = z.strictObject({ "state-root": z.string().min(1), date: DateStampSchema }).parse(values);
  const records = await writeFixtureFeedHealth({
    configRoot: resolve("config"), stateRoot: resolve(given["state-root"]), date: given.date,
  });
  process.stdout.write(`${JSON.stringify({ records })}\n`);
}

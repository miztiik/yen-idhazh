/** Which chosen articles does a test copy of the site hold, saved the way the planner saves them? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  CompressionSchema, DateStampSchema, deriveUrlKey, SelectedArticleRowContract, SelectedArticleRowSchema,
} from "@idhazh/common-contracts";
import type { SelectedArticleRow } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { persistLedger } from "@idhazh/ledger-file-writer";

const LEDGER = "selected-articles";
// More than the Voices panel draws, so its comparison with authority alone has a full set.
const ARTICLES = 24;
const AppSettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

/** Score parts in eighths, so the sums the row contract checks are exact. */
function ratings(index: number): SelectedArticleRow["ratings"] {
  const authority = (8 - (index % 6)) / 8;
  const recency = (index % 4) / 8;
  const passRate = index % 5 === 0 ? -0.125 : 0;
  const substance = ((index % 3) - 1) / 8;
  const base = ((authority + recency) + passRate) + substance;
  const domain = index % 7 === 3 ? -0.25 : 0;
  const feed = index % 8 === 6 ? -0.125 : 0;
  const novelty = index % 9 === 0 ? 0.25 : 0;
  return {
    base_article_score: base, marginal_score: ((base + domain) + feed) + novelty,
    recency_score: recency, feed_authority_score: authority,
    adjustments: [
      { term: "article_pass_rate", value: passRate },
      { term: "substance_quality_score", value: substance },
      { term: "domain_diversity_penalty", value: domain },
      { term: "feed_diversity_penalty", value: feed },
      { term: "novelty_bonus", value: novelty },
    ],
  };
}

function articleRow(day: string, index: number): SelectedArticleRow {
  const address = `https://canary-wire.example.com/chosen-${index}`;
  return SelectedArticleRowSchema.parse({
    date: day, run_id: `${day}-1`, attempt: 1, url_key: deriveUrlKey(address), canonical_url: address,
    feed_id: index % 2 === 0 ? "canary-steady" : "canary-flaky", publisher_id: null,
    title: `Chosen article ${index}`, categories: [], author: null,
    published_at: `${day}T04:00:00Z`, published_at_source: "source", weight: 1, word_count: 500,
    substance_word_count: 450, editorial_rank: index + 1, estimated_work: 500, worker_assignment: 0,
    ratings: ratings(index), timing_at: `${day}T04:00:00Z`, timing_basis: "published_at", age_hours: 2,
    freshness_cutoff_at: `${day}T00:00:00Z`,
  });
}

export async function writeFixtureSelectedArticles(
  input: Readonly<{ configRoot: string; stateRoot: string; date: string }>,
): Promise<number> {
  const [app, catalog] = await Promise.all([
    readFile(join(input.configRoot, "idhazh.json"), "utf8").then(text => AppSettingsSchema.parse(JSON.parse(text))),
    readFile(join(input.configRoot, "ledgers.json"), "utf8").then(text => parseLedgerCatalog(JSON.parse(text))),
  ]);
  const entry = catalog.require(LEDGER);
  const family = catalog.families.find(held => held.ledgers.includes(entry))!;
  const written = await persistLedger({
    ledger: LEDGER, rowContract: SelectedArticleRowContract, ledgerSettings: app.ledger,
    registryEntry: {
      name: LEDGER, family: family.name, grain: "raw-and-compact",
      lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    },
    outputRoot: input.stateRoot, period: { tier: "raw", covers: input.date },
    rows: Array.from({ length: ARTICLES }, (_unused, index) => articleRow(input.date, index)),
  });
  return written.files.reduce((sum, file) => sum + file.row_count, 0);
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: { "state-root": { type: "string" }, date: { type: "string" } } });
  const given = z.strictObject({ "state-root": z.string().min(1), date: DateStampSchema }).parse(values);
  const records = await writeFixtureSelectedArticles({
    configRoot: resolve("config"), stateRoot: resolve(given["state-root"]), date: given.date,
  });
  process.stdout.write(`${JSON.stringify({ records })}\n`);
}

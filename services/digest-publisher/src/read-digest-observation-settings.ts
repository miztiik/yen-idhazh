/** Which execution-revision registrations and settings write digest observations? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import type { LedgerRegistration } from "../../../packages/ledger-file-writer/src/ledger-types";
import { readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

const App = z.object({
  ledger: z.object({
    format: z.literal("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]),
    compression_compact: z.enum(["snappy", "zstd", "none"]),
  }),
  elements: z.object({ max_per_article: z.int().positive().default(256) }),
  visuals: z.object({ min_chart_points: z.int().min(2).default(3) }),
});

export async function readDigestObservationSettings(input: {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
}) {
  const { configRoot } = readPublisherExecutionConfig(input);
  const [app, registry] = await Promise.all([
    readFile(join(configRoot, "idhazh.json"), "utf8").then(text => App.parse(JSON.parse(text))),
    readFile(join(configRoot, "ledgers.json"), "utf8").then(text => parseLedgerCatalog(JSON.parse(text))),
  ]);
  function registration(name: string): LedgerRegistration {
    const entry = registry.require(name);
    const family = registry.families.find(candidate => candidate.ledgers.includes(entry));
    if (!family || entry.grain !== "raw-and-compact") {
      throw new Error(`Digest observation registration is invalid: ${name}`);
    }
    return {
      name, family: family.name, grain: entry.grain,
      lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    };
  }
  return {
    settings: app.ledger,
    extraction: {
      max_per_article: app.elements.max_per_article,
      min_chart_points: app.visuals.min_chart_points,
    },
    healthRegistration: registration("item-health"),
    evaluationRegistration: registration("summary-quality-evals"),
    publishedRegistration: registration("published"),
    runShardsRegistration: registration("run-shards"),
    selectedRegistration: registration("selected-top-stories"),
    runRegistration: registration("selection-runs"),
  };
}

/** Persist and verify each visual decision before later item work can be interrupted. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import { measureDigestVisualExtractionHealth } from "@idhazh/visuals";
import { z } from "zod";
import { buildDigestItemHealthRow } from "./build-digest-item-health-row";
import type { DigestModelExchange } from "./digest-model-exchange";
import { verifyDigestRecordFiles } from "./prepare-digest-record-delivery";
import type { DigestRecordCompletedFile } from "./prepare-digest-record-delivery";
import { recordDigestVisualAttempt } from "./record-digest-visual-attempt";

const LedgerSettingsSchema = z.object({
  ledger: z.object({
    format: z.literal("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]),
    compression_compact: z.enum(["snappy", "zstd", "none"]),
  }),
});

export async function prepareDigestVisualAttemptRecorder(input: {
  configDirectory: string;
  registryPath?: string;
  stateRoot: string;
  selection: ReturnType<typeof readDigestSelection>;
  writer: WriterIdentity;
  plan?: DigestSelectionEvidence;
  exchange: DigestModelExchange;
  onCompleted: (file: DigestRecordCompletedFile) => void | Promise<void>;
}): Promise<(item: { article: Article; summary: Summary; visual: VisualDecision }) => Promise<void>> {
  const [rawCatalog, rawSettings] = await Promise.all([
    readFile(input.registryPath ?? join(input.configDirectory, "ledgers.json"), "utf8"),
    readFile(join(input.configDirectory, "idhazh.json"), "utf8"),
  ]);
  const catalog = parseLedgerCatalog(JSON.parse(rawCatalog) as unknown);
  const ledgerSettings = LedgerSettingsSchema.parse(JSON.parse(rawSettings) as unknown).ledger;
  const families = catalog.families.filter(family =>
    family.ledgers.some(ledger => ledger.name === "visual-design-attempts"),
  );
  const family = families[0];
  const entry = family?.ledgers.find(ledger => ledger.name === "visual-design-attempts");
  if (families.length !== 1 || family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error("Digest visual attempts require one registered raw-and-compact ledger");
  }
  const registration = {
    name: entry.name, family: family.name, grain: "raw-and-compact" as const,
    lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
  };
  return async item => {
    const health = buildDigestItemHealthRow({
      selection: input.selection, writer: input.writer, ...item,
      ...(input.plan === undefined ? {} : { plan: input.plan }),
    });
    const extraction = item.article.text === null ? null : measureDigestVisualExtractionHealth({
      item_id: item.article.item_id, canonical_url: item.article.canonical_url, text: item.article.text,
      max_per_article: input.exchange.elements.max_per_article,
      min_chart_points: input.exchange.visuals.min_chart_points,
    });
    const result = await recordDigestVisualAttempt({
      date: input.selection.date, writer: input.writer, visual: item.visual, health, extraction,
      stateRoot: input.stateRoot, registration, ledgerSettings,
    });
    if (result.status !== "written") return;
    const verified = await verifyDigestRecordFiles({
      stateRoot: input.stateRoot, catalog, writer: input.writer,
      date: input.selection.date, shard: input.writer.shard, receipts: result.files,
    });
    for (const file of verified.completedFiles) await input.onCompleted(file);
  };
}

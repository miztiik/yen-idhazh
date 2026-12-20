/** How is a selected run's complete item-health census filed? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import {
  persistLedger, type LedgerRegistration, type LedgerSettings, type PersistLedgerResult,
} from "@idhazh/ledger-file-writer";
import { measureDigestVisualExtractionHealth, type DigestVisualExtractionSettings } from "@idhazh/visuals";
import { buildCensusRow } from "./build-census-row";
import type { ReadDigestWorkerItemsResult } from "./read-digest-worker-items";

export async function writeDigestCensus(input: {
  admission: ReadDigestWorkerItemsResult;
  writer: WriterIdentity;
  outputRoot: string;
  registration: LedgerRegistration;
  settings: LedgerSettings;
  extraction: DigestVisualExtractionSettings;
}): Promise<PersistLedgerResult> {
  const { admission } = input;
  const rows = admission.items.map(item => {
    const article = item.article;
    const extraction = article?.text ? measureDigestVisualExtractionHealth({
      item_id: article.item_id, canonical_url: article.canonical_url,
      text: article.text, ...input.extraction,
    }) : null;
    return buildCensusRow({
      item, date: admission.selection.date, runId: admission.selection.run_id, extraction,
    });
  });
  return persistLedger({
    ledger: "item-health", rowContract: { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
    outputRoot: input.outputRoot, writerContext: input.writer, registryEntry: input.registration,
    ledgerSettings: input.settings, period: { tier: "raw", covers: admission.selection.date }, rows,
  });
}

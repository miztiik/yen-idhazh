/** Which newly admitted digest items become published-ledger evidence? */
import {
  deriveUrlKey, PUBLISHED_ROW_SCHEMA_VERSION, PublishedRowSchema,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";
import type { AssembleDigestDayResult } from "./digest-day-assembly.types";
import type { ReadDigestWorkerItemsResult } from "./read-digest-worker-items";

export async function recordPublishedRows(input: {
  assembly: AssembleDigestDayResult;
  workers: ReadDigestWorkerItemsResult;
  stateRoot: string;
  registration: LedgerRegistration;
  settings: LedgerSettings;
  writer: WriterIdentity;
}) {
  const { assembly, workers } = input;
  if (assembly.date !== workers.selection.date || assembly.runId !== workers.selection.run_id) {
    throw new Error("Published-ledger input does not match the admitted selection");
  }
  const fragment = assembly.fragment;
  if (fragment !== null && (fragment.date !== assembly.date || fragment.run_id !== assembly.runId)) {
    throw new Error("Published-ledger fragment does not match the admitted run");
  }
  const fresh = new Set((fragment?.items ?? []).map(item => item.item_id));
  const selected = new Map(workers.selection.articles.map(item => [item.item_id, item]));
  const rows = (assembly.day?.items ?? []).filter(item => fresh.has(item.item_id)).map(item => {
    const source = selected.get(item.item_id);
    if (source === undefined || source.url_key !== deriveUrlKey(item.source_url)) {
      throw new Error("Published item does not match the admitted URL");
    }
    return PublishedRowSchema.parse({
      version: PUBLISHED_ROW_SCHEMA_VERSION,
      url_key: source.url_key,
      published_on: assembly.date,
      item_id: item.item_id,
    });
  });
  return persistLedger({
    ledger: "published",
    rowContract: { schema: PublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION },
    outputRoot: input.stateRoot,
    writerContext: input.writer,
    registryEntry: input.registration,
    ledgerSettings: input.settings,
    period: { tier: "raw", covers: assembly.date },
    rows,
  });
}

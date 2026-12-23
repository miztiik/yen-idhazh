/** Which registry entry, writer settings and delivery authority file a run record? */
import { join } from "node:path";
import { z } from "zod";
import { CompressionSchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";

export const PAGES_LEDGER = "pages-publications";

const WriterSettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

const readConfig = (root: string, name: string): Promise<unknown> => Bun.file(join(root, "config", name)).json();

export async function readPublicationLedger(root: string): Promise<Readonly<{
  registryEntry: LedgerRegistration; ledgerSettings: LedgerSettings;
}>> {
  const catalog = parseLedgerCatalog(await readConfig(root, "ledgers.json"));
  const family = catalog.families.find(candidate => candidate.ledgers.some(entry => entry.name === PAGES_LEDGER));
  const entry = family?.ledgers.find(candidate => candidate.name === PAGES_LEDGER);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error("pages-publications is not a registered raw-and-compact ledger");
  }
  return {
    registryEntry: {
      name: entry.name, family: family.name, grain: "raw-and-compact",
      lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    },
    ledgerSettings: WriterSettingsSchema.parse(await readConfig(root, "idhazh.json")).ledger,
  };
}

export async function readDeliveryAuthority(root: string) {
  return {
    committer: SafePersistDataCommitterSchema.parse(await readConfig(root, "data-delivery.json")),
    retry: PushRetrySchema.parse(await readConfig(root, "push-retry.json")),
  };
}

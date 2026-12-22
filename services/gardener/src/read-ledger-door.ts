/** Which registry entry and which writer settings does a task file a raw report into a ledger with? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CompressionSchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { LedgerName } from "./declare-task-function";
import { nameContractRule } from "./name-contract-rule";
import { nameReadFailure } from "./name-read-failure";

// The ledger door is the one writer of a ledger's raw files. It is told which registry entry a ledger has and how
// the ledger is written, and both are committed config under the checkout the task works in: the ledger registry,
// and the `ledger` settings of the app config. The app config is read for those settings alone, by name, and the
// rest of it is not this reader's to describe.
const LEDGER_REGISTRY_FILE = "ledgers.json";
const APP_CONFIG_FILE = "idhazh.json";

// A byte-order mark stays in the text, so the JSON parser refuses it, as the declaration reader does.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Only Parquet is written: the typed writer refuses any other container, and a refusal here names the setting.
const WriterSettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

/** What the ledger door needs to file a raw report into one ledger. */
export type LedgerDoor = Readonly<{ registryEntry: LedgerRegistration; ledgerSettings: LedgerSettings }>;

async function readConfigJson(configRoot: string, name: string): Promise<unknown> {
  const file = `config/${name}`;
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(configRoot, name));
  } catch (error) {
    throw new GardenerDeclarationRefusal(file, nameReadFailure(error));
  }
  try {
    return JSON.parse(STRICT_UTF8.decode(bytes));
  } catch {
    // The parser's own message can quote the text it stopped at, so it is dropped and not kept as a cause.
    throw new GardenerDeclarationRefusal(file, "not-json");
  }
}

/**
 * The registry entry and writer settings for `ledger`, read from the `config` folder `configRoot` names. The entry
 * carries its family's lifecycle status, which says whether the ledger takes new rows. Refused with the committed
 * file and one closed rule, and never a word of the file, when a file is missing, unreadable or not JSON, the
 * registry breaks its contract, does not register the ledger as one of the two-tier ledgers the door writes, or the
 * app config breaks the contract of the ledger's Parquet writer settings.
 */
export async function readLedgerDoor(configRoot: string, ledger: LedgerName): Promise<LedgerDoor> {
  const registry = await readConfigJson(configRoot, LEDGER_REGISTRY_FILE);
  let catalog: ReturnType<typeof parseLedgerCatalog>;
  try {
    catalog = parseLedgerCatalog(registry);
  } catch {
    // The registry's parser names its fault in a sentence that can quote the registry, so the sentence is dropped.
    throw new GardenerDeclarationRefusal(`config/${LEDGER_REGISTRY_FILE}`, "ledger-registry-breaks-contract");
  }
  const family = catalog.families.find(candidate => candidate.ledgers.some(entry => entry.name === ledger));
  const entry = family?.ledgers.find(candidate => candidate.name === ledger);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new GardenerDeclarationRefusal(`config/${LEDGER_REGISTRY_FILE}`, "ledger-not-raw-and-compact");
  }
  const settings = WriterSettingsSchema.safeParse(await readConfigJson(configRoot, APP_CONFIG_FILE));
  if (!settings.success) {
    throw new GardenerDeclarationRefusal(`config/${APP_CONFIG_FILE}`, nameContractRule(WriterSettingsSchema, settings.error));
  }
  return {
    registryEntry: {
      name: entry.name, family: family.name, grain: "raw-and-compact", lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    },
    ledgerSettings: settings.data.ledger,
  };
}

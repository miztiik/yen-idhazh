/** Which ledgers does the committed registry register, and where does each file its folders? */
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerCatalog, LedgerCatalogEntry } from "@idhazh/common-contracts/ledger-catalog";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { readConfigJson } from "./read-committed-json";

// The registry's file under the config folder: the repository's layout, which the config cannot name itself.
export const LEDGER_REGISTRY_FILE = "ledgers.json";

/**
 * The ledger registry of the `config` folder `configRoot` names. Refused with the committed file and one closed
 * word when the file is missing, unreadable or not JSON, or when it breaks the registry's contract. The registry's
 * parser is hand-written and names its fault in a sentence that can quote the registry, so the sentence is dropped
 * and every fault of it is the one word `ledger-registry-breaks-contract`.
 */
export async function readLedgerCatalog(configRoot: string): Promise<LedgerCatalog> {
  const registry = await readConfigJson(configRoot, LEDGER_REGISTRY_FILE);
  try {
    return parseLedgerCatalog(registry);
  } catch {
    throw new GardenerDeclarationRefusal(`config/${LEDGER_REGISTRY_FILE}`, "ledger-registry-breaks-contract");
  }
}

/** The registry entry of `ledger`; a registry that names no such ledger is refused. */
export function registeredEntry(catalog: LedgerCatalog, ledger: string): LedgerCatalogEntry {
  const entry = catalog.get(ledger);
  if (entry === undefined) throw new GardenerDeclarationRefusal(`config/${LEDGER_REGISTRY_FILE}`, "ledger-not-registered");
  return entry;
}

/** Which registry entry, writer settings and folders does a door ledger have in the checkout a task works in? */
import { join } from "node:path";
import type { LedgerName } from "./declare-task-function";
import { foldersOf, type LedgerFolders } from "./name-ledger-folders";
import { readLedgerDoor } from "./read-ledger-door";
import type { LedgerDoor } from "./read-ledger-door";

// The committed config folder, which names itself nowhere: the repository's layout, not a knob.
const CONFIG_FOLDER = "config";

/** A door ledger as the checkout's own registry names it: how it is registered and written, and where its files sit below `state/`. */
export type DoorLedger = Readonly<{ door: LedgerDoor; folders: LedgerFolders }>;

/**
 * The ledger as `config/ledgers.json` of the checkout at `repoRoot` registers it, with the writer settings of
 * `config/idhazh.json`, filed under the trial root `trialSegments` names, as `foldersOf` moves it. Refused, with the
 * committed file and one closed rule, as `readLedgerDoor` refuses.
 */
export async function readDoorLedger(repoRoot: string, ledger: LedgerName, trialSegments: readonly string[] = []): Promise<DoorLedger> {
  const registered = await readLedgerDoor(join(repoRoot, CONFIG_FOLDER), ledger);
  const { name, grain, prefix } = registered.registryEntry;
  const folders = foldersOf({ name, grain, prefix: prefix.join("/") }, trialSegments);
  return { door: { ...registered, registryEntry: { ...registered.registryEntry, prefix: [...folders.prefix] } }, folders };
}

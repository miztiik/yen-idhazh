/** Which stories did each live story cluster hold at the window's newest story-clusters observation? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StoryClustersRowReadContracts, type ActiveCluster, type StoryClustersRow } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS, readLedgerDay } from "@idhazh/ledger-file-writer";

const LEDGER = "story-clusters";
const DAY_MS = 86_400_000;

/** Read day by day from the window's last day back to its first, stopping at the first day holding one; else null. */
export async function readLiveStoryClusters(
  root: string, window: { from: string; to: string },
): Promise<readonly ActiveCluster[] | null> {
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(join(root, "config", "ledgers.json"), "utf8")));
  const folder = catalog.require(LEDGER).prefix;
  const index = (period: "daily" | "monthly" | "yearly") => resolve(root, `state/compact/${folder}/index/${period}.json`);
  const indexes = { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") };
  const indexCache = new Map<string, Promise<unknown | undefined>>();
  const first = Date.parse(`${window.from}T00:00:00Z`);
  for (let time = Date.parse(`${window.to}T00:00:00Z`); time >= first; time -= DAY_MS) {
    const day = new Date(time).toISOString().slice(0, 10);
    const held = await readLedgerDay<StoryClustersRow>({
      ledger: LEDGER, day, contract: [...StoryClustersRowReadContracts], indexes, indexCache,
      rawDirectory: { root, path: `state/raw/${folder}/${day.replaceAll("-", "/")}` },
    });
    const rows = held.tier === "raw"
      ? LEDGER_DECLARATIONS[LEDGER].settle(held.files.map(file => file.rows)).rows
      : held.rows;
    const latest = rows.map(each => each.row)
      .reduce<StoryClustersRow | null>((best, row) =>
        best === null || row.observation_revision > best.observation_revision ? row : best, null);
    if (latest !== null) return latest.active.clusters;
  }
  return null;
}

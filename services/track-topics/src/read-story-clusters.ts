/** What did the story-clusters ledger observe last on each day of a window? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StoryClustersRowReadContracts, type ActiveCluster, type StoryClustersRow } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS, readLedgerDay } from "@idhazh/ledger-file-writer";
import type { ClusterObservation } from "./resolve-cluster-membership";

const LEDGER = "story-clusters";
const DAY_MS = 86_400_000;

/** A reader of one day's latest observation, opening the catalog and indexes once. */
async function openStoryClusterDays(root: string) {
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(join(root, "config", "ledgers.json"), "utf8")));
  const folder = catalog.require(LEDGER).prefix;
  const index = (period: "daily" | "monthly" | "yearly") => resolve(root, `state/compact/${folder}/index/${period}.json`);
  const indexes = { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") };
  const indexCache = new Map<string, Promise<unknown | undefined>>();
  return async (day: string): Promise<ClusterObservation | null> => {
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
    return latest === null ? null : { day, clusters: latest.active.clusters, lifecycle: latest.lifecycle };
  };
}

/** The window's days, newest first, read by name. */
function windowDays(window: { from: string; to: string }): string[] {
  const first = Date.parse(`${window.from}T00:00:00Z`);
  const days: string[] = [];
  for (let time = Date.parse(`${window.to}T00:00:00Z`); time >= first; time -= DAY_MS) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

/** Every day of the window that holds one, newest first. */
export async function readClusterObservations(
  root: string, window: { from: string; to: string },
): Promise<ClusterObservation[]> {
  const read = await openStoryClusterDays(root);
  const observations: ClusterObservation[] = [];
  for (const day of windowDays(window)) {
    const observation = await read(day);
    if (observation !== null) observations.push(observation);
  }
  return observations;
}

/** Read day by day from the window's last day back to its first, stopping at the first day holding one; else null. */
export async function readLiveStoryClusters(
  root: string, window: { from: string; to: string },
): Promise<readonly ActiveCluster[] | null> {
  const read = await openStoryClusterDays(root);
  for (const day of windowDays(window)) {
    const observation = await read(day);
    if (observation !== null) return observation.clusters;
  }
  return null;
}

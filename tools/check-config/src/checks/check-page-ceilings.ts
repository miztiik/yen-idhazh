/** Do config/idhazh.json's page weight ceilings bound everything a reader fetches, at twice its longest? */
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { COMPACT_INDEX_VERSION } from "@idhazh/common-contracts";
import type { CompactionPolicy, CompactIndex, LedgerNameSchema } from "@idhazh/common-contracts";
import { AppConfigSchema } from "@idhazh/common-contracts/config-files/app-config";
import type { z } from "zod";
import { serializeCompactIndex } from "../../../../packages/ledger-file-writer/src/serialize-compact-index";
import { readGardenerDeclarations } from "../../../../services/gardener/src/read-gardener-declarations";
import { type ConfigCheck, hold, refuse, requireThat } from "../declare-config-check";
import type { ConfigTree } from "../read-config-tree";
import { readLedgerCatalog } from "./check-ledger-registry";

const APP = "idhazh.json";
const REGISTRY_KEY = "config/ledgers.json";
/** A month is absorbed whole, so a day index holds up to this many entries past `daily_keep_days`. */
const LONGEST_MONTH_DAYS = 31;
const DAY_MS = 86_400_000;

/** The most month files one read of `withinDays` + 1 days can open: the calendar repeats every 400 years. */
export function monthsAWindowCanTouch(withinDays: number): number {
  let most = 0;
  for (let month = 0; month < 400 * 12; month++) {
    const end = new Date(Date.UTC(2000, month, 1));
    const start = new Date(end.getTime() - withinDays * DAY_MS);
    const touched = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1;
    most = Math.max(most, touched);
  }
  return most;
}

/** An index as long as config lets it grow. Sizes differ entry to entry, or they would gzip to almost nothing. */
export function longestIndex(
  ledger: z.infer<typeof LedgerNameSchema>, period: "daily" | "monthly", size: number, mixed: boolean, planner: boolean,
): Uint8Array {
  const covers = (step: number) => period === "daily"
    ? new Date(Date.UTC(2026, 0, 1) + step * DAY_MS).toISOString().slice(0, 10)
    : `${2026 + Math.floor(step / 12)}-${String(step % 12 + 1).padStart(2, "0")}`;
  const steps = [...Array(size).keys()];
  const empty = (step: number) => mixed && step % 2 === 1;
  const entries: CompactIndex["entries"] = steps.filter((step) => !empty(step)).map((step) => ({
    covers: covers(step), rows: 1_000 + (step * 7_919) % 9_000, bytes: 100_000 + (step * 104_729) % 900_000,
    state: "packed", lost_days: [], set_aside: 0,
    ...(planner ? { file_sha256: createHash("sha256").update(covers(step)).digest("hex") } : {}),
  }));
  const coverage: CompactIndex["coverage"] = steps.filter(empty)
    .map((step) => ({ covers: covers(step), state: "empty", lost_days: [], set_aside: 0 }));
  return serializeCompactIndex({ version: COMPACT_INDEX_VERSION, ledger, period, entries, coverage });
}

function monthsKept(task: string, policy: CompactionPolicy): number {
  const window = policy.monthly_window;
  if (window.unit === "months") return window.value;
  if (window.unit === "days") return monthsAWindowCanTouch(window.value);
  if (policy.monthly_keep_days !== null) return 12 + monthsAWindowCanTouch(policy.monthly_keep_days);
  return refuse(`gardener/${task}.json`, "a published ledger needs a finite month window or yearly packing");
}

const gzipped = (bytes: Uint8Array) => gzipSync(bytes, { level: 5 }).length;

export const pageCeilingCheck: ConfigCheck = {
  name: "page ceilings",
  files: () => [],
  async run(tree) {
    const app = await hold(tree, APP, AppConfigSchema);
    const { ceilings_bytes: routes, payload_ceilings_bytes: payloads, cold_console_load_bytes: cold } = app.page_weight;
    requireThat((routes["/404"] ?? 0) > 0, APP, "page_weight.ceilings_bytes must bound /404");
    // These routes grow when a run publishes, so a number for them only ever gets raised.
    for (const route of ["/archive/", "/console/", "/console/model/", "/console/machine/"]) {
      requireThat(!Object.hasOwn(routes, route), APP, `page_weight.ceilings_bytes may not name ${route}`);
    }
    requireThat(!Object.hasOwn(payloads, "telemetry/"), APP, "telemetry/ is retired and keeps no ceiling");
    requireThat((payloads[REGISTRY_KEY] ?? 0) >= 2 * gzipped(await tree.bytes("ledgers.json")), APP,
      `page_weight.payload_ceilings_bytes[${REGISTRY_KEY}] must be twice the registry at gzip -5`);
    const coldKeys = Object.keys(payloads).filter((path) => !path.startsWith("state/") && path !== REGISTRY_KEY);
    requireThat(coldKeys.length === 1 && coldKeys[0] === "console/band.json", APP,
      "the one cold console payload with a ceiling is console/band.json");
    const months = 1 + Math.ceil(((app.console.default_window_days ?? 14) - 1) / 28);
    const worst = coldKeys.reduce((sum, path) => sum + payloads[path]! * (path.endsWith("/") ? months : 1), 0);
    requireThat(cold >= worst, APP, `page_weight.cold_console_load_bytes ${cold} is below its payloads' ${worst}`);
    await checkIndexCeilings(tree, payloads);
  },
};

async function checkIndexCeilings(tree: ConfigTree, payloads: Readonly<Record<string, number>>): Promise<void> {
  const catalog = await readLedgerCatalog(tree);
  const published = catalog.families.flatMap((family) => family.ledgers
    .filter((entry) => entry.publish_to_data_explorer)
    .map((entry) => ({ family: family.name, ...entry, key: `state/compact/${entry.prefix}/index/` })));
  const bounded = Object.keys(payloads).filter((path) => path.startsWith("state/")).sort();
  requireThat(JSON.stringify(bounded) === JSON.stringify(published.map((entry) => entry.key).sort()), APP,
    "page_weight.payload_ceilings_bytes bounds exactly the index folder of every explorer ledger");
  const { tasks } = await readGardenerDeclarations(tree.configRoot);
  for (const ledger of published) {
    const task = `compact-${ledger.prefix.replaceAll("/", "-")}`;
    const policy = tasks.get(task);
    if (policy?.kind !== "compaction") refuse(APP, `${ledger.name} has no compaction task ${task} to write its indexes`);
    const sizes = [["daily", policy.daily_keep_days + LONGEST_MONTH_DAYS], ["monthly", monthsKept(task, policy)]] as const;
    const heaviest = Math.max(...sizes.flatMap(([period, size]) => [false, true].map((mixed) => gzipped(
      longestIndex(ledger.name as z.infer<typeof LedgerNameSchema>, period, size, mixed,
        ledger.family === "feed-ingest-plan")))));
    requireThat(payloads[ledger.key]! >= 2 * heaviest, APP,
      `${ledger.key} is capped at ${payloads[ledger.key]} bytes, under twice its longest index's ${heaviest}`);
  }
}

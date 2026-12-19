/** Which bounded manifest and day-metrics records support the console band? */
import { readFile } from "node:fs/promises";
import { DateStampSchema } from "@idhazh/common-contracts";
import { readHistoricalRunManifest } from "@idhazh/common-contracts/read-run-manifest";
import { daysAscending, regularLedgerPath } from "@idhazh/ledger-file-writer";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { DayMetricsSchema } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";

function windowMonths(days: number): number {
  let widest = 1;
  for (let year = 2000; year < 2400; year++) {
    for (let month = 0; month < 12; month++) {
      const end = new Date(Date.UTC(year, month, 1));
      const start = new Date(end);
      start.setUTCDate(start.getUTCDate() - days);
      const count = (end.getUTCFullYear() - start.getUTCFullYear()) * 12
        + end.getUTCMonth() - start.getUTCMonth() + 1;
      widest = Math.max(widest, count);
    }
  }
  return widest;
}

async function optional(root: string, name: string): Promise<string | null> {
  try {
    return await readFile(await regularLedgerPath(
      root, name, "file", () => new Error("Console evidence is not a regular file"),
    ), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function readConsoleManifestHistory(input: {
  digestRoot: string;
  stateRoot: string;
  configRoot: string;
  today: string;
  windowDays: number;
}) {
  const today = DateStampSchema.parse(input.today);
  const clock = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(clock.valueOf()) || clock.toISOString().slice(0, 10) !== today
    || !Number.isSafeInteger(input.windowDays) || input.windowDays < 1) {
    throw new Error("Invalid console manifest window");
  }
  const registry = await regularLedgerPath(input.configRoot, "ledgers.json", "file",
    () => new Error("Ledger registry is not a regular file"));
  const metricsLedger = parseLedgerCatalog(JSON.parse(await readFile(registry, "utf8"))).require("day-metrics");
  if (metricsLedger.grain !== "day") throw new Error("day-metrics ledger registration is invalid");
  const monthEnd = new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth() + 1, 0));
  const oldest = new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth() - windowMonths(input.windowDays) + 1, 1));
  const discovery = daysAscending(oldest.toISOString().slice(0, 10), monthEnd.toISOString().slice(0, 10)).reverse();
  const cache = new Map<string, ReturnType<typeof RunManifestSchema.parse> | null>();
  const manifest = async (date: string) => {
    if (cache.has(date)) return cache.get(date)!;
    const partition = date.replaceAll("-", "/");
    const raw = await optional(input.digestRoot, `${partition}/run.json`);
    const parsed = raw === null ? null : await readHistoricalRunManifest(JSON.parse(raw), async () => {
      const day = await optional(input.digestRoot, `${partition}/digest.json`);
      return day === null ? null : JSON.parse(day);
    });
    if (parsed !== null && parsed.date !== date) throw new Error("Console manifest belongs to another day");
    cache.set(date, parsed);
    return parsed;
  };
  let anchor = today;
  for (const date of discovery) {
    if (await manifest(date)) {
      anchor = date;
      break;
    }
  }
  const firstDate = new Date(`${anchor}T00:00:00Z`);
  firstDate.setUTCDate(firstDate.getUTCDate() - input.windowDays + 1);
  const first = firstDate.toISOString().slice(0, 10);
  const manifests: ReturnType<typeof RunManifestSchema.parse>[] = [];
  const metrics: ReturnType<typeof DayMetricsSchema.parse>[] = [];
  for (const date of daysAscending(first, anchor)) {
    const held = await manifest(date);
    if (!held) continue;
    manifests.push(held);
    const raw = await optional(input.stateRoot, `${metricsLedger.prefix}/${date.replaceAll("-", "/")}.json`);
    if (raw !== null) {
      const record = DayMetricsSchema.parse(JSON.parse(raw));
      if (record.date !== date) throw new Error("Console day metrics belong to another day");
      metrics.push(record);
    }
  }
  const oldestPrior = new Date(firstDate);
  oldestPrior.setUTCDate(oldestPrior.getUTCDate() - input.windowDays);
  const priorEnd = new Date(firstDate);
  priorEnd.setUTCDate(priorEnd.getUTCDate() - 1);
  const predecessorInputs: Record<string, NonNullable<ReturnType<typeof RunManifestSchema.parse>["runs"][number]["inputs"]>[]> = {};
  for (const date of daysAscending(oldestPrior.toISOString().slice(0, 10), priorEnd.toISOString().slice(0, 10)).reverse()) {
    const inputs = (await manifest(date))?.runs.flatMap(run => run.inputs === null ? [] : [run.inputs]) ?? [];
    if (inputs.length) {
      predecessorInputs[date] = inputs;
      break;
    }
  }
  return { anchor, first, manifests, metrics, predecessorInputs };
}

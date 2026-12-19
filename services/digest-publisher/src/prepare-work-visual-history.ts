/** Which verified prior-day health rows form one shard's frozen visual history? */
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { CompactIndexSchema, compactPeriods, DateStampSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { DeliveryPathSchema } from "@idhazh/data-delivery";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { readDayMetricsLedger } from "../../../backend/digest-publication/src/read-day-metrics-ledger";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

type Period = CompactIndex["period"];
const periods: readonly Period[] = ["yearly", "monthly", "daily"];

function priorDays(date: string, count: number): string[] {
  const parsed = DateStampSchema.parse(date);
  const at = new Date(`${parsed}T00:00:00Z`);
  if (!Number.isFinite(at.valueOf()) || at.toISOString().slice(0, 10) !== parsed
    || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("Visual history requires a real UTC day and a valid lookback");
  }
  const days: string[] = [];
  for (let offset = 1; offset <= count; offset++) {
    const previous = new Date(at);
    previous.setUTCDate(previous.getUTCDate() - offset);
    const day = previous.toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Visual history falls outside the supported UTC calendar");
    days.push(day);
  }
  return days;
}

/**
 * The snapshot owns both the checked-out revision and this private file. The
 * caller keeps it alive until the Work process has consumed the file.
 */
export async function prepareWorkVisualHistory(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
  lookbackDays: number;
}) {
  const days = priorDays(input.date, input.lookbackDays);
  const registryPath = "config/ledgers.json";
  const indexPaths = periods.map(period => `state/compact/item-health/index/${period}.json`);
  const initial = await input.snapshot.readNamed([registryPath, ...indexPaths]);
  const registry = initial.get(registryPath);
  if (!registry) throw new Error("Checked-out revision has no ledger registry");
  const catalog = parseLedgerCatalog(JSON.parse(registry.bytes.toString("utf8")));
  const registration = catalog.require("item-health");
  if (registration.grain !== "raw-and-compact" || registration.prefix !== "item-health") {
    throw new Error("Item-health ledger registration is invalid");
  }
  const paths = new Set([registryPath]);
  const indexes = new Map<Period, CompactIndex>();
  for (const [index, period] of periods.entries()) {
    const path = indexPaths[index]!;
    const file = initial.get(path);
    if (!file) continue;
    const parsed = CompactIndexSchema.parse(JSON.parse(file.bytes.toString("utf8")));
    if (parsed.ledger !== "item-health" || parsed.period !== period) {
      throw new Error("Item-health compact index identity is invalid");
    }
    indexes.set(period, parsed);
    paths.add(path);
  }
  for (const day of days) {
    let selected: { period: Period; covers: string; state: string } | undefined;
    for (const period of periods) {
      const covers = period === "yearly" ? day.slice(0, 4) : period === "monthly" ? day.slice(0, 7) : day;
      const index = indexes.get(period);
      const entry = index && compactPeriods(index).find(value => value.covers === covers);
      if (entry) {
        selected = { period, covers, state: entry.state };
        break;
      }
    }
    if (selected) {
      if (selected.state === "packed") {
        const parts = selected.covers.split("-");
        const leaf = parts.pop()!;
        const stem = `state/compact/item-health/${selected.period}/${parts.length ? parts.join("/") : leaf}/${leaf}`;
        const parquet = `${stem}.parquet`;
        const json = `${stem}.json`;
        const files = await input.snapshot.readNamed([parquet, json]);
        if (files.get(parquet)) paths.add(parquet);
        else if (files.get(json)) paths.add(json);
      }
      continue;
    }
    const directory = `state/raw/item-health/${day.replaceAll("-", "/")}`;
    for (const entry of await input.snapshot.listDayEntries(directory)) {
      if (entry.mode !== "100644" || entry.type !== "blob") {
        throw new Error("Visual history includes a nonregular raw ledger member");
      }
      paths.add(entry.path);
    }
  }
  await input.snapshot.materializeNamed([...paths].sort());
  const stateRoot = join(input.snapshot.inputRoot, "state");
  await mkdir(stateRoot, { recursive: true });
  const rows = [];
  for (const date of days) {
    const result = await readDayMetricsLedger({
      stateRoot, configRoot: join(input.snapshot.inputRoot, "config"), date, ledger: "item-health",
    });
    if (!result.complete || result.warnings.length !== 0) {
      throw new Error(`Visual history evidence is incomplete for ${date}`);
    }
    rows.push(...result.rows);
  }
  const validated = ItemHealthRowSchema.array().parse(rows);
  const file = join(input.snapshot.inputRoot, "visual-history.json");
  const path = relative(input.snapshot.repositoryRoot, file);
  if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error("Visual history scratch must be inside the owned checkout");
  }
  const visualHistoryPath = DeliveryPathSchema.parse(path.split(sep).join("/"));
  await writeFile(file, `${JSON.stringify(validated)}\n`, { flag: "wx", mode: 0o600 });
  return { baseCommit: input.snapshot.baseCommit, visualHistoryPath, rows: validated };
}

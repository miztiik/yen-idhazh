/** Which published URL keys are recorded in named days at the fetched base? */
import { join } from "node:path";
import { CompactIndexSchema, DateStampSchema, compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex, PublishedRow } from "@idhazh/common-contracts";
import {
  PublishedRowProjectionContract, readLedgerDay,
} from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, ReadLedgerFile } from "@idhazh/ledger-file-writer";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

type Period = CompactIndex["period"];
const periods: readonly Period[] = ["yearly", "monthly", "daily"];

function cover(day: string, period: Period): string {
  return period === "yearly" ? day.slice(0, 4) : period === "monthly" ? day.slice(0, 7) : day;
}

function compactPath(root: string, period: Period, value: string): string {
  const parts = value.split("-");
  return period === "yearly"
    ? `${root}/${period}/${value}/${value}.parquet`
    : `${root}/${period}/${parts.slice(0, -1).join("/")}/${parts.at(-1)}.parquet`;
}

export async function readPublishedAtBase(input: {
  base: PublisherBaseSnapshot;
  days: readonly string[];
  registration: LedgerRegistration;
}): Promise<{
  urlKeys: Set<string>;
  coverage: { day: string; status: string; notices: readonly string[] }[];
}> {
  if (input.registration.name !== "published") throw new Error("Published history requires its registered ledger");
  const days = input.days.map(day => {
    const parsed = DateStampSchema.parse(day);
    if (new Date(`${parsed}T00:00:00Z`).toISOString().slice(0, 10) !== parsed) {
      throw new Error("Published history requires real UTC days");
    }
    return parsed;
  });
  if (new Set(days).size !== days.length) throw new Error("Published history days must be distinct");

  const ledger = input.registration.prefix.join("/");
  const compact = `state/compact/${ledger}`;
  const indexPaths = Object.fromEntries(periods.map(period => [period, `${compact}/index/${period}.json`])) as Record<Period, string>;
  const baseIndexes = await input.base.readNamed(Object.values(indexPaths));
  const indexes = new Map<Period, CompactIndex>();
  for (const period of periods) {
    const file = baseIndexes.get(indexPaths[period]);
    if (file === null || file === undefined) continue;
    const index = CompactIndexSchema.parse(JSON.parse(file.bytes.toString("utf8")) as unknown);
    if (index.ledger !== "published" || index.period !== period) {
      throw new Error("Published history index belongs to another ledger or period");
    }
    indexes.set(period, index);
  }

  const paths = new Set<string>(Object.values(indexPaths));
  const rawByDay = new Map<string, string[] | undefined>();
  for (const day of days) {
    const yearly = indexes.get("yearly");
    if (yearly?.expired_through !== null && yearly?.expired_through !== undefined
      && day.slice(0, 4) <= yearly.expired_through) continue;
    const match = periods.flatMap(period => {
      const index = indexes.get(period);
      const entry = index && compactPeriods(index).find(candidate => candidate.covers === cover(day, period));
      return entry === undefined ? [] : [{ period, entry }];
    })[0];
    if (match !== undefined) {
      if (match.entry.state !== "packed" || !match.entry.lost_days.includes(day)) {
        paths.add(compactPath(compact, match.period, match.entry.covers));
      }
      continue;
    }
    const raw = `state/raw/${ledger}/${day.replaceAll("-", "/")}`;
    const files = await input.base.listDayFiles(raw, ".parquet");
    if (files.length === 0 && !await input.base.hasDirectory(raw)) {
      rawByDay.set(day, undefined);
      continue;
    }
    rawByDay.set(day, files);
    for (const file of files) paths.add(file);
  }
  await input.base.materializeNamed([...paths]);

  const indexesOnDisk = Object.fromEntries(periods.map(period =>
    [period, join(input.base.inputRoot, ...indexPaths[period].split("/"))])) as Record<Period, string>;
  const fileCache = new Map<string, Promise<ReadLedgerFile<PublishedRow>>>();
  const indexCache = new Map<string, Promise<unknown | undefined>>();
  const urlKeys = new Set<string>();
  const coverage: { day: string; status: string; notices: readonly string[] }[] = [];
  for (const day of days) {
    const raw = rawByDay.get(day);
    const held = await readLedgerDay({
      ledger: "published", day, contract: PublishedRowProjectionContract,
      indexes: indexesOnDisk, fileCache, indexCache,
      ...(raw === undefined ? {} : { rawFiles: raw.map(path => join(input.base.inputRoot, ...path.split("/"))) }),
    });
    for (const { row } of held.rows) {
      if (row.published_on !== day) throw new Error("Published row date differs from its named UTC day");
      urlKeys.add(row.url_key);
    }
    coverage.push({ day, status: held.status, notices: held.notices });
  }
  return { urlKeys, coverage };
}

/** Which bounded files from one fetched base can the console readers consume? */
import { readFile } from "node:fs/promises";
import { CompactIndexSchema, compactPeriods, DateStampSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { readHistoricalRunManifest } from "@idhazh/common-contracts/read-run-manifest";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { daysAscending, regularLedgerPath } from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { selectConsoleBandFeedDays } from "../../../backend/digest-publication/src/console-band-select-feed-days";
import type { PublisherBaseSnapshot, PublisherNamedFile } from "./publisher-base-snapshot";

type Period = CompactIndex["period"];
type Ledger = "summary-quality-evals" | "item-health" | "feed-health" | "feed-health-state" | "rejected-articles"
  | "host-fingerprint" | "task-performance";
type Warning = { ledger: Ledger; kind: "raw"; path: string; date: string };
const periods: readonly Period[] = ["yearly", "monthly", "daily"];

function day(value: string): string {
  const date = DateStampSchema.parse(value);
  const at = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(at.valueOf()) || at.toISOString().slice(0, 10) !== date || date.startsWith("0000")) {
    throw new Error("Console input date must be a real UTC day");
  }
  return date;
}

function offset(value: string, count: number): string {
  const at = new Date(`${value}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + count);
  return day(at.toISOString().slice(0, 10));
}

function windowMonths(days: number): number {
  let widest = 1;
  for (let year = 2000; year < 2400; year++) for (let month = 0; month < 12; month++) {
    const end = new Date(Date.UTC(year, month, 1));
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - days);
    widest = Math.max(widest, (end.getUTCFullYear() - start.getUTCFullYear()) * 12
      + end.getUTCMonth() - start.getUTCMonth() + 1);
  }
  return widest;
}

/** Materializes base evidence, not the candidate manifest or generated day metrics. */
export async function materializeConsoleInputs(input: {
  snapshot: PublisherBaseSnapshot;
  digestRoot: string;
  configRoot: string;
  today: string;
  windowDays: number;
  /** The manifest the caller will overlay before composing, if any. */
  candidateManifest?: unknown;
  /** The changed candidate's manifest will be staged after observation rows are read. */
  candidateDayPending?: boolean;
  /** Admitted Work files that may not be on the base yet; only raw day directories the band reads take them. */
  workFiles?: readonly { path: string; bytes: Uint8Array }[];
  /** Named days the source view reads: the census rows and the planner's feed history. */
  sourceHealthDays?: { census: readonly string[]; planner: readonly string[] };
}) {
  const today = day(input.today);
  if (!Number.isSafeInteger(input.windowDays) || input.windowDays < 1) throw new Error("Invalid console window");
  if (await input.snapshot.hasDirectory("state/raw/feed-health")) {
    throw new Error("Legacy raw feed-health exists; its newest bounded raw days must be explicitly supplied");
  }
  const overlay = input.candidateManifest === undefined ? undefined : RunManifestSchema.parse(input.candidateManifest);
  if (overlay !== undefined && day(overlay.date) !== today) throw new Error("Candidate manifest belongs to another day");
  const registry = await regularLedgerPath(input.configRoot, "ledgers.json", "file",
    () => new Error("Ledger registry is not a regular file"));
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(registry, "utf8")));
  const metrics = catalog.require("day-metrics");
  if (metrics.grain !== "day") throw new Error("day-metrics ledger registration is invalid");
  const paths = new Set<string>();
  const warnings: Warning[] = [];
  const files = new Map<string, PublisherNamedFile | null>();
  const manifestPath = (date: string) => `${input.digestRoot}/${date.replaceAll("-", "/")}/run.json`;
  const metricsPath = (date: string) => `state/${metrics.prefix}/${date.replaceAll("-", "/")}.json`;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function* batches(names: Iterable<string>): Iterable<string[]> {
    const wanted = [...new Set(names)];
    const size = input.snapshot.git.limits.maxFiles;
    for (let start = 0; start < wanted.length; start += size) yield wanted.slice(start, start + size);
  }
  async function prefetch(names: readonly string[]) {
    for (const batch of batches(names.filter(path => !files.has(path)))) {
      for (const [path, file] of await input.snapshot.readNamed(batch)) files.set(path, file);
    }
  }
  async function fetch(path: string) {
    await prefetch([path]);
    const value = files.get(path)!;
    if (value !== null) paths.add(path);
    return value;
  }
  async function manifest(date: string) {
    const found = await fetch(manifestPath(date));
    if (overlay?.date === date) return overlay;
    if (found === null) return null;
    const parsed = await readHistoricalRunManifest(JSON.parse(decoder.decode(found.bytes)), async () => {
      const edition = await fetch(`${input.digestRoot}/${date.replaceAll("-", "/")}/digest.json`);
      return edition === null ? null : JSON.parse(decoder.decode(edition.bytes));
    });
    if (parsed.date !== date) throw new Error("Console manifest belongs to another day");
    return parsed;
  }
  const clock = new Date(`${today}T00:00:00Z`);
  const start = new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth() - windowMonths(input.windowDays) + 1, 1));
  const end = new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth() + 1, 0));
  let anchor = today;
  for (const date of daysAscending(start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)).reverse()) {
    if (date === today && input.candidateDayPending || await manifest(date)) { anchor = date; break; }
  }
  const first = offset(anchor, 1 - input.windowDays);
  const prior = offset(first, -input.windowDays);
  const manifestDates = daysAscending(first, anchor);
  await prefetch([manifestPath(today), ...manifestDates.map(manifestPath)]);
  await fetch(manifestPath(today));
  const metricsPaths = new Set([metricsPath(today)]);
  for (const date of manifestDates) {
    if ((date === today && input.candidateDayPending) || await manifest(date)) {
      metricsPaths.add(metricsPath(date));
    }
  }
  for (const date of daysAscending(prior, offset(first, -1)).reverse()) {
    const held = await manifest(date);
    if (held?.runs.some(run => run.inputs !== null)) break;
  }
  const indexes = new Map<Ledger, Map<Period, CompactIndex>>();
  const ledgers: readonly Ledger[] = ["summary-quality-evals", "item-health", "feed-health",
    ...(input.sourceHealthDays === undefined ? [] : ["feed-health-state" as const, "rejected-articles" as const]),
    "host-fingerprint", "task-performance"];
  const indexPath = (ledger: Ledger, period: Period) => `state/compact/${catalog.require(ledger).prefix}/index/${period}.json`;
  await prefetch(ledgers.flatMap(ledger => periods.map(period => indexPath(ledger, period))));
  for (const ledger of ledgers) {
    const found = new Map<Period, CompactIndex>();
    indexes.set(ledger, found);
    for (const period of periods) {
      const file = await fetch(indexPath(ledger, period));
      if (file === null) continue;
      try {
        const index = CompactIndexSchema.parse(JSON.parse(file.bytes.toString("utf8")));
        if (index.ledger === ledger && index.period === period) found.set(period, index);
      } catch {
        // The consuming reader diagnoses the unchanged index.
      }
    }
  }
  const feedSelected = selectConsoleBandFeedDays([...indexes.get("feed-health")!.values()], [], input.windowDays);
  const packedPaths = new Set<string>();
  const rawDirectories = new Map<string, { ledger: Ledger; date: string }>();
  function ledgerDays(ledger: Ledger, dates: readonly string[], rawFallback: boolean) {
    const prefix = catalog.require(ledger).prefix;
    for (const date of dates) {
      let selected: { period: Period; covers: string; state: string } | undefined;
      for (const period of periods) {
        const covers = period === "yearly" ? date.slice(0, 4) : period === "monthly" ? date.slice(0, 7) : date;
        const entry = indexes.get(ledger)!.get(period);
        const found = entry && compactPeriods(entry).find(item => item.covers === covers);
        if (found) { selected = { period, covers, state: found.state }; break; }
      }
      if (selected?.state === "packed") {
        const parts = selected.covers.split("-");
        const leaf = parts.pop()!;
        const stem = `state/compact/${prefix}/${selected.period}/${parts.length ? parts.join("/") : leaf}/${leaf}`;
        packedPaths.add(`${stem}.parquet`);
      } else if (!selected && rawFallback) {
        rawDirectories.set(`state/raw/${prefix}/${date.replaceAll("-", "/")}`, { ledger, date });
      }
    }
  }
  ledgerDays("summary-quality-evals", [...new Set([today, ...daysAscending(prior, anchor)])], true);
  ledgerDays("item-health", [...new Set([today, anchor, ...input.sourceHealthDays?.census ?? []])], true);
  if (input.sourceHealthDays !== undefined) {
    ledgerDays("feed-health-state", input.sourceHealthDays.planner, true);
    ledgerDays("rejected-articles", input.sourceHealthDays.census, true);
  }
  ledgerDays("host-fingerprint", daysAscending(offset(first, -1), anchor), true);
  ledgerDays("task-performance", daysAscending(offset(first, -1), anchor), false);
  ledgerDays("feed-health", feedSelected, false);

  const fallbackPaths = new Set(metricsPaths);
  for (const batch of batches(packedPaths)) {
    for (const [path, entry] of await input.snapshot.git.entries(batch)) {
      if (entry !== null) paths.add(path);
      else fallbackPaths.add(`${path.slice(0, -".parquet".length)}.json`);
    }
  }
  for (const batch of batches(fallbackPaths)) {
    for (const [path, entry] of await input.snapshot.git.entries(batch)) {
      if (entry !== null) paths.add(path);
    }
  }
  for (const [directory, entries] of await input.snapshot.listNamedDayEntries([...rawDirectories.keys()])) {
    const { ledger, date } = rawDirectories.get(directory)!;
    for (const entry of entries) {
      if (entry.mode === "100644" && entry.type === "blob") paths.add(entry.path);
      else warnings.push({ ledger, kind: "raw", date, path: directory.replace(/^state\//, "") });
    }
  }
  // The base wins any path it already holds, so a sealed file never contradicts what is committed.
  const candidates = (input.workFiles ?? []).filter(file => rawDirectories.has(file.path.slice(0, file.path.lastIndexOf("/"))));
  const held = new Set<string>();
  for (const batch of batches(candidates.map(file => file.path))) {
    for (const [path, entry] of await input.snapshot.git.entries(batch)) if (entry !== null) held.add(path);
  }
  const workOverlay = candidates.filter(file => !held.has(file.path));
  const selectedPaths = [...paths].sort();
  await input.snapshot.materializeNamed(selectedPaths);
  await input.snapshot.materializeFiles(workOverlay);
  return {
    baseCommit: input.snapshot.baseCommit, anchor, first, selectedPaths, warnings,
    overlayPaths: workOverlay.map(file => file.path).sort(),
  };
}

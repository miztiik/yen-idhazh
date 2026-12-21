/** Which bounded legacy feed observations can the console honestly report? */
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
import {
  CompactIndexSchema, compactPeriods, type CompactIndex,
} from "../../../packages/common-contracts/src/schemas/ledger-index.schema";
import type { FeedHealthRow } from "../../../packages/common-contracts/src/schemas/feed-health.schema";
import { definitelyAfter, instantBounds } from "../../../packages/common-contracts/src/observation-order";
import { regularLedgerPath } from "../../../packages/ledger-file-writer/src/regular-ledger-path";
import { decodeConsoleBandFeedFile, type ConsoleBandFeedFile, type ConsoleBandStoredFeed } from "./console-band-decode-feed-file";
import { selectConsoleBandFeedDays } from "./console-band-select-feed-days";

type Period = CompactIndex["period"];
export type ConsoleBandFeedWarning = Readonly<{
  kind: "index" | "index-missing" | "raw" | "compact" | "lost" | "settled-cell";
  path: string; date?: string; cell?: string;
}>;
export type ConsoleBandFeedHistoryInput = Readonly<{
  stateRoot: string;
  configRoot: string;
  windowDays: number;
  requiredDays: number;
  /** Newest nonempty raw days, complete up to windowDays; only a caller owning those files can provide them. */
  rawDays?: readonly string[];
}>;
export type ConsoleBandFeedHistory = Readonly<{
  rows: FeedHealthRow[]; complete: boolean; selectedDays: string[]; warnings: ConsoleBandFeedWarning[];
}>;

const periods = ["yearly", "monthly", "daily"] as const;
const ledger = "feed-health";
const registrySchema = z.object({ families: z.array(z.object({
  name: z.string(), lifecycle_status: z.enum(["active", "paused", "retired"]),
  ledgers: z.array(z.object({ name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable() })),
})) });
const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";
const ioFailure = (error: unknown) => error instanceof Error && "code" in error
  && typeof error.code === "string" && /^E[A-Z0-9]+$/.test(error.code);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const answered = (row: FeedHealthRow) => row.outcome === "ok" && row.items > 0;

function settle(files: readonly ConsoleBandFeedFile[], warn: (cell: string) => void): FeedHealthRow[] {
  const winners = new Map<string, { attempt: number; file: number }>();
  files.forEach((file, index) => file.rows.forEach(({ identity }) => {
    const old = winners.get(identity.unit_id);
    if (!old || identity.attempt > old.attempt || (identity.attempt === old.attempt && index > old.file)) {
      winners.set(identity.unit_id, { attempt: identity.attempt, file: index });
    }
  }));
  const kept = new Map<string, ConsoleBandStoredFeed>();
  files.forEach((file, index) => file.rows.forEach(held => {
    const winner = winners.get(held.identity.unit_id)!;
    if (winner.file !== index || winner.attempt !== held.identity.attempt) return;
    const key = JSON.stringify([held.row.run_id, held.row.feed_id]);
    const old = kept.get(key);
    if (!old) { kept.set(key, held); return; }
    const later = answered(held.row) !== answered(old.row) ? answered(held.row)
      : definitelyAfter(held.row.checked_at, old.row.checked_at);
    const retained = later ? held : old;
    const dropped = later ? old : held;
    for (const [name, value] of Object.entries(dropped.row)) {
      const current = retained.row[name as keyof FeedHealthRow];
      if (value !== null && value !== "" && (current === null || current === "")) warn(name);
    }
    kept.set(key, retained);
  }));
  return [...kept.values()].map(held => held.row);
}

/** Raw names are an explicit exhaustive fixture input; the production legacy tree must otherwise be absent. */
export async function readConsoleBandFeedHistory(input: ConsoleBandFeedHistoryInput): Promise<ConsoleBandFeedHistory> {
  if (!Number.isSafeInteger(input.windowDays) || input.windowDays < 1
    || !Number.isSafeInteger(input.requiredDays) || input.requiredDays < 1) {
    throw new Error("Feed-health window and required day count must be positive integers");
  }
  if (input.rawDays && (input.rawDays.length > input.windowDays || new Set(input.rawDays).size !== input.rawDays.length)) {
    throw new Error("Named raw days must be distinct and no longer than the configured window");
  }
  async function optional(root: string, path: string, kind: "file" | "directory") {
    try { return await regularLedgerPath(root, path, kind, () => new Error("Feed-health path is not a regular entry")); }
    catch (error) { if (missing(error)) return undefined; throw error; }
  }
  const registryPath = await regularLedgerPath(input.configRoot, "ledgers.json", "file", () => new Error("Ledger registry is not a regular file"));
  const registry = registrySchema.parse(JSON.parse(await readFile(registryPath, "utf8")));
  const registrations = registry.families.flatMap(family => family.ledgers
    .filter(entry => entry.name === ledger).map(entry => ({ family, entry })));
  if (registrations.length !== 1 || registrations[0]?.family.name !== ledger
    || registrations[0].entry.grain !== "raw-and-compact"
    || registrations[0].entry.prefix?.join("/") !== ledger) {
    throw new Error("Feed-health ledger registration is invalid");
  }
  const rawRoot = await optional(input.stateRoot, `raw/${ledger}`, "directory");
  if (rawRoot !== undefined && input.rawDays === undefined) {
    throw new Error("Legacy raw feed-health exists; its newest bounded raw days must be explicitly supplied");
  }
  const rawDirectories = new Map<string, { path: string; members: string[] }>();
  for (const date of input.rawDays ?? []) {
    selectConsoleBandFeedDays([], [date], 1);
    const directory = `raw/${ledger}/${date.replaceAll("-", "/")}`;
    const path = await optional(input.stateRoot, directory, "directory");
    if (path === undefined) throw new Error(`Named raw feed-health day is absent: ${directory}`);
    const members = (await readdir(path)).sort(compare);
    if (!members.length) throw new Error(`Named raw feed-health day is empty: ${directory}`);
    rawDirectories.set(date, { path: directory, members });
  }
  const warnings: ConsoleBandFeedWarning[] = [];
  let complete = true;
  const indexes = new Map<Period, CompactIndex>();
  const existing = new Set<Period>();
  for (const period of periods) {
    const path = `compact/${ledger}/index/${period}.json`;
    const source = await optional(input.stateRoot, path, "file");
    if (source === undefined) continue;
    existing.add(period);
    try {
      const index = CompactIndexSchema.parse(JSON.parse(await readFile(source, "utf8")));
      if (index.ledger !== ledger || index.period !== period) throw new Error("Wrong compact index");
      indexes.set(period, index);
    } catch (error) {
      if (ioFailure(error)) throw error;
      warnings.push({ kind: "index", path });
    }
  }
  if (existing.size > 0 && indexes.size !== periods.length) {
    complete = false;
    for (const period of periods) if (!existing.has(period)) {
      warnings.push({ kind: "index-missing", path: `compact/${ledger}/index/${period}.json` });
    }
  }
  const selectedDays = selectConsoleBandFeedDays([...indexes.values()], [...rawDirectories.keys()], input.windowDays);
  const periodCache = new Map<string, ConsoleBandFeedFile | null>();
  const result: FeedHealthRow[] = [];
  for (const date of selectedDays) {
    let selected: { period: Period; entry: ReturnType<typeof compactPeriods>[number] } | undefined;
    for (const period of periods) {
      const index = indexes.get(period);
      const covers = period === "yearly" ? date.slice(0, 4) : period === "monthly" ? date.slice(0, 7) : date;
      const entry = index && compactPeriods(index).find(held => held.covers === covers);
      if (entry) { selected = { period, entry }; break; }
    }
    let files: ConsoleBandFeedFile[] = [];
    let location = `raw/${ledger}/${date.replaceAll("-", "/")}`;
    if (selected) {
      const { period, entry } = selected;
      const indexPath = `compact/${ledger}/index/${period}.json`;
      if (entry.state === "lost" || entry.lost_days.includes(date)) {
        complete = false;
        warnings.push({ kind: "lost", path: indexPath, date });
      }
      if (entry.state === "packed") {
        const parts = entry.covers.split("-");
        const leaf = parts.pop()!;
        const stem = `compact/${ledger}/${period}/${parts.length ? parts.join("/") : leaf}/${leaf}`;
        location = stem;
        if (!periodCache.has(stem)) {
          let selectedFile: string | undefined;
          for (const extension of ["parquet", "json"]) {
            const path = await optional(input.stateRoot, `${stem}.${extension}`, "file");
            if (path !== undefined) { selectedFile = path; break; }
          }
          try {
            if (!selectedFile) throw new Error("Indexed compact feed-health file is missing");
            const file = await decodeConsoleBandFeedFile(await readFile(selectedFile));
            if (file.envelope.ledger !== ledger || file.envelope.tier !== "compact"
              || file.envelope.period !== period || file.envelope.covers !== entry.covers) {
              throw new Error("Compact feed-health file has the wrong envelope");
            }
            periodCache.set(stem, file);
          } catch (error) {
            if (ioFailure(error)) throw error;
            complete = false;
            warnings.push({ kind: "compact", path: stem });
            periodCache.set(stem, null);
          }
        }
        const file = periodCache.get(stem);
        if (file) files = [{ ...file, rows: file.rows.filter(row => row.identity.covers === date) }];
      }
    } else {
      const raw = rawDirectories.get(date);
      if (raw) for (const member of raw.members) {
        const name = `${raw.path}/${member}`;
        try {
          const path = await optional(input.stateRoot, name, "file");
          if (!path) throw new Error("Named raw feed-health file is missing");
          const file = await decodeConsoleBandFeedFile(await readFile(path));
          if (file.envelope.ledger !== ledger || file.envelope.tier !== "raw" || file.envelope.covers !== date) {
            throw new Error("Raw feed-health file has the wrong envelope");
          }
          files.push(file);
        } catch (error) {
          if (ioFailure(error)) throw error;
          complete = false;
          warnings.push({ kind: "raw", path: name, date });
        }
      }
      files.sort((a, b) => a.envelope.written_at_ms - b.envelope.written_at_ms || compare(a.envelope.file_id, b.envelope.file_id));
    }
    result.push(...settle(files, cell => warnings.push({ kind: "settled-cell", path: location, date, cell })));
  }
  result.sort((a, b) => {
    const left = instantBounds(a.checked_at), right = instantBounds(b.checked_at);
    return compare(a.date, b.date) || left.lower - right.lower || left.upper - right.upper || compare(a.run_id, b.run_id);
  });
  const loadedDays = new Set(result.map(row => row.date));
  complete &&= selectedDays.length >= input.requiredDays && selectedDays.every(date => loadedDays.has(date));
  return { rows: result, complete, selectedDays, warnings };
}

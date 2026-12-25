/** Which settled evaluation and item-health rows belong to one UTC day? */
import { CompactIndexSchema, DateStampSchema, compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { decodeDayMetricsLedgerFile } from "./decode-day-metrics-ledger-file";
import type { DayMetricsLedger, MetricsFile, StoredMetricsRow } from "./decode-day-metrics-ledger-file";
import type { DayMetricsWarningSchema } from "./declare-publication-warnings";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";

type Period = CompactIndex["period"];
type Warning = Omit<z.infer<typeof DayMetricsWarningSchema>, "event">;
export type DayMetricsLedgerRead<T> = { rows: T[]; complete: boolean; warnings: Warning[] };
const periods = ["yearly", "monthly", "daily"] as const;
const registrySchema = z.object({ families: z.array(z.object({
  name: z.string(), lifecycle_status: z.enum(["active", "paused", "retired"]),
  ledgers: z.array(z.object({ name: z.string(), grain: z.string(), prefix: z.array(z.string()).nullable() })),
})) });
const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";
const ioFailure = (error: unknown) => error instanceof Error && "code" in error
  && typeof error.code === "string" && /^E[A-Z0-9]+$/.test(error.code);

function settle(
  files: readonly (readonly StoredMetricsRow[])[], ledger: DayMetricsLedger,
  dropped: (cell: string) => void,
): StoredMetricsRow[] {
  const winners = new Map<string, { attempt: number; file: number }>();
  files.forEach((rows, file) => rows.forEach(({ identity }) => {
    const old = winners.get(identity.unit_id);
    if (old === undefined || identity.attempt > old.attempt || identity.attempt === old.attempt && file > old.file) {
      winners.set(identity.unit_id, { attempt: identity.attempt, file });
    }
  }));
  const kept = new Map<string, StoredMetricsRow>();
  files.forEach((rows, file) => rows.forEach(held => {
    const winner = winners.get(held.identity.unit_id)!;
    if (winner.file !== file || winner.attempt !== held.identity.attempt) return;
    const row = held.row;
    const key = ledger === "item-health"
      ? JSON.stringify([row.date, row.run_id, row.item_id])
      : JSON.stringify([(row as EvalRow).url_key, (row as EvalRow).output_digest, (row as EvalRow).scorer_version]);
    const old = kept.get(key);
    if (old === undefined) {
      kept.set(key, held);
    } else {
      const laterWins = ledger === "item-health"
        && Boolean((row as ItemHealthRow).machine_job) && !Boolean((old.row as ItemHealthRow).machine_job);
      const keptRow = laterWins ? held : old;
      const lostRow = laterWins ? old : held;
      const keptCells = keptRow.row as unknown as Record<string, unknown>;
      for (const [name, value] of Object.entries(lostRow.row)) {
        if (value !== null && value !== undefined && String(value) !== ""
          && (keptCells[name] === null || keptCells[name] === undefined || String(keptCells[name]) === "")) dropped(name);
      }
      if (laterWins) kept.set(key, held);
    }
  }));
  return [...kept.values()];
}

/** Reads only the two registered families, three named indexes and the requested day or its compact period. */
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "summary-quality-evals" },
): Promise<DayMetricsLedgerRead<EvalRow>>;
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: "item-health" },
): Promise<DayMetricsLedgerRead<ItemHealthRow>>;
export async function readDayMetricsLedger(
  input: { stateRoot: string; configRoot: string; date: string; ledger: DayMetricsLedger },
): Promise<DayMetricsLedgerRead<EvalRow | ItemHealthRow>> {
  const { stateRoot, configRoot, ledger } = input;
  const date = DateStampSchema.parse(input.date);
  if (!Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Error("day-metrics ledger date must be a real UTC day");
  }
  if (ledger !== "summary-quality-evals" && ledger !== "item-health") throw new Error("unsupported day-metrics ledger");
  const registry = registrySchema.parse(JSON.parse(await readFile(await regularLedgerPath(
    configRoot, "ledgers.json", "file", () => new Error("ledger registry is not a regular file"),
  ), "utf8")));
  const registrations = registry.families.flatMap(family => family.ledgers
    .filter(entry => entry.name === ledger).map(entry => ({ family, entry })));
  const registration = registrations[0];
  if (registrations.length !== 1 || registration?.family.name !== ledger || registration.entry.grain !== "raw-and-compact"
    || registration.entry.prefix?.join("/") !== ledger) throw new Error("day-metrics ledger registration is invalid");

  const warnings: Warning[] = [];
  function warn(kind: Warning["kind"], path: string, cell?: string) {
    const warning: Warning = { ledger, date, kind, path, ...(cell === undefined ? {} : { cell }) };
    warnings.push(warning);
    writeEventLine({ event: "day-metrics-ledger-read", ...warning });
  }
  async function optional(path: string, kind: "file" | "directory") {
    try { return await regularLedgerPath(stateRoot, path, kind, () => new Error("ledger path is not a regular entry")); }
    catch (error) { if (missing(error)) return undefined; throw error; }
  }
  const indexes = new Map<Period, CompactIndex>();
  const present = new Set<Period>();
  for (const period of periods) {
    const relative = `compact/${ledger}/index/${period}.json`;
    try {
      const path = await optional(relative, "file");
      if (path === undefined) continue;
      present.add(period);
      const index = CompactIndexSchema.parse(JSON.parse(await readFile(path, "utf8")));
      if (index.ledger !== ledger || index.period !== period) throw new Error("wrong index");
      indexes.set(period, index);
    } catch (error) { if (ioFailure(error)) throw error; warn("index", relative); }
  }
  if (indexes.has("daily")) for (const period of ["yearly", "monthly"] as const) {
    if (!present.has(period)) warn("index-missing", `compact/${ledger}/index/${period}.json`);
  }
  for (const period of periods) {
    const covers = period === "yearly" ? date.slice(0, 4) : period === "monthly" ? date.slice(0, 7) : date;
    const index = indexes.get(period);
    const entry = index === undefined ? undefined : compactPeriods(index).find(held => held.covers === covers);
    if (entry === undefined) continue;
    const indexPath = `compact/${ledger}/index/${period}.json`;
    if (entry.state === "lost" || entry.lost_days.includes(date)) warn("lost", indexPath);
    if (entry.state !== "packed") return { rows: [], complete: warnings.length === 0, warnings };
    const pieces = covers.split("-");
    const leaf = pieces.pop()!;
    const folders = pieces.length ? pieces.join("/") : leaf;
    const stem = `compact/${ledger}/${period}/${folders}/${leaf}`;
    try {
      let file: MetricsFile | undefined;
      for (const suffix of ["parquet", "json"]) {
        const path = await optional(`${stem}.${suffix}`, "file");
        if (path !== undefined) {
          file = await decodeDayMetricsLedgerFile(await readFile(path), ledger);
          break;
        }
      }
      if (file === undefined) throw new Error("missing compact file");
      if (file.envelope.ledger !== ledger || file.envelope.tier !== "compact"
        || file.envelope.covers !== covers || file.envelope.period !== period) {
        throw new Error("compact file does not match its indexed period");
      }
      const rows = settle([file.rows.filter(held => held.identity.covers === date)], ledger,
        cell => warn("settled-cell", stem, cell)).map(held => held.row);
      return { rows, complete: warnings.every(warning => warning.kind === "settled-cell"), warnings };
    } catch (error) { if (ioFailure(error)) throw error; warn("compact", stem); return { rows: [], complete: false, warnings }; }
  }
  const directory = `raw/${ledger}/${date.replaceAll("-", "/")}`;
  const path = await optional(directory, "directory");
  if (path === undefined) return { rows: [], complete: warnings.length === 0, warnings };
  const files: MetricsFile[] = [];
  for (const member of (await readdir(path)).sort()) {
    try {
      const memberPath = await optional(`${directory}/${member}`, "file");
      if (memberPath === undefined) throw new Error("missing member");
      const file = await decodeDayMetricsLedgerFile(await readFile(memberPath), ledger);
      if (file.envelope.ledger !== ledger || file.envelope.tier !== "raw" || file.envelope.covers !== date) throw new Error("wrong raw day");
      files.push(file);
    } catch (error) { if (ioFailure(error)) throw error; warn("raw", directory); }
  }
  files.sort((a, b) => a.envelope.written_at_ms - b.envelope.written_at_ms
    || a.envelope.file_id.localeCompare(b.envelope.file_id));
  const rows = settle(files.map(file => file.rows), ledger, cell => warn("settled-cell", directory, cell))
    .map(held => held.row);
  return { rows, complete: warnings.every(warning => warning.kind === "settled-cell"), warnings };
}

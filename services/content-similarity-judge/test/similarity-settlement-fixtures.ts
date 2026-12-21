/** Supply bounded raw and packed snapshots to the TypeScript settlement tests. */
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SimilaritySettlementInput, SimilaritySettlementLedger, SimilaritySettlementReader } from "../src/settle-similarity";

export const ROOT = resolve(import.meta.dir, "..", "..", "..");
export type SettlementWrite = { ledger: SimilaritySettlementLedger; rows: Record<string, unknown>[] };
type Cell = SimilaritySettlementInput["cell"];
type Snapshot = SettlementWrite & { cell: Cell };

export async function withScratch(work: (scratch: string) => Promise<void>) {
  const directory = join(ROOT, ".pytest_cache", `similarity-settlement-${crypto.randomUUID()}`);
  await mkdir(directory, { recursive: true });
  try { await work(directory); }
  finally { await rm(directory, { force: true, recursive: true }); }
}

export class PinnedHistory {
  private raw: Snapshot[] = [];
  private readonly packed = new Map<string, Snapshot[]>();

  add(cell: Cell, records: SettlementWrite[]) {
    this.raw.push(...records.filter(write => write.rows.length !== 0).map(write => ({ ...write, cell })));
  }
  quiet(ledger: SimilaritySettlementLedger, date: string) {
    this.packed.set(`${ledger}/${date}`, []);
  }
  pack(ledger: SimilaritySettlementLedger, date: string) {
    const covered = (write: Snapshot) => write.ledger === ledger && write.cell.date === date;
    this.packed.set(`${ledger}/${date}`, this.raw.filter(covered));
    this.raw = this.raw.filter(write => !covered(write));
  }

  read: SimilaritySettlementReader = async (ledger, dates, options) => {
    const rows = dates.flatMap(date => {
      const raw = this.raw.filter(write => write.ledger === ledger && write.cell.date === date);
      const packed = this.packed.get(`${ledger}/${date}`);
      const exact = options?.exactAttempts?.filter(key => key.date === date);
      const selected = exact === undefined
        ? options?.rawOnly ? raw : packed ?? (options?.packedOnly ? [] : raw)
        : exact.flatMap(key => {
          const matches = (write: Snapshot) => write.cell.run_id === key.run_id && write.cell.attempt === key.attempt;
          const original = raw.filter(matches).at(-1) ?? packed?.filter(matches).at(-1);
          return original === undefined ? [] : [original];
        });
      const winners = new Map<string, Snapshot>();
      for (const write of selected) {
        const { run_id, attempt } = write.cell, key = exact === undefined ? run_id : `${run_id}/${attempt}`;
        const prior = winners.get(key);
        if (prior && prior.cell.attempt > attempt) continue;
        winners.delete(key);
        winners.set(key, write);
      }
      return [...winners.values()].flatMap(({ cell, rows }) => rows.map(row => ({
        date, run_id: cell.run_id, attempt: cell.attempt, row,
      })));
    });
    return { rows, complete: true };
  };
}

export function capturedWrites() {
  const writes: SettlementWrite[] = [];
  const save: SimilaritySettlementInput["save"] = async (ledger, contract, rows) => {
    writes.push({ ledger, rows: rows.map(row => Object.fromEntries(Object.entries(contract.schema.parse(row)))) });
    return rows.length !== 0;
  };
  return { writes, save };
}

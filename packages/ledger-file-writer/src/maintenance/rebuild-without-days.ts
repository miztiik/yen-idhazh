/** What does one compact file hold once the rows filed under the named UTC days are taken out of it? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DoorLedgerDeclaration } from "../ledger-declaration";
import type { LedgerRegistration, LedgerSettings, StoredLedgerRow } from "../ledger-types";
import { readStoredLedgerFile } from "../read-stored-ledger-file";
import { writeCompactLedgerFile } from "../write-compact-ledger-file";
import type { CompactChunk, WrittenCompactLedgerFile } from "../write-compact-ledger-file";
import { GITHUB_LARGE_FILE_BYTES } from "./github-large-file-bytes";

export type RebuildWithoutDaysInput<Row extends object> = Readonly<{
  /** The state root the compact file is read under. */
  root: string;
  /** The compact file's POSIX path relative to `root`. */
  path: string;
  declaration: DoorLedgerDeclaration<Row>;
  registry: LedgerRegistration;
  settings: LedgerSettings;
  /** The UTC days whose rows are left out. */
  days: ReadonlySet<string>;
  /** The identity the rebuilt file's footer names. */
  writer: WriterIdentity;
  /** The state root the rebuilt file is written under, at the same path. */
  outputRoot: string;
  nowMs?: number;
}>;

// One chunk a month, oldest first, rows in file order: the row groups a compaction gives a year file.
function byMonth<Row extends object>(rows: readonly StoredLedgerRow<Row>[]): CompactChunk<Row>[] {
  const months = new Map<string, StoredLedgerRow<Row>[]>();
  for (const held of rows) {
    const month = held.identity.covers.slice(0, 7);
    const chunk = months.get(month);
    if (chunk === undefined) months.set(month, [held]);
    else chunk.push(held);
  }
  return [...months.keys()].sort().map(month => ({ label: month, rows: months.get(month)! }));
}

/**
 * Write the file again under `outputRoot` without those days. Every other row keeps its cells, identity and order. A
 * file whose every row goes is written empty rather than dropped, so the index that names it keeps no hole. A raw file
 * is refused: it holds one writer's rows of one day, so a day taken out takes it whole.
 */
export async function rebuildWithoutDays<Row extends object>(
  input: RebuildWithoutDaysInput<Row>,
): Promise<WrittenCompactLedgerFile> {
  const { declaration, registry, days } = input;
  const file = await readStoredLedgerFile({
    root: input.root, path: input.path, registration: registry, admission: declaration.admission,
  });
  if (file.period === null) throw new TypeError(`${input.path} is a raw file, which is taken whole`);
  const kept = file.rows.filter(({ identity }) => !days.has(identity.covers));
  const written = await writeCompactLedgerFile<object>({
    ledger: declaration.ledger, registryEntry: registry, ledgerSettings: input.settings, outputRoot: input.outputRoot,
    period: { tier: "compact", period: file.period, covers: file.covers, builtFrom: 1 }, writerContext: input.writer,
    rowContract: declaration.unionLayout?.chooseForRows(kept) ?? declaration.admission.contracts[0],
    chunks: file.period === "yearly" ? byMonth(kept) : [{ label: file.covers, rows: kept }],
    ...(input.nowMs === undefined ? {} : { nowMs: input.nowMs }),
    ...(file.period === "yearly" ? { maxFileBytes: GITHUB_LARGE_FILE_BYTES } : {}),
  });
  if (written.file.path !== input.path) throw new Error("the compact writer returned an unexpected target path");
  return written;
}

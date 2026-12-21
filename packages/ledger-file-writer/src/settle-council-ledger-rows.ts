/** Which original writer rows survive one UTC day's ordered files? */
import type { CouncilLedgerRow, VerifiedCouncilRow } from "./read-council-ledger-file";

export function settleCouncilLedgerRows(files: readonly (readonly VerifiedCouncilRow[])[]): CouncilLedgerRow[] {
  const winners = new Map<string, { attempt: number; file: number }>();
  files.forEach((rows, file) => {
    for (const { unitId, value: { attempt } } of rows) {
      const incumbent = winners.get(unitId);
      if (incumbent === undefined || attempt >= incumbent.attempt) winners.set(unitId, { attempt, file });
    }
  });
  const kept = new Map<string, CouncilLedgerRow>();
  files.forEach((rows, file) => {
    for (const { unitId, key, value } of rows) {
      const winner = winners.get(unitId)!;
      if (winner.file === file && winner.attempt === value.attempt && !kept.has(key)) kept.set(key, value);
    }
  });
  return [...kept.values()];
}

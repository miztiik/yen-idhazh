/** How does the standard rule settle a ledger: the latest attempt of each unit, then one row per key? */
import { keepLatestAttemptPerUnit } from "./keep-latest-attempt-per-unit";
import { refuseForeignLedgerRows } from "./refuse-foreign-ledger-rows";
import { firstWinsByKey, preferByKey } from "./settle-rows-by-key";
import type { DeclaredKey, Preference, SettleStrategy } from "./settled-rows";

/** Most ledgers: a repeat of a key is the same attempt written twice, so the first row stands. */
export function firstWins<Row extends object>({ ledger, key }: DeclaredKey): SettleStrategy<Row> {
  return files => {
    refuseForeignLedgerRows(ledger, files);
    return firstWinsByKey(keepLatestAttemptPerUnit(files), key);
  };
}

/** A ledger whose repeats can disagree. `Needed` is what the preference reads, so any row holding those cells is settled. */
export function preferring<Needed extends object>(prefer: Preference<Needed>) {
  return <Row extends Needed>({ ledger, key }: DeclaredKey): SettleStrategy<Row> => files => {
    refuseForeignLedgerRows(ledger, files);
    return preferByKey(keepLatestAttemptPerUnit(files), key, prefer);
  };
}

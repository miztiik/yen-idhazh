/** What does a compaction pass hold of one ledger while it decides: each index's entries, how far each got and the raw days it saw? */
import type { PeriodEntries, PeriodEntry } from "./declare-period-entries";
import { LEDGER_PERIODS } from "./name-ledger-folders";
import type { LedgerPeriod } from "./name-ledger-folders";
import { newestOf } from "./pick-period-stamps";
import { workOutMarks } from "./work-out-marks";
import type { PeriodMarks } from "./work-out-marks";

export type LedgerRecordStart = Readonly<{
  // Each index's entries as the pass read them, an empty or lost period included.
  entries: PeriodEntries;
  // The indexes the commit held when the pass read them.
  indexed: ReadonlySet<LedgerPeriod>;
  // The newest UTC year the expiry deleted, from the yearly index; null before any year expired.
  expiredThrough: string | null;
}>;

/** The one thing a compaction pass changes as it decides. Nothing here touches disk. */
export class LedgerRecord {
  private expired: string | null;
  private readonly held: Readonly<Record<LedgerPeriod, Map<string, PeriodEntry>>>;
  private readonly indexed: ReadonlySet<LedgerPeriod>;
  private readonly dirty = new Set<LedgerPeriod>();
  private readonly days = new Set<string>();
  private listed = 0;
  private marksHeld: PeriodMarks;

  constructor(start: LedgerRecordStart) {
    this.held = {
      daily: new Map(start.entries.daily), monthly: new Map(start.entries.monthly), yearly: new Map(start.entries.yearly),
    };
    this.indexed = new Set(start.indexed);
    this.expired = start.expiredThrough;
    this.marksHeld = this.marksOfEntries();
  }

  private marksOfEntries(): PeriodMarks {
    return workOutMarks(
      { daily: this.held.daily.keys(), monthly: this.held.monthly.keys(), yearly: this.held.yearly.keys() },
      this.expired,
    );
  }

  get expiredThrough(): string | null {
    return this.expired;
  }

  entry(period: LedgerPeriod, covers: string): PeriodEntry | undefined {
    return this.held[period].get(covers);
  }

  // An entry is never edited in place: a step puts a new one over the old one.
  put(period: LedgerPeriod, entry: PeriodEntry): void {
    this.held[period].set(entry.covers, entry);
  }

  /** Take an entry out of its index: a closed month holds its days and a packed year its months. */
  forget(period: LedgerPeriod, covers: string): void {
    this.held[period].delete(covers);
  }

  /** The three indexes as the pass holds them now, kept apart from what it puts later. */
  entriesNow(): PeriodEntries {
    return { daily: new Map(this.held.daily), monthly: new Map(this.held.monthly), yearly: new Map(this.held.yearly) };
  }

  get marks(): PeriodMarks {
    return this.marksHeld;
  }

  /** Whether the commit held this period's index when the pass read it. */
  holdsIndex(period: LedgerPeriod): boolean {
    return this.indexed.has(period);
  }

  // Only a rebuilt index moves the marks other than by a step's advance.
  reworkMarks(): void {
    this.marksHeld = this.marksOfEntries();
  }

  // The yearly mark already counts the year taken, the oldest indexed one, so no mark moves.
  expire(year: string): void {
    this.held.yearly.delete(year);
    this.expired = year;
    this.markIndex("yearly");
  }

  // A mark only moves forward, and it is never worked out again from the entries left.
  advance(period: LedgerPeriod, covers: string): void {
    const mark = this.marksHeld[period];
    this.marksHeld = { ...this.marksHeld, [period]: newestOf(mark === null ? [covers] : [mark, covers]) };
  }

  // An index the commit lacked is written with the first one the pass writes, so no ledger holds one without the others.
  markIndex(period: LedgerPeriod): void {
    this.dirty.add(period);
    for (const each of LEDGER_PERIODS) {
      if (!this.indexed.has(each)) this.dirty.add(each);
    }
  }

  /** The indexes the pass has to write, in the order it writes them: yearly, monthly, daily. */
  indexesToWrite(): LedgerPeriod[] {
    return [...LEDGER_PERIODS].reverse().filter(period => this.dirty.has(period));
  }

  /** Take in the raw days one naming of the listing found; each counts toward what the pass saw. */
  takeRawDays(days: readonly string[]): void {
    for (const day of days) this.days.add(day);
    this.listed += days.length;
  }

  get rawDays(): readonly string[] {
    return [...this.days].sort();
  }

  get rawDaysListed(): number {
    return this.listed;
  }
}

/** Which compact indexes and which uncompacted UTC days can each published ledger's live files come from? */
import { join } from "node:path";
import { CompactIndexError, readCompactIndexFile, STATE_DIRECTORY } from "@idhazh/ledger-file-writer";
import type { LiveLedger, LiveSettings } from "./read-live-settings";

const PERIODS = ["daily", "monthly", "yearly"] as const;
const DAY_MS = 86_400_000;

export type LiveLedgerInput = LiveLedger & Readonly<{
  /** Newest compacted UTC day, or null when nothing was compacted. */
  compactThrough: string | null;
  /** The three index files, as paths from the checkout, whether or not they exist. */
  indexes: readonly string[];
  /** The UTC days after the watermark, oldest first, at most the configured tail. */
  days: readonly string[];
}>;

export type LiveInputs = Readonly<{
  today: string;
  maxTailDays: number;
  ledgers: readonly LiveLedgerInput[];
  /** Index files that exist but cannot be read, so their watermark may be too old. */
  unreadableIndexes: readonly Readonly<{ ledger: string; path: string }>[];
}>;

export function rawDayFolder(prefix: readonly string[], day: string): string {
  return [STATE_DIRECTORY, "raw", ...prefix, day.slice(0, 4), day.slice(5, 7), day.slice(8, 10)].join("/");
}

function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
}

const lastDayOfMonth = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

const newest = (values: readonly (string | null)[]): string | null =>
  values.reduce<string | null>((held, value) => value !== null && (held === null || value > held) ? value : held, null);

async function readWatermark(root: string, ledger: string, indexes: readonly string[]) {
  const covered: Record<(typeof PERIODS)[number], string[]> = { daily: [], monthly: [], yearly: [] };
  let expiredThrough: string | null = null;
  const unreadable: { ledger: string; path: string }[] = [];
  for (const [at, period] of PERIODS.entries()) {
    const path = join(root, ...indexes[at]!.split("/"));
    if (!await Bun.file(path).exists()) continue;
    try {
      const index = await readCompactIndexFile(path, { ledger, period });
      covered[period] = [...index.entries, ...index.coverage].map(entry => entry.covers);
      if (period === "yearly") expiredThrough = index.expired_through;
    } catch (error) {
      if (!(error instanceof CompactIndexError)) throw error;
      unreadable.push({ ledger, path: indexes[at]! });
    }
  }
  const yearly = newest([...covered.yearly, expiredThrough]);
  const monthly = newest([...covered.monthly, yearly === null ? null : `${yearly}-12`]);
  return { watermark: newest([...covered.daily, monthly === null ? null : lastDayOfMonth(monthly)]), unreadable };
}

function candidateDays(today: string, watermark: string | null, tailDays: number): string[] {
  let day = addDays(today, 1 - tailDays);
  if (watermark !== null && addDays(watermark, 1) > day) day = addDays(watermark, 1);
  const days: string[] = [];
  for (; day <= today; day = addDays(day, 1)) days.push(day);
  return days;
}

export async function selectLiveInputs(root: string, settings: LiveSettings, today: string): Promise<LiveInputs> {
  const ledgers: LiveLedgerInput[] = [];
  const unreadableIndexes: { ledger: string; path: string }[] = [];
  for (const ledger of settings.ledgers) {
    const { name, prefix } = ledger.registration;
    const indexes = PERIODS.map(period => [STATE_DIRECTORY, "compact", ...prefix, "index", `${period}.json`].join("/"));
    const { watermark, unreadable } = await readWatermark(root, name, indexes);
    unreadableIndexes.push(...unreadable);
    ledgers.push({ ...ledger, compactThrough: watermark, indexes, days: candidateDays(today, watermark, settings.maxTailDays) });
  }
  return { today, maxTailDays: settings.maxTailDays, ledgers, unreadableIndexes };
}

/**
 * How far does a ledger reach, read from its indexes and nothing else?
 *
 * A console route reads only the days of its source's window, so it learns
 * from the indexes alone how far a ledger is
 * packed and where its rows stop, before or instead of a slice.
 * `ledgerReach()` in `ledger.ts` answers with this module. It reads `daily.json`,
 * `monthly.json` and `yearly.json` at the same time, through the page keeper, so
 * a slice asked afterwards fetches none of them again; and it starts no engine,
 * because an index is JSON.
 *
 * - `ok`: `through` is how far the ledger is packed, the newest day any index
 *   names - the day a slice returns as its own `through`. `first` is the oldest
 *   day any index names, a month counting from its first day and a year from its
 *   1 January. `lastRows` is the newest period whose file holds rows, or null
 *   when no entry holds one, so a route that reads only its window can say where
 *   a record's rows stop. `fault` is `index-missing` when there is no
 *   `monthly.json` or no `yearly.json`: `first`, `through` and `lastRows` are
 *   then what the indexes that are there name.
 * - `quiet`: no index names a day yet.
 * - `missing`: there is no `daily.json`. A panel reads only published ledgers,
 *   and a build-time read finds every ledger the state tree holds, so this is a
 *   ledger with no compact folder: one that is not packed yet, never one left
 *   unpublished. Its fault is `not-packed`.
 * - `unreachable`: `daily.json` is one this build will not act on, or could not
 *   be read, and the console says why. It carries no day, because the reach asks
 *   for none, and no fault, because it reads no file an index names.
 *
 * `monthly.json` and `yearly.json` move `first` back. The packing moves a closed
 * month's days out of `daily.json`, so they give `through` only when `daily.json`
 * names no day. An empty one says no month, or no year, is packed yet. When this
 * build will not act on one, the reach is what the other indexes name, and the
 * console says why.
 *
 * Each index is read the way a slice reads it, by `readIndexFrom()` in
 * `slice-reader.ts`, a fault's console line is the slice's own `faultLine()`,
 * and `first`, `through` and `lastRows` are `firstNamed()`, `newestNamed()` and
 * `newestHeld()` in `slice.ts`, so a slice and a reach never disagree about what
 * an index says or print one fault twice. Imports nothing tied to one
 * environment, so a Node test loads it as it is.
 */

import { compactPeriods, type CompactEntry, type IndexReading, type Period } from './compact-index';
import { eligibleLiveDays } from './live-overlay';
import type { PageKeeper } from './page-keeper';
import { firstNamed, newestHeld, newestNamed, type HeldPeriod } from './slice';
import { explainRefusal, faultLine, LOG_PREFIX, readIndexFrom } from './slice-reader';
import { SliceRequestError, type DateStamp, type LedgerFault, type LedgerName } from './slice-shapes';

/** How far a ledger reaches, or which of three nothings it is. */
export type LedgerReach =
	| {
			state: 'ok';
			first: DateStamp;
			through: DateStamp;
			lastRows: HeldPeriod | null;
			fault: Extract<LedgerFault, 'index-missing'> | null;
	  }
	| { state: 'quiet' }
	| { state: 'missing'; fault: Extract<LedgerFault, 'not-packed'> }
	| { state: 'unreachable' };

/** The entries of an index this build acts on, and none for one it will not or that is not there. */
function entriesOf(reading: IndexReading | null): CompactEntry[] {
	return reading === null || 'refused' in reading ? [] : compactPeriods(reading.index);
}

/** The oldest and the newest day `ledger` holds, from its three indexes plus optional live tail. */
export async function readReach(
	keeper: PageKeeper,
	ledger: LedgerName,
	liveKeeper?: PageKeeper
): Promise<LedgerReach> {
	if (keeper.catalog.get(ledger) === undefined) {
		throw new SliceRequestError(`${JSON.stringify(ledger)} is not a ledger the console may query`);
	}
	const [daily, monthly, yearly] = await Promise.all([
		readIndexFrom(keeper, ledger, 'daily'),
		readIndexFrom(keeper, ledger, 'monthly'),
		readIndexFrom(keeper, ledger, 'yearly')
	]);
	if (daily === null) {
		const liveDays = await eligibleLiveDays(liveKeeper, ledger, null);
		if (liveDays.length > 0) {
			const newest = liveDays.at(-1)!.covers;
			return {
				state: 'ok',
				first: liveDays[0].covers,
				through: newest,
				lastRows: { period: 'daily', covers: newest },
				fault: null
			};
		}
		keeper.warn(faultLine(keeper.catalog, ledger, { fault: 'not-packed' }));
		return { state: 'missing', fault: 'not-packed' };
	}
	if ('refused' in daily) {
		keeper.warn(`${LOG_PREFIX} ${ledger}: ${explainRefusal('daily', daily.refused)}, so how far it reaches is not known`);
		return { state: 'unreachable' };
	}
	const coarser: [Exclude<Period, 'daily'>, IndexReading | null][] = [
		['monthly', monthly],
		['yearly', yearly]
	];
	let fault: Extract<LedgerFault, 'index-missing'> | null = null;
	for (const [period, reading] of coarser) {
		if (reading !== null) continue;
		keeper.warn(faultLine(keeper.catalog, ledger, { fault: 'index-missing', period }));
		fault = 'index-missing';
	}
	const days = compactPeriods(daily.index);
	const months = entriesOf(monthly);
	const years = entriesOf(yearly);
	const compactThrough = newestNamed(days, months, years);
	const liveDays = await eligibleLiveDays(liveKeeper, ledger, compactThrough);
	if (compactThrough === null) {
		if (liveDays.length === 0) return { state: 'quiet' };
		const newest = liveDays.at(-1)!.covers;
		return {
			state: 'ok',
			first: liveDays[0].covers,
			through: newest,
			lastRows: { period: 'daily', covers: newest },
			fault
		};
	}
	const first = firstNamed(days, months, years);
	for (const [period, reading] of coarser) {
		if (reading === null || !('refused' in reading)) continue;
		keeper.warn(
			`${LOG_PREFIX} ${ledger}: ${explainRefusal(period, reading.refused)}, ` +
				`so it reaches back only to ${first}, the oldest day the other indexes name`
		);
	}
	if (liveDays.length > 0) {
		const newest = liveDays.at(-1)!.covers;
		return {
			state: 'ok',
			first,
			through: newest,
			lastRows: { period: 'daily', covers: newest },
			fault
		};
	}
	return { state: 'ok', first, through: compactThrough, lastRows: newestHeld(days, months, years), fault };
}

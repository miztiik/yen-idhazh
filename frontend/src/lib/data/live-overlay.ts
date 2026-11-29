/** How does a reader inspect the live-telemetry index and select uncompacted days? */

import type { LedgerCatalog } from './ledger-catalog';
import {
	explainLiveRefusal,
	liveDataVersion,
	readLiveIndex,
	type LiveDayEntry,
	type LiveIndexReading
} from './live-index';
import type { PageKeeper, WantedFile } from './page-keeper';
import type { DateStamp, LedgerName } from './slice-shapes';

const LIVE_INDEX_FILE = 'index.json';
const LIVE_LOG_PREFIX = '[ledger]';

/** Where one live daily Parquet file sits under `<prefix>/live/`. */
export function liveDataPath(catalog: LedgerCatalog, ledger: LedgerName, covers: DateStamp): string {
	const [year, month, day] = covers.split('-');
	return `${catalog.require(ledger).prefix}/${year}/${month}/${day}.parquet`;
}

/** Build the `WantedFile` descriptor for one live daily Parquet file. */
export function wantedLiveFile(
	catalog: LedgerCatalog,
	ledger: LedgerName,
	entry: LiveDayEntry
): WantedFile {
	return {
		path: liveDataPath(catalog, ledger, entry.covers),
		version: liveDataVersion(entry),
		bytes: entry.bytes,
		byRange: false
	};
}

/** Read and validate `live/index.json` once per session, or `null` when absent (404). */
export async function readLiveIndexFrom(keeper: PageKeeper): Promise<LiveIndexReading | null> {
	let bytes: Uint8Array | null;
	try {
		bytes = await keeper.index(LIVE_INDEX_FILE);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { refused: { reason: 'unreadable', detail: `it could not be fetched (${detail})` } };
	}
	if (bytes === null) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return { refused: { reason: 'unreadable', detail: 'it is not JSON' } };
	}
	return readLiveIndex(parsed);
}

/** Eligible non-empty live days strictly after `compactThrough`, degrading cleanly on 404/refusal. */
export async function eligibleLiveDays(
	liveKeeper: PageKeeper | undefined,
	ledger: LedgerName,
	compactThrough: DateStamp | null
): Promise<LiveDayEntry[]> {
	if (liveKeeper === undefined) return [];
	const reading = await readLiveIndexFrom(liveKeeper);
	if (reading === null) return [];
	if ('refused' in reading) {
		liveKeeper.warn(`${LIVE_LOG_PREFIX} ${ledger}: ${explainLiveRefusal(reading.refused)}; using compact history only`);
		return [];
	}
	const record = reading.index.ledgers[ledger];
	if (record === undefined) return [];
	return record.days.filter(
		(entry) => entry.rows > 0 && (compactThrough === null || entry.covers > compactThrough)
	);
}

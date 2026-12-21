/** How does a reader inspect the live-telemetry index and select uncompacted days? */

import type { LedgerCatalog } from './ledger-catalog';
import { liveDataVersion, readLiveIndex, type LiveDayEntry, type LiveIndexReading } from './live-index';
import type { PageKeeper, WantedFile } from './page-keeper';
import type { DateStamp, LedgerName } from './slice-shapes';

export const LIVE_INDEX_FILE = 'index.json';
const readings = new WeakMap<Uint8Array, LiveIndexReading>();

export function hasLiveLedger(catalog: LedgerCatalog, ledger: LedgerName): boolean {
	const entry = catalog.get(ledger);
	return entry?.grain === 'raw-and-compact' && entry.publish_to_data_explorer;
}

/** Where one live daily Parquet file sits under `<prefix>/state/live/`. */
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

/** Read and validate `state/live/index.json` once per session, or `null` when absent (404). */
export async function readLiveIndexFrom(keeper: PageKeeper): Promise<LiveIndexReading | null> {
	let bytes: Uint8Array | null;
	try {
		bytes = await keeper.index(LIVE_INDEX_FILE);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { refused: { reason: 'unreadable', detail: `it could not be fetched (${detail})` } };
	}
	return bytes === null ? null : readLiveIndexBytes(bytes);
}

export function readLiveIndexBytes(bytes: Uint8Array): LiveIndexReading {
	const kept = readings.get(bytes);
	if (kept !== undefined) return kept;
	let parsed: unknown;
	try {
		parsed = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return { refused: { reason: 'unreadable', detail: 'it is not JSON' } };
	}
	const reading = readLiveIndex(parsed);
	readings.set(bytes, reading);
	return reading;
}

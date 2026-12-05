/** When can the Console keep the live snapshot it already read? */
import { sha256Hex } from '../sha256';
import type { LedgerCatalog } from './ledger-catalog';
import { explainLiveRefusal, type LiveDayEntry, type LiveIndex } from './live-index';
import { LIVE_INDEX_FILE, liveDataPath, readLiveIndexBytes } from './live-overlay';
import { pageKeeper, type ByteSource, type EngineOpener } from './page-keeper';

export type PanelLiveCache = ReturnType<typeof openPanelLiveCache>;

interface CheckedIndex {
	bytes: Uint8Array | null;
	index: LiveIndex | null;
}

export function openPanelLiveCache(
	source: ByteSource, engine: EngineOpener, catalog: LedgerCatalog, checked?: CheckedIndex
) {
	let applied = checked?.bytes;
	let retryable = false;
	const expected = new Map<string, LiveDayEntry>();
	for (const [ledger, record] of Object.entries(checked?.index?.ledgers ?? {})) {
		if (catalog.get(ledger) === undefined) continue;
		for (const day of record.days) expected.set(liveDataPath(catalog, ledger, day.covers), day);
	}
	const keeper = pageKeeper({
		...source,
		async index(path) {
			if (path !== LIVE_INDEX_FILE) return source.index(path);
			if (applied === undefined) applied = await source.index(path);
			return applied;
		},
		async data(path, version) {
			const bytes = await source.data(path, version);
			const entry = expected.get(path);
			if (bytes !== null && entry !== undefined && bytes.byteLength === entry.bytes) {
				// The branch may have moved between reading the index and opening this same-named file.
				const buffer = bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength
					? bytes.buffer : new Uint8Array(bytes).buffer;
				if (await sha256Hex(buffer) !== entry.file_sha256) throw new Error('The live file does not match its published SHA-256.');
			}
			return bytes;
		}
	}, engine, catalog);
	return {
		keeper,
		needsRetry() { retryable = true; },
		matches(bytes: Uint8Array | null) {
			return !retryable && (bytes === null ? applied === null :
				applied != null && applied.length === bytes.length && applied.every((byte, i) => byte === bytes[i]));
		}
	};
}

/** A changed snapshot carries the validated response so the next read never fetches it again. */
export async function checkPanelLiveIndex(source: ByteSource, current: PanelLiveCache) {
	let bytes: Uint8Array | null;
	try {
		bytes = await source.index(LIVE_INDEX_FILE);
	} catch (error) {
		return { state: 'unavailable' as const, detail: `Live index could not be fetched (${String(error)})` };
	}
	let index: LiveIndex | null = null;
	if (bytes !== null) {
		const reading = readLiveIndexBytes(bytes);
		if ('refused' in reading) return { state: 'unavailable' as const, detail: explainLiveRefusal(reading.refused) };
		index = reading.index;
	}
	if (current.matches(bytes)) return { state: 'unchanged' as const };
	return { state: 'changed' as const, bytes, index };
}

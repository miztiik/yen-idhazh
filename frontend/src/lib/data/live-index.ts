/**
 * Can this build read a live telemetry index, and what uncompacted days does it name?
 *
 * `state/live/index.json` is written by the single-writer live telemetry snapshot builder
 * and declared once as `LiveIndex` and its records in
 * `backend/idhazh/contracts/live_index.py`. This module holds the frontend's hand
 * copy of those shapes, the stamp this build reads, and the strict guard that
 * decides whether a fetched live manifest may be acted on.
 * `backend/tests/contracts/test_frontend_index_shapes.py` holds the copy and stamp
 * in step with the Pydantic originals.
 *
 * Imports nothing tied to one environment, so a Node test loads it as it is.
 */

import { isDay, type LedgerName } from './slice-shapes.ts';

/** The `LiveIndex` stamp this build reads: `LiveIndex.schema_version()`. */
export const LIVE_INDEX_STAMP = '2026-11-29';

/** One settled uncompacted daily Parquet snapshot for a single ledger. */
export interface LiveDayEntry {
	covers: string;
	rows: number;
	bytes: number;
	file_sha256: string;
	set_aside?: number;
}

/** One ledger's compaction watermark and ordered uncompacted live daily files. */
export interface LiveLedgerRecord {
	compact_through?: string | null;
	days: LiveDayEntry[];
}

/** Root manifest of uncompacted live daily Parquet snapshots across ledgers. */
export interface LiveIndex {
	version?: string;
	generated_at_utc: string;
	max_tail_days: number;
	ledgers: Record<LedgerName, LiveLedgerRecord>;
}

const STAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SHA256 = /^[0-9a-f]{64}$/;

const INDEX_KEYS = new Set(['version', 'generated_at_utc', 'max_tail_days', 'ledgers']);
const RECORD_KEYS = new Set(['compact_through', 'days']);
const DAY_KEYS = new Set(['covers', 'rows', 'bytes', 'file_sha256', 'set_aside']);

/** Why a live index was not acted on, in words the console can print. */
export type LiveIndexRefusal =
	| { reason: 'newer'; stamp: string }
	| { reason: 'unreadable'; detail: string };

/** The validated live index, or why this build will not act on it. */
export type LiveIndexReading = { index: LiveIndex } | { refused: LiveIndexRefusal };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isUtcInstant(value: unknown): value is string {
	if (typeof value !== 'string' || !UTC_INSTANT.test(value)) return false;
	if (!isDay(value.slice(0, 10))) return false;
	const parsed = Date.parse(value);
	return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 19) + 'Z' === value;
}

function unknownKey(record: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
	for (const key of Object.keys(record)) {
		if (!allowed.has(key)) return key;
	}
	return null;
}

/** Cache-busting version token for one live daily file; includes SHA prefix for same-size updates. */
export function liveDataVersion(entry: LiveDayEntry): string {
	return `${entry.rows}-${entry.bytes}-${entry.file_sha256.slice(0, 8)}`;
}

/** Why a live index is not acted on, as the console prints it. */
export function explainLiveRefusal(refused: LiveIndexRefusal): string {
	return refused.reason === 'newer'
		? `state/live/index.json is stamped ${refused.stamp} but this build expects ${LIVE_INDEX_STAMP}`
		: `state/live/index.json cannot be read: ${refused.detail}`;
}

/** Validate a parsed `state/live/index.json` payload against the `LiveIndex` contract. */
export function readLiveIndex(value: unknown): LiveIndexReading {
	const unreadable = (detail: string): LiveIndexReading => ({ refused: { reason: 'unreadable', detail } });
	if (!isRecord(value)) return unreadable('it is not a JSON object');
	const extraRoot = unknownKey(value, INDEX_KEYS);
	if (extraRoot !== null) return unreadable(`it names unexpected field ${JSON.stringify(extraRoot)}`);

	const stamp = value.version === undefined ? LIVE_INDEX_STAMP : value.version;
	if (typeof stamp !== 'string' || !STAMP.test(stamp)) {
		return unreadable(`its version ${JSON.stringify(stamp)} is not a stamp`);
	}
	if (stamp > LIVE_INDEX_STAMP) return { refused: { reason: 'newer', stamp } };
	if (stamp !== LIVE_INDEX_STAMP) {
		return unreadable(`it uses unsupported version ${stamp}; expected ${LIVE_INDEX_STAMP}`);
	}

	const generatedAt = value.generated_at_utc;
	if (!isUtcInstant(generatedAt)) {
		return unreadable(`its generated_at_utc ${JSON.stringify(generatedAt)} is not a valid UTC instant`);
	}

	const maxTailDays = value.max_tail_days;
	if (typeof maxTailDays !== 'number' || !Number.isSafeInteger(maxTailDays) || maxTailDays < 1) {
		return unreadable(`its max_tail_days ${JSON.stringify(maxTailDays)} must be an integer >= 1`);
	}

	if (!isRecord(value.ledgers)) return unreadable('it has no ledgers map');
	const ledgers: Record<LedgerName, LiveLedgerRecord> = {};

	for (const [ledger, rawRecord] of Object.entries(value.ledgers)) {
		if (!ledger) return unreadable('it names an empty ledger key');
		if (!isRecord(rawRecord)) return unreadable(`ledger ${ledger} is not an object`);
		const extraRecord = unknownKey(rawRecord, RECORD_KEYS);
		if (extraRecord !== null) {
			return unreadable(`ledger ${ledger} names unexpected field ${JSON.stringify(extraRecord)}`);
		}

		const rawWatermark = rawRecord.compact_through;
		let compactThrough: string | null = null;
		if (rawWatermark !== undefined && rawWatermark !== null) {
			if (!isDay(rawWatermark)) {
				return unreadable(`ledger ${ledger} has compact_through ${JSON.stringify(rawWatermark)}, which is not a UTC day`);
			}
			compactThrough = rawWatermark;
		}

		if (!Array.isArray(rawRecord.days) || rawRecord.days.length === 0) {
			return unreadable(`ledger ${ledger} must list at least one live day`);
		}

		const days: LiveDayEntry[] = [];
		let previous = '';
		for (const [at, rawEntry] of rawRecord.days.entries()) {
			const label = `ledger ${ledger} day ${at}`;
			if (!isRecord(rawEntry)) return unreadable(`${label} is not an object`);
			const extraDay = unknownKey(rawEntry, DAY_KEYS);
			if (extraDay !== null) {
				return unreadable(`${label} names unexpected field ${JSON.stringify(extraDay)}`);
			}
			const { covers, rows, bytes, file_sha256: fileSha256, set_aside: setAside } = rawEntry;
			if (!isDay(covers)) {
				return unreadable(`${label} covers ${JSON.stringify(covers)}, which is not a UTC day`);
			}
			if (covers <= previous) {
				return unreadable(`${label} (${covers}) does not strictly ascend after ${previous}`);
			}
			if (compactThrough !== null && covers <= compactThrough) {
				return unreadable(`${label} (${covers}) is at or before compact_through ${compactThrough}`);
			}
			if (!isCount(rows)) return unreadable(`${label} (${covers}) has rows ${JSON.stringify(rows)}`);
			if (!isCount(bytes)) return unreadable(`${label} (${covers}) has bytes ${JSON.stringify(bytes)}`);
			if (typeof fileSha256 !== 'string' || !SHA256.test(fileSha256)) {
				return unreadable(`${label} (${covers}) has file_sha256 ${JSON.stringify(fileSha256)}`);
			}
			if (setAside !== undefined && !isCount(setAside)) {
				return unreadable(`${label} (${covers}) has set_aside ${JSON.stringify(setAside)}`);
			}
			days.push({
				covers,
				rows,
				bytes,
				file_sha256: fileSha256,
				set_aside: setAside ?? 0
			});
			previous = covers;
		}

		ledgers[ledger] = { compact_through: compactThrough, days };
	}

	return {
		index: {
			version: stamp,
			generated_at_utc: generatedAt,
			max_tail_days: maxTailDays,
			ledgers
		}
	};
}

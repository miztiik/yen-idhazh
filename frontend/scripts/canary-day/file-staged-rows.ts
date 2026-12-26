/** Which item-health and host rows do the site fixture's staged files hold, and how are they filed? */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
	HOST_HARDWARE_VERSION, HostFingerprintRowSchema, HostHardwareRowSchema, HOST_FINGERPRINT_PRODUCER
} from '../../../packages/common-contracts/src/schemas/host-fingerprint.schema';
import { ItemHealthRowSchema, type ItemHealthRow } from '../../../packages/common-contracts/src/schemas/item-health-row.schema';
import { deriveUrlKey } from '../../../packages/common-contracts/src/schemas/primitives';
import { daysAfter, DATE, FIXTURE_SHA, fixtureWriter } from './declare-canary-day';
import { fileLedgerWrites, type LedgerName, type LedgerWrite } from './run-canary-programs';

// A day after the packing pass, so it stays a raw file the door reads beside the packed ones.
export const UNPACKED_DATE = daysAfter(DATE, 1);

/** The rows one staged file holds, or none where the site fixture staged no such file. */
function stagedRows(path: string): Record<string, unknown>[] {
	if (!existsSync(path)) return [];
	const held: unknown = JSON.parse(readFileSync(path, 'utf8'));
	if (!Array.isArray(held)) throw new Error(`${path} does not hold a list of rows.`);
	return held as Record<string, unknown>[];
}

/**
 * The ledger writer names each raw file for the time of its write and packs in
 * that order, so filing order is row order: day, run, job, shard.
 */
function inFilingOrder(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

/** One write per run and day, so two runs of one day never share a file. */
function itemWrites(rows: readonly ItemHealthRow[]): LedgerWrite[] {
	const runs = new Map<string, ItemHealthRow[]>();
	for (const row of rows) {
		const key = `${row.date}/${row.run_id}`;
		runs.set(key, [...(runs.get(key) ?? []), row]);
	}
	return [...runs].sort(([left], [right]) => inFilingOrder(left, right)).map(([, held]) => ({
		ledger: 'item-health', covers: held[0]!.date, writer: fixtureWriter(held[0]!.run_id), rows: held
	}));
}

/** One write per host, under its production job and shard, so closing one host cannot replace its siblings. */
/** One write per host, under its production job and shard, so closing one host cannot replace its siblings. */
function hostWrites(staged: readonly Record<string, unknown>[]): LedgerWrite[] {
	const rows = staged.map((raw) => raw.version === HOST_HARDWARE_VERSION
		? HostHardwareRowSchema.parse(raw) : HostFingerprintRowSchema.parse(raw));
	const workUnit = (row: (typeof rows)[number]) => `${row.date}/${row.run_id}/${row.job}/${row.shard}`;
	return rows.sort((left, right) => inFilingOrder(workUnit(left), workUnit(right))).map((row) => {
		const generic = row.pipeline_name !== null && row.task_name !== null;
		return {
			ledger: 'host-fingerprint', covers: row.date, rows: [row],
			writer: {
				run_id: row.run_id, attempt: 1, shard: row.shard, git_sha: FIXTURE_SHA, producer: HOST_FINGERPRINT_PRODUCER,
				pipeline_name: row.pipeline_name, task_name: row.task_name,
				job: !generic || row.version === HOST_HARDWARE_VERSION ? row.job : null
			}
		};
	});
}

/**
 * File the rows the site fixture staged beside the state tree, then delete the
 * staged files: the ledger writer is the only writer of those ledgers.
 */
export function fileStagedRows(state: string, staged: string): Partial<Record<LedgerName, number>> {
	const items = join(staged, 'item-health.json');
	const hosts = join(staged, 'host-fingerprint.json');
	const itemRows = stagedRows(items).map((row) => ItemHealthRowSchema.parse(row));
	const hostRows = hostWrites(stagedRows(hosts));
	fileLedgerWrites(state, [...itemWrites(itemRows), ...hostRows]);
	for (const path of [items, hosts]) rmSync(path, { force: true });
	return {
		...(itemRows.length ? { 'item-health': itemRows.length } : {}),
		...(hostRows.length ? { 'host-fingerprint': hostRows.length } : {})
	};
}

/** One raw day written after packing, so the raw writer keeps real coverage. */
export function fileUnpackedDay(state: string): number {
	const url = 'https://canary.example.com/unpacked-ledger';
	const row = ItemHealthRowSchema.parse({
		date: UNPACKED_DATE, run_id: `${UNPACKED_DATE}-1`, item_id: 'unpacked-0001', url_key: deriveUrlKey(url),
		canonical_url: url, vertical: 'ai', stage: 'publish', source_id: 'canary-steady', outcome: 'ok', code: null
	});
	return fileLedgerWrites(state, itemWrites([row]));
}

/** Pair runner RAM from one task API sample, never from separate maxima or process totals. */
import type { Row } from '../../data/ledger';
import { countCell, decodedTaskCell, objectCell, shardIdentity, type MatchedHosts, type ShardIdentity } from './ready-work';

export interface ProcessPeak { role: string; slot: number; kib: number }
export interface ShardRam extends ShardIdentity {
	capacity: number;
	available: number;
	used: number;
	cpu: string | null;
	inventory: 'complete' | 'partial' | null;
	processes: readonly ProcessPeak[];
}

/** KiB per GiB, the binary unit used by the task API. */
export const KIB_PER_GIB = 2 ** 20;

function processPeaks(cell: Row[string] | undefined): ProcessPeak[] {
	const records = decodedTaskCell(cell, 'process_measurements');
	if (records === null) return [];
	if (!Array.isArray(records)) {
		console.warn('[machine] The process measurements were not a list.');
		return [];
	}
	return records.flatMap((record) => {
		const entry = objectCell(record);
		const slot = countCell(entry?.slot);
		const peak = countCell(entry?.rss_peak_sampled_kib);
		return typeof entry?.role === 'string' && entry.role !== '' && slot !== null && peak !== null
			? [{ role: entry.role, slot, kib: peak }] : [];
	}).sort((a, b) => b.kib - a.kib || a.role.localeCompare(b.role) || a.slot - b.slot);
}

export function shardRam(rows: readonly Row[], hostFor: MatchedHosts): ShardRam[] {
	return rows.flatMap((row) => {
		const shard = shardIdentity(row);
		const capacity = countCell(row.machine_memory_total_kib);
		const available = countCell(row.machine_memory_available_min_kib);
		if (shard === null || capacity === null || capacity === 0 || available === null || available > capacity) return [];
		const inventory = row.process_inventory_coverage;
		return [{
			...shard, capacity, available, used: capacity - available,
			cpu: hostFor(row, shard)?.cpu_model || null,
			inventory: inventory === 'complete' || inventory === 'partial' ? inventory : null,
			processes: processPeaks(row.process_measurements)
		} satisfies ShardRam];
	});
}

export function ramEnvelope(rows: readonly ShardRam[], limit: number) {
	let highest: ShardRam | null = null;
	let lowest: number | null = null;
	const tight: ShardRam[] = [];
	for (const row of rows) {
		if (highest === null || row.used > highest.used || (row.used === highest.used && row.available < highest.available)) highest = row;
		lowest = lowest === null ? row.used : Math.min(row.used, lowest);
		tight.push(row);
		tight.sort((a, b) => a.available - b.available || a.id.localeCompare(b.id));
		if (tight.length > limit) tight.pop();
	}
	return { highest, lowest, tight };
}

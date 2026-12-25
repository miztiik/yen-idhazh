/** Pair runner RAM from one task API sample, never from separate maxima or process totals. */
import type { Row } from '../../data/ledger';
import { countCell, shardIdentity, taskProcessReadings, type MatchedHosts, type ShardIdentity } from './ready-work';

export interface ProcessPeak { role: string; slot: number; kib: number }
export interface ShardRam extends ShardIdentity {
	capacity: number;
	available: number;
	cpu: string | null;
	inventory: 'complete' | 'partial' | null;
	processes: readonly ProcessPeak[];
}

/** KiB per GiB, the binary unit used by the task API. */
export const KIB_PER_GIB = 2 ** 20;

function processPeaks(cell: Row[string] | undefined): ProcessPeak[] {
	return taskProcessReadings(cell).flatMap(({ role, slot, rssKib }) =>
		rssKib === null ? [] : [{ role, slot, kib: rssKib }])
		.sort((a, b) => b.kib - a.kib || a.role.localeCompare(b.role) || a.slot - b.slot);
}

export function shardRam(rows: readonly Row[], hostFor: MatchedHosts): ShardRam[] {
	return rows.flatMap((row) => {
		const shard = shardIdentity(row);
		const capacity = countCell(row.machine_memory_total_kib);
		const available = countCell(row.machine_memory_available_min_kib);
		if (shard === null || capacity === null || capacity === 0 || available === null || available > capacity) return [];
		const inventory = row.process_inventory_coverage;
		return [{
			...shard, capacity, available,
			cpu: hostFor(row, shard)?.cpu_model || null,
			inventory: inventory === 'complete' || inventory === 'partial' ? inventory : null,
			processes: processPeaks(row.process_measurements)
		} satisfies ShardRam];
	});
}

/** The shards with the least RAM left, tightest first, and the most any one had left. */
export function ramEnvelope(rows: readonly ShardRam[], limit: number) {
	const tight = [...rows].sort((a, b) => a.available - b.available || a.id.localeCompare(b.id)).slice(0, limit);
	const most = rows.length === 0 ? null : Math.max(...rows.map((row) => row.available));
	return { tight, most };
}

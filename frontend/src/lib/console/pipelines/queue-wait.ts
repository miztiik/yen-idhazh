/** How much did articles wait in each run, and which recorded articles waited longest? */
import { quantile } from '../../charts/machine';
import type { Row } from '../../data/ledger';
import { compareRuns } from '../queries/shared';
import { finiteCell } from '../rates';

interface QueueWaitItem {
	itemId: string;
	sourceId: string | null;
	waitMs: number | null;
}

interface QueueWaitShard {
	shard: number | null;
	items: QueueWaitItem[];
	measured: number;
	maxMs: number | null;
}

export interface QueueWaitRun {
	runId: string;
	date: string;
	recorded: number;
	measured: number;
	stats: { medianMs: number; p95Ms: number; maxMs: number } | null;
	shards: QueueWaitShard[];
}

/** Unmeasured waits sort after real zero. */
const longestFirst = (left: number | null, right: number | null) => (right ?? -1) - (left ?? -1);

export function queueWaitHistory(rows: readonly Row[]): QueueWaitRun[] {
	const byRun = new Map<string, Map<number | null, QueueWaitItem[]>>();
	for (const row of rows) {
		if (typeof row.run_id !== 'string' || typeof row.item_id !== 'string' || row.item_id === '') {
			throw new Error('A queue wait record needs its run and article identifiers.');
		}
		let groups = byRun.get(row.run_id);
		if (groups === undefined) {
			compareRuns(row.run_id, row.run_id);
			byRun.set(row.run_id, groups = new Map());
		}
		const shardNumber = finiteCell(row.machine_shard);
		const shard = shardNumber !== null && Number.isSafeInteger(shardNumber) && shardNumber >= 0 ? shardNumber : null;
		const items = groups.get(shard) ?? [];
		const wait = finiteCell(row.queue_wait_ms);
		items.push({
			itemId: row.item_id, sourceId: typeof row.source_id === 'string' && row.source_id !== '' ? row.source_id : null,
			waitMs: wait !== null && wait >= 0 ? wait : null
		});
		groups.set(shard, items);
	}

	return [...byRun].sort(([a], [b]) => compareRuns(a, b)).map(([runId, groups]) => {
		const waits: number[] = [];
		let recorded = 0;
		const shards = Array.from(groups, ([shard, items]): QueueWaitShard => {
			recorded += items.length;
			const seen = waits.length;
			for (const { waitMs } of items) if (waitMs !== null) waits.push(waitMs);
			items.sort((a, b) => longestFirst(a.waitMs, b.waitMs) || a.itemId.localeCompare(b.itemId));
			return { shard, items, measured: waits.length - seen, maxMs: items[0].waitMs };
		}).sort((a, b) => longestFirst(a.maxMs, b.maxMs) ||
			(a.shard ?? Infinity) - (b.shard ?? Infinity));
		waits.sort((a, b) => a - b);
		return {
			runId, date: runId.slice(0, 10), recorded, measured: waits.length, shards,
			stats: waits.length === 0 ? null : {
				medianMs: quantile(waits, 0.5), p95Ms: quantile(waits, 0.95), maxMs: waits[waits.length - 1]
			}
		};
	});
}

/** How do complete workers' recorded item-window rates differ on each run day? */
import type { Row } from '../../data/ledger';
import { articleClocks } from './article-clocks';
import { finiteCell, nearestRank } from '../rates';

const MS_PER_MINUTE = 60_000;

interface Worker {
	total: number;
	planned: number;
	complete: boolean;
	start: number;
	end: number;
}

export function dailyShardRates(rows: readonly Row[], dates: readonly string[]) {
	const workersByDay = new Map(dates.map((date) => [date, new Map<string, Worker>()]));
	for (const row of rows) {
		if (typeof row.date !== 'string' || typeof row.run_id !== 'string' || !row.run_id) continue;
		const workers = workersByDay.get(row.date);
		const shard = finiteCell(row.machine_shard);
		const attempt = finiteCell(row.attempt);
		if (!workers || shard === null || !Number.isSafeInteger(shard) || shard < 0 ||
			attempt === null || !Number.isSafeInteger(attempt) || attempt < 1) continue;
		const key = JSON.stringify([row.run_id, attempt, shard]);
		const planned = finiteCell(row.shard_item_count);
		const worker = workers.get(key) ?? { total: 0, planned: planned ?? 0, complete: true, start: Infinity, end: -Infinity };
		const { startMs, endMs, elapsedMs } = articleClocks(row);
		worker.total += 1;
		if (elapsedMs === null || startMs === null || endMs === null || planned !== worker.planned ||
			(row.outcome !== 'ok' && row.outcome !== 'failed')) worker.complete = false;
		else {
			worker.start = Math.min(worker.start, startMs);
			worker.end = Math.max(worker.end, endMs);
		}
		workers.set(key, worker);
	}
	return dates.map((date) => {
		const workers = workersByDay.get(date)!;
		const rates = [...workers.values()].flatMap(({ total, planned, complete, start, end }) =>
			complete && total === planned && end > start ? [total * MS_PER_MINUTE / (end - start)] : []);
		return {
			date, complete: rates.length, recorded: workers.size,
			median: nearestRank(rates, 0.5), p10: nearestRank(rates, 0.1),
			p90: nearestRank(rates, 0.9), p95: nearestRank(rates, 0.95)
		};
	});
}

/** What was typical and highest among the memory readings actually taken at item end? */
import { median } from 'd3-array';
import type { Row } from '../../data/ledger';
import { utcInstant } from '../pipelines/article-clocks';
import { finiteCell } from '../rates';

interface Sample {
	held: number;
	at: number;
	row: Row;
}

export function dailyMemoryHeld(rows: readonly Row[], dates: readonly string[]) {
	const byDay = new Map(dates.map((date) => [date, [] as Sample[]]));
	for (const row of rows) {
		const at = utcInstant(row.item_ended_at);
		const total = finiteCell(row.os_mem_total_bytes);
		const available = finiteCell(row.os_mem_available_bytes);
		if (at === null || total === null || available === null || available < 0 || total < available) continue;
		const day = byDay.get(new Date(at).toISOString().slice(0, 10));
		day?.push({ held: total - available, at, row });
	}
	return dates.map((date) => {
		const samples = byDay.get(date)!;
		const max = samples.reduce<Sample | null>((highest, sample) =>
			highest === null || sample.held > highest.held || (sample.held === highest.held && sample.at < highest.at)
				? sample : highest, null);
		return { date, count: samples.length, median: median(samples, ({ held }) => held) ?? null, max };
	});
}

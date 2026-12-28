/** Hardware answers over only its declared query cells. No disk or manifest reads. */
import type { Row } from '../../data/ledger';
import { machineCounters } from './counters';
import * as queries from '../queries/machine';
import * as tabs from '../queries/hardware-tabs';
import type { PanelQuery, Range } from '../queries/window';
import type { Answer } from '../voices/record';

export const PANEL_QUERIES: Readonly<Record<string, readonly PanelQuery[]>> = {
	'platform-mix': [queries.platformMixQuery],
	'serving-throughput': [queries.platformMixQuery, tabs.servingCohortsQuery, tabs.servingProcessQuery],
	'task-cpu': [tabs.readyTaskQuery],
	'shard-elapsed': [tabs.readyTaskQuery],
	'processor-use': [tabs.readyTaskQuery, tabs.shardHostQuery],
	'shard-memory': [tabs.shardRamQuery, tabs.shardHostQuery],
	'context-headroom': [tabs.promptSlotsQuery, tabs.peakContextQuery],
	'prompt-length-extremes': [tabs.promptSlotsQuery],
	'article-cost': [tabs.readyTaskQuery],
	'prompt-reuse': [tabs.promptReuseBySlotQuery],
	'read-against-written': [queries.readAgainstWrittenQuery]
};

export function textRows(rows: readonly Row[]): Record<string, string>[] {
	return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
		[key, value === null ? '' : typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value)])));
}
export function shardCounts(rows: readonly Row[]): Map<string, number> {
	const result = new Map<string, number>();
	for (const row of rows) {
		const count = row.shards;
		if (typeof row.run_id !== 'string' || !row.run_id) throw new Error('The count record has no run identity.');
		if (row.shards === null) continue;
		if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) throw new Error('Invalid recorded shard count.');
		const old = result.get(row.run_id);
		if (old !== undefined && old !== count) throw new Error('The count record contains unsettled corrections.');
		result.set(row.run_id, count);
	}
	return result;
}

export function countersFrom(hosts: readonly Row[], items: readonly Row[], counts: readonly Row[]) {
	return machineCounters(textRows(hosts), textRows(items), shardCounts(counts));
}

/** An indexed watermark or a partially read period is not proof of an absence. */
export function coversHardwareDay(answer: Answer, range: Range | undefined, day: string): boolean {
	if (answer === 'pending' || !('lostDays' in answer) || range === undefined || day < range.from || day > range.to ||
		Object.keys(answer.setAside).some((period) => day.startsWith(period))) return false;
	return answer.coverage !== undefined
		? answer.coverage.served.some(({ from, to }) => day >= from && day <= to)
		: day >= answer.first && answer.through !== null && day <= answer.through && !answer.lostDays.includes(day);
}

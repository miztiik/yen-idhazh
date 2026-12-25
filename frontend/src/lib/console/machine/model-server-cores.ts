/** Pair measured model-server CPU with its own ready-work interval and host receipt. */
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';
import { finiteCell } from '../rates';
import { nonnegative, shardIdentity, taskProcessReadings } from './ready-work';
import { hostKey, MODEL_SERVING } from './serving-speed';

// This is the writer's declared functional process role.
const MODEL_SERVER = 'model-server';

function workKey(date: Row[string], host: string, pipeline: Row[string], task: Row[string], shard: number | null) {
	return isDay(date) && typeof pipeline === 'string' && pipeline !== '' && typeof task === 'string' &&
		task !== '' && shard !== null && Number.isSafeInteger(shard) && shard >= 0
		? JSON.stringify([date, host, pipeline, task, shard]) : null;
}

export function modelServerCores(rows: readonly Row[]) {
	const work = new Map<string, number | null>();
	for (const row of rows) {
		const identity = shardIdentity(row);
		if (identity === null || row.task_kind === MODEL_SERVING) continue;
		const host = hostKey(row.host_unit_id, identity.runId, identity.attempt);
		if (host === null) continue;
		const key = workKey(identity.date, host, identity.pipeline, identity.task, identity.shard);
		if (key === null) continue;
		const elapsed = nonnegative(row.elapsed_ms);
		const inventory = row.process_inventory_coverage;
		const processes = inventory === 'complete' || inventory === 'partial'
			? taskProcessReadings(row.process_measurements).filter(({ role }) => role === MODEL_SERVER) : [];
		let value: number | null = null;
		if (!work.has(key) && elapsed !== null && elapsed > 0 && processes.length > 0 &&
			processes.every(({ cpuMs }) => cpuMs !== null) && new Set(processes.map(({ slot }) => slot)).size === processes.length) {
			const sum = processes.reduce((total, entry) => total + (entry.cpuMs ?? 0), 0);
			if (Number.isFinite(sum / elapsed)) value = sum / elapsed;
		}
		work.set(key, value);
	}
	return (host: Readonly<Record<string, string>>, identity: string) => {
		const key = workKey(host.date, identity, host.pipeline_name, host.task_name, finiteCell(host.shard));
		return key === null ? null : work.get(key) ?? null;
	};
}

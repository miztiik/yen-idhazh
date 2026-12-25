/** Summarize the measured work inside one UTC-day or one run without inventing missing counters. */
import { max, median, quantile } from 'd3-array';
import type { ReadyWork } from './ready-work';

export function taskSpend(rows: readonly ReadyWork[], field: 'cpuSeconds' | 'elapsedSeconds') {
	const byJob = new Map<string, number>();
	let measured = 0;
	for (const row of rows) {
		const seconds = row[field];
		if (seconds === null) continue;
		byJob.set(row.job, (byJob.get(row.job) ?? 0) + seconds / 3600);
		measured++;
	}
	return { byJob, total: measured === 0 ? null : [...byJob.values()].reduce((sum, one) => sum + one, 0), measured };
}

export function processorUse(rows: readonly ReadyWork[]) {
	const paired = rows.filter((row) => row.taskCores !== null && row.runnerCores !== null);
	const med = (key: 'taskCores' | 'runnerCores' | 'runnerShare' | 'throttled', source = rows) =>
		median(source.flatMap((row) => row[key] ?? [])) ?? null;
	return {
		task: med('taskCores'), runner: med('runnerCores', paired),
		outside: median(paired.map((row) => row.runnerCores! - row.taskCores!)) ?? null,
		runnerShare: med('runnerShare'), allowed: [...new Set(rows.flatMap((row) => row.allowed ?? []))].sort((a, b) => a - b),
		throttled: med('throttled', rows.filter((row) => row.quotaState === 'finite')),
		steal: max(rows.flatMap((row) => row.steal ?? [])) ?? null
	};
}

/** A shard that called no model did none of the work being timed, even if it counts finished units. */
export function unitWork(rows: readonly ReadyWork[], pipeline: string) {
	return rows.filter((row) => row.pipeline === pipeline && !!row.completed && !!row.modelCalls);
}

/** Call with one kind of work. Each shard's time is divided by what it finished; the middle shard stands for the slot. */
export function timePerUnit(rows: readonly ReadyWork[]) {
	const each = (field: 'cpuSeconds' | 'elapsedSeconds' | 'modelSeconds') => rows.flatMap((row) => {
		const seconds = row[field];
		return seconds === null || !row.completed ? [] : [seconds / row.completed];
	});
	const cpu = each('cpuSeconds');
	return {
		cpu: median(cpu) ?? null,
		low: quantile(cpu, 0.1) ?? null,
		high: quantile(cpu, 0.9) ?? null,
		elapsed: median(each('elapsedSeconds')) ?? null,
		model: median(each('modelSeconds')) ?? null
	};
}

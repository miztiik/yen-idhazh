/** Settle Gardener shard and task reports by UTC execution day and derive daily verdicts. */
import { isDay, type Row } from '../../data/slice-shapes';
import type { ReadoutInputSeries, ReadoutLine } from '../../charts/readout';
import type { Answer } from '../voices/record';

export const GARDENER_STOPS = ['exhausted', 'ceiling', 'failed', 'deferred'] as const;
export const GARDENER_RECOVERIES = [
	'repacked-from-raw', 'recorded-lost', 'reopened-month', 'index-rebuilt', 'set-aside', 'carried-over', 'not-deletable'
] as const;
const RECOVERY_LABEL = {
	'repacked-from-raw': 'Repacked from raw files', 'recorded-lost': 'Record lost', 'reopened-month': 'Month reopened',
	'index-rebuilt': 'Existing file restored to index', 'set-aside': 'File set aside',
	'carried-over': 'Work carried over', 'not-deletable': 'Not deletable'
} as const;
const count = (value: Row[string] | undefined) =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

export const GARDENER_OUTCOME_LABELS = {
	failed: 'Task failed', deferred: 'Deferred', limit: 'Limit reached', recovered: 'Recovery'
} as const;
const MARKS = ['failed', 'deferred', 'limit', 'recovered'] as const;
const MARK_HELP: Record<(typeof MARKS)[number], string> = {
	failed: 'Gardener ran and wrote its shard record, and one or more tasks stopped with a code exception or operator refusal.',
	recovered: 'The task recorded or handled an exception and continued. It may not have fixed the problem.',
	limit: 'The task hit its work limit with work still to do.',
	deferred: 'A prerequisite blocked the work. This is not a failure.'
};

export type GardenerShardState = 'complete' | 'limit' | 'deferred' | 'failed' | 'missing' | 'outside' | 'unavailable';
export type GardenerDayTileState = 'complete' | 'partial' | 'failed' | 'no-run' | 'checked' | 'unavailable';
export type GardenerStatusTone = 'good' | 'warn' | 'bad' | 'neutral';

export interface TaskReport {
	runId: string;
	attempt: number;
	job: string;
	shard: number;
	task: string;
	dryRun: boolean;
	stop: (typeof GARDENER_STOPS)[number];
	recovery: { label: string; subject: string }[];
	checked: number | null;
	selected: number | null;
	deleted: number | null;
	bytes: number | null;
	through: string | null;
	fault: string | null;
	resume: string | null;
	endedAt: string;
}

export interface GardenerDaySummary {
	readonly day: string;
	readonly state: GardenerDayTileState;
	readonly tone: GardenerStatusTone;
	readonly word: string;
	readonly detail: string;
	readonly unavailable: boolean;
	readonly outside: boolean;
	readonly runs: number;
	readonly shardsReported: number;
	readonly expectedShards: number;
	readonly shardStates: readonly GardenerShardState[];
	readonly live: number;
	readonly exhausted: number;
	readonly dry: number;
	readonly failed: number;
	readonly deferred: number;
	readonly limit: number;
	readonly recovered: number;
}

export interface GardenerOutcomeOptions {
	readonly expectedShards?: number;
	readonly unavailableDays?: ReadonlySet<string>;
	readonly answer?: Answer;
	readonly noReport?: string;
}

export function gardenerFaultLabel(fault: string): string {
	return fault === 'packed-file-unreadable' ? 'Pack unreadable' : fault.replaceAll('-', ' ');
}

function recoveryNotes(value: Row[string] | undefined) {
	const reports: { label: string; subject: string }[] = [];
	if (value === null) return { reports, partial: true };
	let records: unknown;
	try { records = typeof value === 'string' ? JSON.parse(value) : null; }
	catch { return { reports, partial: true }; }
	if (!Array.isArray(records)) return { reports, partial: true };
	let partial = false;
	for (const record of records) {
		const note = GARDENER_RECOVERIES.find((word) => word === record?.note);
		if (note === undefined || typeof record.subject !== 'string' ||
			!(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/).test(record.subject)) { partial = true; continue; }
		reports.push({ label: RECOVERY_LABEL[note], subject: record.subject });
	}
	return { reports, partial };
}

function newerAttempt(a: TaskReport, b: TaskReport): boolean {
	if (a.endedAt !== b.endedAt) return a.endedAt > b.endedAt;
	if (a.runId !== b.runId) return a.runId > b.runId;
	return a.attempt >= b.attempt;
}

export function gardenerReports(rows: readonly Row[]) {
	const settledByDay = new Map<string, Map<string, TaskReport>>();
	let ignored = 0;
	let partial = false;
	for (const row of rows) {
		const { date, run_id, attempt, job, shard, task, work_ended_at, dry_run, fault, resume_from } = row;
		const stop = GARDENER_STOPS.find((word) => word === row.stopped_because);
		const runDay = typeof run_id === 'string' ? /^(\d{4}-\d{2}-\d{2})-\d+$/.exec(run_id)?.[1] : undefined;
		if (!isDay(date) || typeof run_id !== 'string' || !isDay(runDay) ||
			typeof attempt !== 'number' || count(attempt) === null || attempt < 1 ||
			(job !== 'run-tasks' && job !== 'history') || typeof shard !== 'number' || count(shard) === null ||
			typeof task !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task) ||
			typeof work_ended_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/.test(work_ended_at) ||
			!isDay(work_ended_at.slice(0, 10)) || typeof dry_run !== 'boolean' || stop === undefined) {
			ignored += 1;
			continue;
		}
		const recovery = recoveryNotes(row.recovered);
		partial ||= recovery.partial;
		const day = work_ended_at.slice(0, 10);
		const next: TaskReport = {
			runId: run_id, attempt, job, shard, task, dryRun: dry_run, stop, recovery: recovery.reports,
			checked: count(row.candidates_seen), selected: count(row.selected), deleted: count(row.deleted),
			bytes: count(row.bytes_freed), through: isDay(row.handled_through) ? row.handled_through : null,
			fault: typeof fault === 'string' ? fault : null, resume: typeof resume_from === 'string' ? resume_from : null,
			endedAt: work_ended_at
		};
		const map = settledByDay.get(day) ?? new Map<string, TaskReport>();
		const key = `${job}/${shard}/${task}`;
		const prev = map.get(key);
		if (prev === undefined || newerAttempt(next, prev)) map.set(key, next);
		settledByDay.set(day, map);
	}
	const byDay = new Map<string, TaskReport[]>();
	for (const [day, map] of settledByDay) byDay.set(day, [...map.values()]);
	return { byDay, ignored, partial };
}

function answerBounds(answer: Answer | undefined) {
	if (answer === undefined) return { pending: false, unreadable: false, first: null, through: null };
	if (answer === 'pending') return { pending: true, unreadable: false, first: null, through: null };
	if (answer.state === 'missing' || answer.state === 'unreachable') {
		return { pending: false, unreadable: true, first: null, through: null };
	}
	if ('rows' in answer) {
		return { pending: false, unreadable: false, first: answer.first, through: answer.through };
	}
	return { pending: false, unreadable: false, first: answer.state === 'ok' ? answer.first : null, through: answer.state === 'ok' ? answer.through : null };
}

export function gardenerOutcomes(
	calendar: readonly string[],
	byDay: ReadonlyMap<string, readonly TaskReport[]>,
	options: GardenerOutcomeOptions | string = {}
) {
	const resolved: GardenerOutcomeOptions = typeof options === 'string' ? { noReport: options } : options;
	const expectedShards = resolved.expectedShards ?? 5;
	const noReport = resolved.noReport ?? 'No task report';
	const unavailableSet = resolved.unavailableDays ?? new Set<string>();
	const bounds = answerBounds(resolved.answer);

	let cleanDays = 0;
	let partialDays = 0;
	let alertDays = 0;
	let unreadDays = 0;
	let readableDays = 0;

	const tracks = calendar.map((day) => {
		const reports = byDay.get(day) ?? [];
		const liveTasks = reports.filter((task) => !task.dryRun);
		const dryTasks = reports.filter((task) => task.dryRun);
		const failed = liveTasks.filter(({ stop }) => stop === 'failed');
		const deferred = liveTasks.filter(({ stop }) => stop === 'deferred');
		const limit = liveTasks.filter(({ stop }) => stop === 'ceiling');
		const recovered = liveTasks.flatMap(({ recovery }) => recovery);
		const exhausted = liveTasks.filter(({ stop }) => stop === 'exhausted').length;
		const unavailable = unavailableSet.has(day) ||
			(reports.length === 0 && (bounds.unreadable || bounds.pending));
		const beforeFirst = bounds.first !== null && day < bounds.first;
		const afterThrough = bounds.through !== null && day > bounds.through;
		const outside = !unavailable && reports.length === 0 && (beforeFirst || afterThrough);

		const shardSet = new Set(reports.filter((task) => task.job === 'run-tasks').map((task) => task.shard));
		const shardsReported = shardSet.size;
		const shardStates: GardenerShardState[] = Array.from({ length: expectedShards }, (_, shard) => {
			if (unavailable) return 'unavailable';
			if (outside) return 'outside';
			const shardRows = reports.filter((task) => task.job === 'run-tasks' && task.shard === shard);
			if (shardRows.length === 0) return 'missing';
			const shardLive = shardRows.filter((task) => !task.dryRun);
			if (shardLive.some(({ stop }) => stop === 'failed')) return 'failed';
			if (shardLive.some(({ stop }) => stop === 'deferred')) return 'deferred';
			if (shardLive.some(({ stop }) => stop === 'ceiling')) return 'limit';
			return 'complete';
		});

		let state: GardenerDayTileState;
		let tone: GardenerStatusTone;
		let word: string;
		let detail: string;

		if (unavailable) {
			state = 'unavailable';
			tone = 'neutral';
			word = bounds.pending ? 'Loading' : 'Unavailable';
			detail = bounds.pending ? noReport : 'Telemetry file could not be read';
			unreadDays += 1;
		} else if (outside) {
			state = 'checked';
			tone = 'neutral';
			word = beforeFirst ? 'Before record' : 'Awaiting pack';
			detail = beforeFirst ? 'Before Gardener ledger began' : 'Current UTC day has not reported yet';
		} else if (reports.length === 0) {
			state = 'no-run';
			tone = 'bad';
			word = 'No run recorded';
			detail = 'Zero shards wrote a record on this UTC day';
			readableDays += 1;
			alertDays += 1;
		} else if (failed.length > 0) {
			state = 'failed';
			tone = 'bad';
			word = 'Task failed';
			detail = `${shardsReported}/${expectedShards} shards ran, ${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} errored out`;
			readableDays += 1;
			alertDays += 1;
		} else if (
			shardsReported >= expectedShards &&
			liveTasks.length > 0 &&
			exhausted === liveTasks.length &&
			deferred.length === 0 &&
			limit.length === 0
		) {
			state = 'complete';
			tone = 'good';
			word = 'Completed';
			detail = `${shardsReported}/${expectedShards} shards, ${exhausted}/${liveTasks.length} tasks finished`;
			readableDays += 1;
			cleanDays += 1;
		} else {
			state = 'partial';
			tone = 'warn';
			word = 'Partial';
			const reasons: string[] = [];
			if (shardsReported < expectedShards) reasons.push(`${shardsReported}/${expectedShards} shards`);
			if (deferred.length > 0) reasons.push(`${deferred.length} deferred`);
			if (limit.length > 0) reasons.push(`${limit.length} hit limit`);
			if (liveTasks.length === 0 && dryTasks.length > 0) reasons.push('preview only');
			detail = `${exhausted}/${liveTasks.length} tasks finished${reasons.length > 0 ? ` (${reasons.join(', ')})` : ''}`;
			readableDays += 1;
			partialDays += 1;
		}

		const summary: GardenerDaySummary = {
			day, state, tone, word, detail, unavailable, outside,
			runs: reports.length > 0 ? 1 : 0,
			shardsReported, expectedShards, shardStates,
			live: liveTasks.length, exhausted, dry: dryTasks.length,
			failed: failed.length, deferred: deferred.length, limit: limit.length, recovered: recovered.length
		};
		return { reports, failed, deferred, limit, recovered, summary };
	});

	const shardRow = {
		name: `Shards (${expectedShards})`,
		help: `Top bar shows the daily verdict; the ${expectedShards} blocks below show shards 0 to ${expectedShards - 1} (solid green = completed, vertical amber stripes = deferred, 45-deg red stripes = failed, coral outline = missing shard, 135-deg grey hatch = unread).`,
		columns: tracks.map(({ summary }) => ({
			cap: summary.state,
			segments: [...summary.shardStates].reverse()
		}))
	};

	const dailyLane = {
		name: 'Daily',
		help: `Completed (green) requires all ${expectedShards} shards and 100% of active tasks to finish. Both Task failed (red 45-deg stripe) and No run recorded (red outline) require investigation.`,
		cells: tracks.map(({ summary }) => ({
			state: summary.state,
			draw: true,
			text: `${summary.word} (${summary.detail})`
		}))
	};

	const outcomeLanes = MARKS.map((state) => ({
		name: GARDENER_OUTCOME_LABELS[state],
		help: MARK_HELP[state],
		cells: tracks.map((track) => {
			const list = track[state];
			const n = list.length;
			return {
				state,
				draw: !track.summary.unavailable && n > 0,
				text: track.summary.unavailable ? noReport
					: track.reports.length === 0 ? noReport
					: `${n} ${state === 'recovered' ? (n === 1 ? 'recovery note' : 'recovery notes') : (n === 1 ? 'task report' : 'task reports')}`
			};
		})
	}));

	const extraSeries: ReadoutInputSeries[] = [
		{
			label: `Shards (0..${expectedShards - 1})`,
			swatch: null,
			values: tracks.map(({ summary }) => summary.unavailable ? null : `${summary.shardsReported} / ${summary.expectedShards}`),
			format: String
		},
		{
			label: 'Tasks finished',
			swatch: 'var(--operation-written)',
			values: tracks.map(({ summary }) =>
				summary.unavailable || summary.outside ? null
				: summary.runs === 0 ? '0 / 0'
				: `${summary.exhausted} / ${summary.live} (${summary.live > 0 ? Math.round((summary.exhausted / summary.live) * 100) : 0}%)`
			),
			format: String
		}
	];

	const activityNotes = tracks.map((track): ReadoutLine[] => {
		if (track.summary.unavailable) return [];
		return MARKS.flatMap((state) => {
			if (state === 'recovered') return [];
			const counts = new Map<string, { task: string; fault: string | null; n: number }>();
			for (const { task, fault } of track[state]) {
				const key = `${task}/${fault ?? ''}`;
				const previous = counts.get(key);
				counts.set(key, { task, fault, n: (previous?.n ?? 0) + 1 });
			}
			return [...counts.values()].map(({ task, fault, n }) => ({
				label: GARDENER_OUTCOME_LABELS[state],
				value: `${task.replaceAll('-', ' ')}${fault === null ? (state === 'limit' ? '' : ': reason not recorded') : `: ${gardenerFaultLabel(fault)}`} (${n})`,
				swatch: null
			}));
		});
	});

	return {
		shardRow,
		dailyLane,
		outcomeLanes,
		lanes: [dailyLane, ...outcomeLanes],
		extraSeries,
		activityNotes,
		summaries: tracks.map(({ summary }) => summary),
		totals: { cleanDays, partialDays, alertDays, unreadDays, readableDays }
	};
}

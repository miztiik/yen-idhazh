/** Place Gardener stops and recovery notes on the UTC day the work was reported. */
import { isDay, type Row } from '../../data/slice-shapes';
import type { ReadoutLine } from '../../charts/readout';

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
	failed: 'Failed', deferred: 'Deferred', limit: 'Limit reached', recovered: 'Recovery'
} as const;
export const GARDENER_REPORT_LABEL = 'Task reports';
const MARKS = ['failed', 'deferred', 'limit', 'recovered'] as const;
const MARK_HELP: Partial<Record<(typeof MARKS)[number], string>> = {
	recovered: 'The task recorded or handled an exception and continued. It may not have fixed the problem.',
	limit: 'The task hit its work limit with work still to do.',
	deferred: 'A prerequisite blocked the work. This is not a failure.'
};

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

export function gardenerReports(rows: readonly Row[]) {
	const byDay = new Map<string, TaskReport[]>();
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
		const tasks = byDay.get(day) ?? [];
		tasks.push({
			runId: run_id, attempt, job, shard, task, dryRun: dry_run, stop, recovery: recovery.reports,
			checked: count(row.candidates_seen), selected: count(row.selected), deleted: count(row.deleted),
			bytes: count(row.bytes_freed), through: isDay(row.handled_through) ? row.handled_through : null,
			fault: typeof fault === 'string' ? fault : null, resume: typeof resume_from === 'string' ? resume_from : null
		});
		byDay.set(day, tasks);
	}
	return { byDay, ignored, partial };
}

interface TaskReport {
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
}

export function gardenerOutcomes(calendar: readonly string[], byDay: ReadonlyMap<string, readonly TaskReport[]>, noReport = 'No task report') {
	const tracks = calendar.map((day) => {
		const reports = byDay.get(day) ?? [];
		const tasks = reports.filter((task) => !task.dryRun);
		return {
			reported: reports.length,
			failed: tasks.filter(({ stop }) => stop === 'failed'),
			deferred: tasks.filter(({ stop }) => stop === 'deferred'),
			limit: tasks.filter(({ stop }) => stop === 'ceiling'),
			recovered: tasks.flatMap(({ recovery }) => recovery)
		};
	});
	const reportLane = {
		name: GARDENER_REPORT_LABEL,
		help: 'A Gardener task report was filed on this UTC day. It does not say every task succeeded.',
		cells: tracks.map((track) => ({
			state: 'reported' as const, draw: track.reported > 0,
			text: track.reported > 0
				? `${track.reported} ${track.reported === 1 ? 'task report' : 'task reports'}`
				: noReport
		}))
	} as const;
	const outcomeLanes = MARKS.map((state) => ({
		name: GARDENER_OUTCOME_LABELS[state],
		help: MARK_HELP[state],
		cells: tracks.map((track) => {
			const reports = track[state];
			const n = reports.length;
			return {
				state, draw: n > 0,
				text: track.reported === 0 ? noReport :
					`${n} ${state === 'recovered' ? (n === 1 ? 'recovery note' : 'recovery notes') : (n === 1 ? 'task report' : 'task reports')}`
			};
		})
	}));
	const activityNotes = tracks.map((track): ReadoutLine[] => MARKS.flatMap((state) => {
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
	}));
	return { lanes: [reportLane, ...outcomeLanes], activityNotes };
}

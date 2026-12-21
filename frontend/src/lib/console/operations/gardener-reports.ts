/** Settle Gardener shard and task reports by UTC execution day and derive daily verdicts. */
import { isDay, type Row } from '../../data/slice-shapes';
import { factsOf, type FactInput, type ReadoutFacts, type ReadoutInputSeries, type ReadoutLine, type SwatchMark } from '../../charts/readout';
import { longDate } from '../../format';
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

export type GardenerShardState =
	| 'complete'
	| 'recovered'
	| 'limit'
	| 'deferred'
	| 'failed'
	| 'missing'
	| 'outside'
	| 'unavailable';
export type GardenerDayTileState = 'complete' | 'partial' | 'failed' | 'no-run' | 'awaiting' | 'unavailable';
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

export const GARDENER_HELP_COPY = {
	tasksFinished: 'Active maintenance tasks that finished all pending work on the inspected day versus total active tasks scheduled across reporting shards.',
	cleanRuns: 'Days in this window where every expected shard reported and 100% of active tasks finished without errors, deferrals, or cap stops.',
	archiveRollups: 'Dates when Gardener last compacted closed calendar months into Monthly Parquet packs and closed calendar years into Yearly Parquet packs.',
	shards: 'Ordered left-to-right, top-to-bottom shard matrix under a daily verdict bar. Limit reached (grey box + red dot), Deferred (amber box + amber triangle), and Recovery (plum box + plum diamond) appear directly inside each shard.',
	complete: 'All scheduled shards reported and every active task exhausted its work queue cleanly.',
	partial: 'Gardener ran without a code crash, but at least one task paused at its per-run cap, deferred on an upstream file, or a shard was missed.',
	failed: MARK_HELP.failed,
	deferred: `${MARK_HELP.deferred} Retries automatically next wake.`,
	limit: `${MARK_HELP.limit} Remaining backlog continues tomorrow.`,
	recovered: MARK_HELP.recovered,
	monthly: 'Closed calendar month of daily Parquet files absorbed into compact monthly packs.',
	yearly: 'Closed calendar year of monthly Parquet files absorbed into long-term yearly packs.',
	noRun: 'Expected daily schedule passed with zero Gardener shards reporting. Check workflow schedule wake.',
	awaiting: 'Current UTC day whose scheduled Gardener run has not reported yet, or dates prior to first telemetry.',
	unavailable: 'Telemetry pack could not be read. Retry or check connectivity.'
} as const;

export function gardenerHoverFacts(
	summaries: readonly GardenerDaySummary[],
	coarseByDay: ReadonlyMap<string, { monthlyCount: number; monthlyLabel: string | null; yearlyCount: number; yearlyLabel: string | null }>
): ReadoutFacts[] {
	return summaries.map((summary) => {
		const heading = `${longDate(summary.day)} - ${summary.word}`;
		const coarse = coarseByDay.get(summary.day);
		const facts: FactInput[] = [];
		if (summary.unavailable) {
			facts.push({ label: 'Telemetry', value: 'Unread', swatchMark: 'unavailable' });
		} else if (summary.outside) {
			facts.push({ label: 'Schedule', value: summary.detail, swatchMark: 'awaiting' });
		} else if (summary.runs === 0) {
			facts.push({ label: 'Shards reported', value: `0 / ${summary.expectedShards}`, swatchMark: 'no-run' });
		} else {
			const pct = summary.live > 0 ? Math.round((summary.exhausted / summary.live) * 100) : 0;
			facts.push({
				label: 'Tasks finished',
				value: `${summary.exhausted} / ${summary.live} (${pct}%)`,
				swatchMark: 'complete'
			});
			facts.push({
				label: 'Shards reported',
				value: `${summary.shardsReported} / ${summary.expectedShards}`,
				swatchMark: summary.shardsReported >= summary.expectedShards ? 'complete' : 'no-run'
			});
			if (summary.failed > 0) facts.push({ label: 'Task failed', value: String(summary.failed), swatchMark: 'failed' });
			if (summary.deferred > 0) facts.push({ label: 'Deferred', value: String(summary.deferred), swatchMark: 'deferred' });
			if (summary.limit > 0) facts.push({ label: 'Limit reached', value: String(summary.limit), swatchMark: 'limit' });
			if (summary.recovered > 0) facts.push({ label: 'Recovery', value: String(summary.recovered), swatchMark: 'recovered' });
		}
		if (coarse && coarse.monthlyCount > 0) {
			facts.push({
				label: 'Monthly rollup',
				value: coarse.monthlyLabel ? `${coarse.monthlyCount} (${coarse.monthlyLabel})` : String(coarse.monthlyCount),
				swatchMark: 'monthly'
			});
		}
		if (coarse && coarse.yearlyCount > 0) {
			facts.push({
				label: 'Yearly rollup',
				value: coarse.yearlyLabel ? `${coarse.yearlyCount} (${coarse.yearlyLabel})` : String(coarse.yearlyCount),
				swatchMark: 'yearly'
			});
		}
		return factsOf(heading, facts, 'No task report');
	});
}

export interface GardenerEventDescription {
	readonly shard: number;
	readonly task: string;
	readonly mark: SwatchMark;
	readonly badgeKey: 'limit' | 'deferred' | 'failed' | 'recovered';
	readonly badgeWord: string;
	readonly explain: string;
}

/** Describe every non-exhausted task stop and inline recovery note in plain English. */
export function describeGardenerTasks(tasks: readonly TaskReport[]): GardenerEventDescription[] {
	const out: GardenerEventDescription[] = [];
	for (const item of tasks) {
		if (item.dryRun) continue;
		const resumeText = item.resume
			? isDay(item.resume)
				? `; resumes from ${longDate(item.resume)}`
				: ` (${item.resume})`
			: '';
		if (item.stop === 'ceiling') {
			out.push({
				shard: item.shard,
				task: item.task,
				mark: 'limit',
				badgeKey: 'limit',
				badgeWord: 'Limit reached',
				explain: `Paused cleanly at per-run work cap to bound job runtime${resumeText}.`
			});
		} else if (item.stop === 'deferred') {
			const why =
				item.fault === 'packed-file-unreadable'
					? 'blocked by an unreadable upstream pack'
					: item.fault
						? `blocked (${gardenerFaultLabel(item.fault)})`
						: 'waiting on an upstream prerequisite';
			out.push({
				shard: item.shard,
				task: item.task,
				mark: 'deferred',
				badgeKey: 'deferred',
				badgeWord: 'Deferred',
				explain: `Temporarily ${why}; retries automatically next wake${resumeText}.`
			});
		} else if (item.stop === 'failed') {
			const why =
				item.fault === 'raised'
					? 'task raised an unhandled runtime error'
					: item.fault === 'manual-action'
						? 'requires manual operator action'
						: 'stopped with an execution error';
			out.push({
				shard: item.shard,
				task: item.task,
				mark: 'failed',
				badgeKey: 'failed',
				badgeWord: 'Task failed',
				explain: `Action needed - ${why}${resumeText}.`
			});
		}
		for (const rec of item.recovery) {
			const subjectText = isDay(rec.subject) ? longDate(rec.subject) : rec.subject;
			out.push({
				shard: item.shard,
				task: item.task,
				mark: 'recovered',
				badgeKey: 'recovered',
				badgeWord: 'Recovery',
				explain: `Self-healed inline: ${rec.label.toLowerCase()} (${subjectText}).`
			});
		}
	}
	return out;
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
	let awaitingDays = 0;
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
			if (shardLive.some(({ recovery }) => recovery.length > 0)) return 'recovered';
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
			state = 'awaiting';
			tone = 'neutral';
			word = beforeFirst ? 'Before record' : 'Awaiting data';
			detail = beforeFirst ? 'Before Gardener ledger began' : 'Scheduled run not reported yet';
			awaitingDays += 1;
		} else if (reports.length === 0) {
			state = 'no-run';
			tone = 'bad';
			word = 'No run';
			detail = 'Zero shards reported - check schedule wake';
			readableDays += 1;
			alertDays += 1;
		} else if (failed.length > 0) {
			state = 'failed';
			tone = 'bad';
			word = 'Task failed';
			detail = `${shardsReported}/${expectedShards} shards, ${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} failed`;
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
			const recNote = recovered.length > 0 ? `, ${recovered.length} recovered` : '';
			detail = `${shardsReported}/${expectedShards} shards, all tasks finished${recNote}`;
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
			if (recovered.length > 0) reasons.push(`${recovered.length} recovered`);
			if (liveTasks.length === 0 && dryTasks.length > 0) reasons.push('preview only');
			detail = reasons.length > 0 ? reasons.join(', ') : `${exhausted}/${liveTasks.length} tasks finished`;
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
		name: `Daily shards (0..${expectedShards - 1})`,
		help: `Ordered left-to-right, top-to-bottom shard matrix (S0..S${expectedShards - 1}) under a daily verdict bar. Limit reached (grey box + red dot), Deferred (amber box + amber triangle), and Recovery (plum box + plum diamond) appear directly inside each shard.`,
		columns: tracks.map(({ summary }) => ({
			cap: summary.state,
			segments: [...summary.shardStates]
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
		totals: { cleanDays, partialDays, alertDays, unreadDays, awaitingDays, readableDays }
	};
}

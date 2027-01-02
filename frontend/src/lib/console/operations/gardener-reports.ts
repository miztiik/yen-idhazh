/** Keep each Gardener attempt's reports together and derive UTC daily verdicts. */
import { isDay, type Row } from '../../data/slice-shapes';
import { factsOf, type FactInput, type ReadoutFacts, type ReadoutInputSeries, type ReadoutLine } from '../../charts/readout';
import { dayMonth, longDate } from '../../format';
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
	storedBytes: number | null;
	through: string | null;
	fault: string | null;
	resume: string | null;
	endedAt: string;
	durationMs: number | null;
}

export interface GardenerAttempt {
	readonly key: string;
	readonly runId: string;
	readonly attempt: number;
	readonly endedAt: string;
	readonly state: 'complete' | 'partial' | 'failed';
	readonly reports: readonly TaskReport[];
	readonly shardStates: readonly GardenerShardState[];
	readonly shardsReported: number;
	readonly exhausted: number;
	readonly live: number;
	readonly failed: number;
	readonly deferred: number;
	readonly limit: number;
	readonly recovered: number;
}

export interface GardenerInspection {
	readonly day: string;
	readonly attempt: string | null;
}

export const GARDENER_ATTEMPT_WORD = {
	complete: 'Completed', partial: 'Partial', failed: 'Task failed'
} as const;

export function attemptTime(endedAt: string, day: string): string {
	const reported = endedAt.slice(0, 10);
	const time = endedAt.slice(11, 16);
	return reported === day ? time : `${dayMonth(reported)} ${time}`;
}

export function gardenerAttemptFacts(attempt: GardenerAttempt, day: string): ReadoutFacts {
	return factsOf(`${longDate(day)} - ${attemptTime(attempt.endedAt, day)} UTC`, [
		{ label: 'Attempt', value: String(attempt.attempt), swatchMark: attempt.state },
		{ label: 'Shards reported', value: `${attempt.shardsReported} / ${attempt.shardStates.length}` },
		{ label: 'Tasks finished', value: `${attempt.exhausted} / ${attempt.live}` },
		...MARKS.filter((state) => attempt[state] > 0).map((state) => ({
			label: GARDENER_OUTCOME_LABELS[state], value: String(attempt[state]), swatchMark: state
		}))
	], 'No task report');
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
	readonly attempts: readonly GardenerAttempt[];
	readonly shardsReported: number;
	readonly expectedShards: number;
	readonly expectedReports: number;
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
	tasksFinished: 'Active maintenance tasks that finished all pending work across every reported attempt for the inspected day.',
	cleanRuns: 'Days in this window where each reported attempt has all configured shard reports and every active task finished without errors, deferrals, or cap stops.',
	archiveRollups: 'Dates when Gardener last compacted closed calendar months into Monthly Parquet packs and closed calendar years into Yearly Parquet packs.',
	squash: 'The squash rewrites the main branch so article text older than its window stops taking space.',
	shards: 'Each attempt has its own shard matrix, oldest to newest within the day. The row below counts reported attempts. Busy days get more space, and the chart scrolls sideways rather than hiding runs.',
	complete: 'All configured shard slots reported and every active task exhausted its work queue cleanly.',
	partial: 'No task failure was reported, but tasks stopped early, only dry runs reported, or fewer shard slots reported than configured.',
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

/** The Gardener record's task name for the squash of main's history. */
export const HISTORY_SQUASH_TASK = 'squash-main-history';

export function gardenerHoverFacts(
	summaries: readonly GardenerDaySummary[],
	coarseByDay: ReadonlyMap<string, { monthlyCount: number; monthlyLabel: string | null; yearlyCount: number; yearlyLabel: string | null; squashCount: number }>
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
			facts.push({ label: 'Attempts reported', value: String(summary.runs) });
			facts.push({
				label: 'Shards reported',
				value: `${summary.shardsReported} / ${summary.expectedReports}`,
				swatchMark: summary.shardsReported >= summary.expectedReports ? 'complete' : 'no-run'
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
		if (coarse && coarse.squashCount > 0) facts.push({ label: 'History squash', value: 'Ran', swatchMark: 'squash' });
		return factsOf(heading, facts, 'No task report');
	});
}

export interface GardenerTaskDescription {
	readonly report: TaskReport;
	readonly mark: 'complete' | 'checked' | 'limit' | 'deferred' | 'failed';
	readonly word: string;
	readonly explain: string | null;
	readonly help: string | null;
}

function describeGardenerStop(report: TaskReport): GardenerTaskDescription {
	const resume = report.resume && isDay(report.resume) ? longDate(report.resume) : report.resume;
	const resumeText = !resume ? ''
		: report.dryRun ? `; a live pass would resume from ${resume}` : `; resumes from ${resume}`;
	switch (report.stop) {
		case 'exhausted':
			return { report, mark: report.dryRun ? 'checked' : 'complete',
				word: report.dryRun ? 'Dry run' : 'Completed', help: null, explain: null };
		case 'ceiling':
			return { report, mark: 'limit', word: GARDENER_OUTCOME_LABELS.limit, help: GARDENER_HELP_COPY.limit,
				explain: `Paused at the per-run work limit${resumeText}.` };
		case 'deferred': {
			const why = report.fault === 'packed-file-unreadable' ? 'blocked by an unreadable upstream pack'
				: report.fault ? `blocked (${gardenerFaultLabel(report.fault)})` : 'waiting on an upstream prerequisite';
			return { report, mark: 'deferred', word: GARDENER_OUTCOME_LABELS.deferred, help: GARDENER_HELP_COPY.deferred,
				explain: `Temporarily ${why}; retries automatically next wake${resumeText}.` };
		}
		case 'failed': {
			const why = report.fault === 'raised' ? 'task raised an unhandled runtime error'
				: report.fault === 'manual-action' ? 'requires manual operator action' : 'stopped with an execution error';
			return { report, mark: 'failed', word: GARDENER_OUTCOME_LABELS.failed, help: GARDENER_HELP_COPY.failed,
				explain: `Action needed - ${why}${resumeText}.` };
		}
	}
}

/** Keep one entry per recorded task, with interruptions and recoveries first. */
export function describeGardenerTasks(tasks: readonly TaskReport[]): GardenerTaskDescription[] {
	const priority = (task: TaskReport) => task.stop === 'failed' ? 0
		: task.stop === 'deferred' ? 1
		: task.stop === 'ceiling' ? 2
		: task.recovery.length > 0 ? 3 : 4;
	return [...tasks].sort((a, b) => priority(a) - priority(b) || Number(a.dryRun) - Number(b.dryRun) ||
		a.shard - b.shard || a.task.localeCompare(b.task)).map(describeGardenerStop);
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
		const day = runDay;
		const next: TaskReport = {
			runId: run_id, attempt, job, shard, task, dryRun: dry_run, stop, recovery: recovery.reports,
			checked: count(row.candidates_seen), selected: count(row.selected), deleted: count(row.deleted),
			bytes: count(row.bytes_freed), storedBytes: count(row.stored_bytes),
			through: isDay(row.handled_through) ? row.handled_through : null,
			fault: typeof fault === 'string' ? fault : null, resume: typeof resume_from === 'string' ? resume_from : null,
			endedAt: work_ended_at, durationMs: count(row.duration_ms)
		};
		const map = settledByDay.get(day) ?? new Map<string, TaskReport>();
		const key = `${run_id}/${attempt}/${job}/${shard}/${task}`;
		const prev = map.get(key);
		if (prev === undefined || next.endedAt >= prev.endedAt) map.set(key, next);
		settledByDay.set(day, map);
	}
	const byDay = new Map<string, TaskReport[]>();
	for (const [day, map] of settledByDay) byDay.set(day, [...map.values()]);
	return { byDay, ignored, partial };
}

function attemptsOf(reports: readonly TaskReport[], expectedShards: number): GardenerAttempt[] {
	const byAttempt = new Map<string, TaskReport[]>();
	for (const report of reports) {
		const key = `${report.runId}/${report.attempt}`;
		const group = byAttempt.get(key) ?? [];
		group.push(report);
		byAttempt.set(key, group);
	}
	return Array.from(byAttempt, ([key, rows]): GardenerAttempt => {
		const [first] = rows;
		const live = rows.filter((row) => !row.dryRun);
		const exhausted = live.filter(({ stop }) => stop === 'exhausted').length;
		const failed = live.filter(({ stop }) => stop === 'failed').length;
		const deferred = live.filter(({ stop }) => stop === 'deferred').length;
		const limit = live.filter(({ stop }) => stop === 'ceiling').length;
		const recovered = live.reduce((sum, row) => sum + row.recovery.length, 0);
		const shardStates = Array.from({ length: expectedShards }, (_, shard): GardenerShardState => {
			const seen = rows.filter((row) => row.job === 'run-tasks' && row.shard === shard);
			if (seen.length === 0) return 'missing';
			const active = seen.filter((row) => !row.dryRun);
			if (active.some(({ stop }) => stop === 'failed')) return 'failed';
			if (active.some(({ stop }) => stop === 'deferred')) return 'deferred';
			if (active.some(({ stop }) => stop === 'ceiling')) return 'limit';
			if (active.some(({ recovery }) => recovery.length > 0)) return 'recovered';
			return 'complete';
		});
		const shardsReported = shardStates.filter((state) => state !== 'missing').length;
		const state = failed > 0 ? 'failed'
			: shardsReported === expectedShards && live.length > 0 && exhausted === live.length ? 'complete' : 'partial';
		const endedAt = rows.reduce((last, row) => row.endedAt > last ? row.endedAt : last, first.endedAt);
		return { key, runId: first.runId, attempt: first.attempt, endedAt, state, reports: rows,
			shardStates, shardsReported, exhausted, live: live.length, failed, deferred, limit, recovered };
	}).sort((a, b) => b.endedAt.localeCompare(a.endedAt) || b.runId.localeCompare(a.runId) || b.attempt - a.attempt);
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

		const attempts = attemptsOf(reports, expectedShards);
		const shardsReported = attempts.reduce((sum, attempt) => sum + attempt.shardsReported, 0);
		const expectedReports = Math.max(1, attempts.length) * expectedShards;
		const shardStates: readonly GardenerShardState[] = !unavailable && !outside && attempts.length > 0
			? attempts[0].shardStates
			: Array.from({ length: expectedShards }, () => unavailable ? 'unavailable' : outside ? 'outside' : 'missing');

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
			detail = `${shardsReported}/${expectedReports} shards, ${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} failed`;
			readableDays += 1;
			alertDays += 1;
		} else if (attempts.length > 0 && attempts.every((attempt) => attempt.state === 'complete')) {
			state = 'complete';
			tone = 'good';
			word = 'Completed';
			const recNote = recovered.length > 0 ? `, ${recovered.length} recovered` : '';
			detail = `${shardsReported}/${expectedReports} shards, all tasks finished${recNote}`;
			readableDays += 1;
			cleanDays += 1;
		} else {
			state = 'partial';
			tone = 'warn';
			word = 'Partial';
			const reasons: string[] = [];
			if (shardsReported < expectedReports) reasons.push(`${shardsReported}/${expectedReports} shards`);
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
			runs: attempts.length, attempts,
			shardsReported, expectedShards, expectedReports, shardStates,
			live: liveTasks.length, exhausted, dry: dryTasks.length,
			failed: failed.length, deferred: deferred.length, limit: limit.length, recovered: recovered.length
		};
		return { reports, failed, deferred, limit, recovered, summary };
	});

	const shardRow = {
		name: `Daily shards (0..${expectedShards - 1})`,
		help: GARDENER_HELP_COPY.shards,
		columns: tracks.map(({ summary }) => ({
			cap: summary.state,
			segments: [...summary.shardStates]
		}))
	};

	const dailyLane = {
		name: 'Daily',
		help: GARDENER_HELP_COPY.cleanRuns,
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
			values: tracks.map(({ summary }) => summary.unavailable ? null : `${summary.shardsReported} / ${summary.expectedReports}`),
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

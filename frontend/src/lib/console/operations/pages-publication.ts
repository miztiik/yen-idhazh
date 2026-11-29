/** Place recorded Pages publication runs onto UTC days as dense status blocks. */

import type { BlockPattern, StatusBlockDay, StatusBlockItem } from '../../charts/d3/statusBlocks';
import { readoutOf, type Readout, type ReadoutLine } from '../../charts/readout';
import { isDay, type Row } from '../../data/slice-shapes';
import { clockUtc, longDate } from '../../format';

export const PAGES_OUTCOMES = [
	'deployed', 'skipped_by_decide', 'ignored_trigger', 'cancelled',
	'decide_failed', 'build_failed', 'deploy_failed', 'other'
] as const;

export type PagesOutcome = typeof PAGES_OUTCOMES[number];
export type PagesBucket = 'deployed' | 'skipped' | 'cancelled' | 'failed';

export interface PagesRunRecord {
	readonly id: string;
	readonly date: string;
	readonly recordedAt: string;
	readonly trigger: string;
	readonly outcome: PagesOutcome;
	readonly bucket: PagesBucket;
	readonly reason: string;
}

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/;

const OUTCOME_LABEL: Record<PagesOutcome, string> = {
	deployed: 'Deployed',
	skipped_by_decide: 'Skipped (gate)',
	ignored_trigger: 'Ignored trigger',
	cancelled: 'Cancelled',
	decide_failed: 'Decide failed',
	build_failed: 'Build failed',
	deploy_failed: 'Deploy failed',
	other: 'Other failure'
};

const REASON_LABEL: Record<string, string> = {
	manual_dispatch: 'manual dispatch',
	non_default_branch: 'non-default branch',
	ci_blocked: 'push CI pending or failed',
	same_as_deployed: 'code matches deployed',
	ci_not_verified: 'no verified CI',
	ci_verified_data_only: 'CI verified (data/docs only)',
	code_differs_from_ci: 'code differs from verified CI',
	unsupported_event: 'unsupported trigger',
	not_evaluated: 'gate not run',
	other: 'other'
};

const BUCKET_STYLE: Record<PagesBucket, { fill: string; pattern: BlockPattern }> = {
	deployed: { fill: 'var(--operation-written)', pattern: 'solid' },
	skipped: { fill: 'var(--chart-axis)', pattern: 'outline' },
	cancelled: { fill: 'var(--operation-deferred)', pattern: 'stripe-vertical' },
	failed: { fill: 'var(--operation-failed)', pattern: 'stripe-diagonal' }
};

function bucketOf(outcome: PagesOutcome): PagesBucket {
	if (outcome === 'deployed') return 'deployed';
	if (outcome === 'skipped_by_decide' || outcome === 'ignored_trigger') return 'skipped';
	if (outcome === 'cancelled') return 'cancelled';
	return 'failed';
}

export function pagesOutcomeLabel(outcome: PagesOutcome): string {
	return OUTCOME_LABEL[outcome];
}

export function pagesReasonLabel(reason: string): string {
	return REASON_LABEL[reason] ?? reason.replaceAll('_', ' ');
}

/** Validate raw Pages publication rows and group them chronologically by UTC day. */
export function parsePagesRuns(rows: readonly Row[]) {
	const byDay = new Map<string, PagesRunRecord[]>();
	let ignored = 0;
	for (const row of rows) {
		const { date, workflow_run_id: runId, workflow_run_attempt: attempt, recorded_at_utc: recordedAt } = row;
		const outcome = PAGES_OUTCOMES.find((value) => value === row.outcome);
		if (
			!isDay(date) ||
			typeof runId !== 'number' || !Number.isSafeInteger(runId) || runId < 1 ||
			typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1 ||
			typeof recordedAt !== 'string' || !UTC_INSTANT.test(recordedAt) || !isDay(recordedAt.slice(0, 10)) ||
			outcome === undefined
		) {
			ignored += 1;
			continue;
		}
		const day = recordedAt.slice(0, 10);
		const trigger = typeof row.trigger_event === 'string' ? row.trigger_event : 'other';
		const reason = typeof row.decision_reason === 'string' ? row.decision_reason : 'other';
		const bucket = bucketOf(outcome);
		const list = byDay.get(day) ?? [];
		list.push({ id: `${runId}-${attempt}`, date: day, recordedAt, trigger, outcome, bucket, reason });
		byDay.set(day, list);
	}
	for (const list of byDay.values()) {
		list.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
	}
	return { byDay, ignored };
}

/** Build `StatusBlocks` days, window totals, and shared readout for Pages publication. */
export function pagesActivity(
	byDay: ReadonlyMap<string, readonly PagesRunRecord[]>,
	calendar: readonly string[],
	lostDays: readonly string[],
	hovered: StatusBlockItem | null = null
) {
	const lost = new Set(lostDays);
	let deployed = 0;
	let skipped = 0;
	let cancelled = 0;
	let failed = 0;
	let latestDeploy: PagesRunRecord | null = null;

	const dayTotals = calendar.map((day) => {
		const runs = byDay.get(day) ?? [];
		const counts = { deployed: 0, skipped: 0, cancelled: 0, failed: 0 };
		const failureStages = new Map<string, number>();
		let dayLatestDeploy: PagesRunRecord | null = null;
		for (const run of runs) {
			counts[run.bucket] += 1;
			if (run.bucket === 'deployed') {
				dayLatestDeploy = run;
				if (latestDeploy === null || run.recordedAt > latestDeploy.recordedAt) latestDeploy = run;
			}
			if (run.bucket === 'failed') {
				const stage = OUTCOME_LABEL[run.outcome];
				failureStages.set(stage, (failureStages.get(stage) ?? 0) + 1);
			}
		}
		deployed += counts.deployed;
		skipped += counts.skipped;
		cancelled += counts.cancelled;
		failed += counts.failed;
		return { day, runs, counts, failureStages, dayLatestDeploy };
	});

	const days: StatusBlockDay[] = dayTotals.map(({ day, runs }) => ({
		date: day,
		unavailable: lost.has(day),
		items: runs.map((run): StatusBlockItem => {
			const style = BUCKET_STYLE[run.bucket];
			const reasonSuffix = run.bucket === 'skipped' ? ` - ${pagesReasonLabel(run.reason)}` : '';
			return {
				id: run.id,
				tone: run.bucket,
				fill: style.fill,
				pattern: style.pattern,
				label: `${clockUtc(run.recordedAt)} - ${OUTCOME_LABEL[run.outcome]}`,
				detail: `${clockUtc(run.recordedAt)} - ${OUTCOME_LABEL[run.outcome]}${reasonSuffix} (${run.trigger.replaceAll('_', ' ')})`
			};
		})
	}));

	const readout: Readout = readoutOf({
		type: 'statusBlocks',
		columns: calendar.map((date) => `${longDate(date)} UTC`),
		series: [
			{
				label: 'Runs', swatch: null,
				values: dayTotals.map(({ day, runs }) => lost.has(day) ? null : runs.length),
				format: String
			},
			{
				label: 'Deployed', swatch: 'var(--operation-written)',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.deployed),
				format: String
			},
			{
				label: 'Skipped', swatch: 'var(--chart-axis)', swatchStyle: 'outline',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.skipped),
				format: String
			},
			{
				label: 'Cancelled', swatch: 'var(--operation-deferred)',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.cancelled),
				format: String
			},
			{
				label: 'Failed', swatch: 'var(--operation-failed)',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.failed),
				format: String
			}
		],
		events: {
			lines: dayTotals.map(({ day, runs, counts, failureStages, dayLatestDeploy }): ReadoutLine[] => {
				if (lost.has(day) || runs.length === 0) return [];
				const lines: ReadoutLine[] = [];
				if (hovered !== null && runs.some((run) => run.id === hovered.id)) {
					lines.push({ label: 'Selected run', value: hovered.detail, swatch: hovered.fill });
				}
				if (counts.failed > 0) {
					const stages = [...failureStages.entries()].map(([name, n]) => `${n} ${name.toLowerCase()}`).join(', ');
					lines.push({ label: 'Failures', value: stages, swatch: 'var(--operation-failed)' });
				} else if (dayLatestDeploy !== null) {
					lines.push({
						label: 'Latest deploy',
						value: `${clockUtc(dayLatestDeploy.recordedAt)} (${dayLatestDeploy.trigger.replaceAll('_', ' ')})`,
						swatch: 'var(--operation-written)'
					});
				} else if (counts.cancelled > 0) {
					lines.push({ label: 'Activity', value: `${counts.cancelled} cancelled, ${counts.skipped} skipped`, swatch: null });
				} else {
					lines.push({
						label: 'Activity',
						value: counts.skipped === 1 ? '1 check skipped' : `All ${counts.skipped} checks skipped`,
						swatch: null
					});
				}
				return lines;
			}),
			none: 'No runs recorded'
		},
		notMeasured: 'No runs recorded',
		notMeasuredAt: calendar.map((day) => lost.has(day) ? 'Evidence unavailable' : null),
		resting: 'last'
	});

	return {
		days,
		readout,
		latestDeploy: latestDeploy as PagesRunRecord | null,
		totals: { total: deployed + skipped + cancelled + failed, deployed, skipped, cancelled, failed },
		hasUnavailable: dayTotals.some(({ day }) => lost.has(day))
	};
}

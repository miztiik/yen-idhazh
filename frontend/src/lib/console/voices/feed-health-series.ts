/** Count what every feed did in each run or day, as a stack of the feeds that did not deliver. */
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ChartToken } from '../../charts/theme';
import { answered, failing, settled, type FeedEvent } from '../../feed-health';
import { dayMonth } from '../../format';
import { compareRuns } from '../queries/shared';
import type { SlotData, TrendDefinition, TrendSlot } from './classification-series';

export type FeedOutcome = 'failed' | 'empty' | 'refused' | 'skipped' | 'healthy';

/** Worst first: a feed that failed in one read of a day counts as failed for that day. */
const WORST_FIRST: readonly FeedOutcome[] = ['failed', 'empty', 'refused', 'skipped', 'healthy'];

export interface FeedHealthSlot extends TrendSlot {
	/** Feeds by what they did in this column; `total` is their sum. */
	outcomes: Readonly<Record<FeedOutcome, number>>;
}

/** What one read of a feed amounted to, by the same rules the feed record's quarantine uses. */
export function feedOutcome(read: FeedEvent): FeedOutcome {
	if (answered(read)) return 'healthy';
	if (failing(read)) return read.outcome === 'ok' ? 'empty' : 'failed';
	return read.outcome === 'robots_denied' ? 'refused' : 'skipped';
}

function column(reads: readonly FeedEvent[], day: string, run: number | null): FeedHealthSlot {
	const worst = new Map<string, FeedOutcome>();
	for (const read of reads) {
		const next = feedOutcome(read);
		const held = worst.get(read.feedId);
		if (held === undefined || WORST_FIRST.indexOf(next) < WORST_FIRST.indexOf(held)) worst.set(read.feedId, next);
	}
	const outcomes = { failed: 0, empty: 0, refused: 0, skipped: 0, healthy: 0 };
	for (const outcome of worst.values()) outcomes[outcome] += 1;
	return {
		day,
		key: run === null ? day : `${day}-run-${run}`,
		label: `${dayMonth(day)}${run === null ? '' : `, run ${run}`}`,
		run,
		total: worst.size,
		outcomes
	};
}

/** One column per UTC day and one per run inside it, from one settled result per feed per run. */
export function feedHealthData(reads: readonly FeedEvent[]): SlotData<FeedHealthSlot> {
	const byRun = new Map<string, FeedEvent[]>();
	// A read with no run or day cannot be placed in any column.
	for (const read of settled(reads.filter(({ runId, date }) => runId !== '' && date !== ''))) {
		const held = byRun.get(read.runId);
		if (held) held.push(read);
		else byRun.set(read.runId, [read]);
	}
	const byDay = new Map<string, string[]>();
	for (const runId of [...byRun.keys()].sort(compareRuns)) {
		const day = byRun.get(runId)![0]!.date;
		const held = byDay.get(day);
		if (held) held.push(runId);
		else byDay.set(day, [runId]);
	}
	return {
		days: [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, runIds]) => ({
			date,
			day: column(runIds.flatMap((runId) => byRun.get(runId)!), date, null),
			runs: runIds.map((runId, index) => column(byRun.get(runId)!, date, index + 1))
		}))
	};
}

const FAILURE_SERIES: readonly { outcome: 'failed' | 'empty'; label: string; token: ChartToken }[] = [
	{ outcome: 'failed', label: 'Failed', token: '--chart-run-failed' },
	{ outcome: 'empty', label: 'Answered with nothing', token: '--chart-run-warning' }
];

/** Feeds failing, largest group at the bottom. Delivering, refused and rested feeds are the share left out, as the feed record's own rules count them. */
export function feedHealthTrend(slots: readonly FeedHealthSlot[]): TrendDefinition {
	const series: SeriesInput[] = FAILURE_SERIES.map(({ outcome, label, token }) => ({
		label,
		token,
		points: slots.map((slot) => ({
			date: slot.day,
			...(slot.run === null ? {} : { key: slot.key }),
			value: slot.total === 0 ? null : slot.outcomes[outcome]
		}))
	}));
	return {
		id: 'feed-health',
		label: 'Feeds failing',
		note: 'Each feed counts once per column, by the worst thing it did. Failed and answered with nothing are drawn. Feeds that delivered, were refused by robots.txt or were rested are not failing, so they are the Not failing share in the reading below the chart.',
		mode: 'stacked',
		stackOrder: 'descending',
		scale: 'count',
		series,
		excludedLabel: 'Not failing',
		excluded: slots.map((slot) => {
			const count = slot.total - slot.outcomes.failed - slot.outcomes.empty;
			return { key: slot.key, count, share: slot.total === 0 ? 0 : count / slot.total };
		})
	};
}

/** Feeds failing per UTC day, the headline a reader compares against the day before. */
export function failingPerDay(days: readonly FeedHealthSlot[]): readonly { day: string; value: number | null }[] {
	return days.map((slot) => ({
		day: slot.day,
		value: slot.total === 0 ? null : slot.outcomes.failed + slot.outcomes.empty
	}));
}

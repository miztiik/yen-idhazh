/** Place verified coarse Monthly and Yearly pack milestones by their UTC write date. */
import { daysInWindow, type TimeWindow } from '../../charts/viewport';
import type { Period } from '../../data/compact-index';
import type { CompactWriteTrack } from '../../data/compact-file-writes';
import type { CompactWrite } from '../../data/compact-write-footer';
import { clockUtc, longDate, MONTHS } from '../../format';
import type { Answer } from '../voices/record';

export const COARSE_PERIODS = ['monthly', 'yearly'] as const satisfies readonly Period[];
export const PERIOD_LABEL: Record<Period, string> = {
	daily: 'Daily packs', monthly: 'Monthly', yearly: 'Yearly'
};
const COARSE_HELP: Record<(typeof COARSE_PERIODS)[number], string> = {
	monthly: 'Marks UTC days when closed calendar months were absorbed into monthly Parquet packs.',
	yearly: 'Marks UTC days when a finished year was absorbed into yearly Parquet packs.'
};
type Tracks = Partial<Record<Period, CompactWriteTrack>>;

export function writeInstant(value: CompactWrite) { return new Date(value.writtenAt).toISOString(); }
export function utcTime(stamp: string) { return `${longDate(stamp.slice(0, 10))} ${clockUtc(stamp)}`; }
export function periodLabel(period: Period, stamp: string): string {
	if (period === 'daily') return longDate(stamp);
	if (period === 'yearly') return stamp;
	return `${MONTHS[Number(stamp.slice(5)) - 1]} ${stamp.slice(0, 4)}`;
}

const byNewest = (a: CompactWrite, b: CompactWrite) =>
	b.writtenAt - a.writtenAt || a.ledger.localeCompare(b.ledger) || a.covers.localeCompare(b.covers);

function groupWrites(writes: readonly CompactWrite[], lead: CompactWrite | null): CompactWrite[] {
	if (lead === null) return [];
	return writes.filter((write) =>
		write.period === lead.period && write.job === lead.job && write.runId === lead.runId &&
		write.attempt === lead.attempt && write.covers === lead.covers);
}

export function compactActivity(tracks: Tracks, window: TimeWindow, _requestedDays?: number) {
	const calendar = daysInWindow(window);
	const allCoarseWrites = COARSE_PERIODS.flatMap((period) => tracks[period]?.writes ?? []).sort(byNewest);
	const writes = allCoarseWrites.filter((write) => {
		const day = writeInstant(write).slice(0, 10);
		return day >= window.start && day <= window.end;
	});
	const monthly = writes.find((write) => write.period === 'monthly') ?? null;
	const monthlyGroup = groupWrites(writes, monthly);
	const latestMonthly = allCoarseWrites.find((write) => write.period === 'monthly') ?? null;
	const latestMonthlyGroup = groupWrites(allCoarseWrites, latestMonthly);
	const yearly = writes.find((write) => write.period === 'yearly') ?? null;
	const yearlyGroup = groupWrites(writes, yearly);
	const latestYearly = allCoarseWrites.find((write) => write.period === 'yearly') ?? null;
	const latestYearlyGroup = groupWrites(allCoarseWrites, latestYearly);

	const byDay = new Map<string, CompactWrite[]>();
	for (const write of writes) {
		const day = writeInstant(write).slice(0, 10);
		const onDay = byDay.get(day) ?? [];
		onDay.push(write);
		byDay.set(day, onDay);
	}

	return {
		monthly, monthlyGroup, latestMonthly, latestMonthlyGroup,
		yearly, yearlyGroup, latestYearly, latestYearlyGroup,
		calendar, byDay, latest: writes[0] ?? null,
		lanes: COARSE_PERIODS.map((period) => {
			const track = tracks[period];
			const found = (day: string) => (byDay.get(day) ?? []).filter((write) => write.period === period);
			const cells = calendar.map((date) => {
				const written = found(date);
				const incomplete = track === undefined || track.omitted || track.issues.length > 0;
				const undated = (track?.undated ?? 0) > 0;
				const state = written.length > 0 ? 'complete' : incomplete ? 'unavailable' : undated ? 'unreported' : 'checked';
				const text = written.length > 0 ? `${written.length} ${written.length === 1 ? 'pack' : 'packs'} written`
					: track === undefined ? 'Checking packs'
					: track.omitted ? 'Read limit'
					: incomplete ? 'Incomplete check'
					: undated ? 'Some packs have no recorded write date' : 'No write in window';
				return {
					state, text, draw: written.length > 0
				} as const;
			});
			return {
				name: PERIOD_LABEL[period],
				help: COARSE_HELP[period],
				dividerBelow: period === 'yearly',
				cells
			};
		})
	};
}

export function gardenerWait(tracks: Tracks, reports: Answer, activity: ReturnType<typeof compactActivity> | null) {
	const parts: string[] = [];
	for (const period of COARSE_PERIODS) {
		if (tracks[period] === undefined) parts.push(`${period} pack check`);
	}
	if (reports === 'pending') parts.push('task reports');
	const usableReports = reports !== 'pending' && (reports.state === 'ok' || reports.state === 'quiet');
	const usablePack = activity?.lanes.some(({ cells }) =>
		cells.some(({ draw, state }) => draw && state === 'complete')) ?? false;
	return { parts, reserve: parts.length > 0 && !usableReports && !usablePack };
}

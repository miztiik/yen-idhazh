/** Place verified compact writes by their UTC write date, not the period they cover. */
import { daysInWindow, type TimeWindow } from '../../charts/viewport';
import { COMPACT_PERIODS, type Period } from '../../data/compact-index';
import type { CompactWriteTrack } from '../../data/compact-file-writes';
import type { CompactWrite } from '../../data/compact-write-footer';
import { clockUtc, longDate, MONTHS } from '../../format';
import type { Answer } from '../voices/record';

export const PERIOD_LABEL: Record<Period, string> = {
	daily: 'Daily packs', monthly: 'Monthly packs', yearly: 'Yearly packs'
};
type Tracks = Partial<Record<Period, CompactWriteTrack>>;

export function writeInstant(value: CompactWrite) { return new Date(value.writtenAt).toISOString(); }
export function utcTime(stamp: string) { return `${longDate(stamp.slice(0, 10))} ${clockUtc(stamp)}`; }
export function periodLabel(period: Period, stamp: string): string {
	if (period === 'daily') return longDate(stamp);
	if (period === 'yearly') return stamp;
	return `${MONTHS[Number(stamp.slice(5)) - 1]} ${stamp.slice(0, 4)}`;
}

export function compactActivity(tracks: Tracks, window: TimeWindow, requestedDays: number) {
	const byNewest = (a: CompactWrite, b: CompactWrite) =>
		b.writtenAt - a.writtenAt || a.ledger.localeCompare(b.ledger) || a.covers.localeCompare(b.covers);
	const calendar = daysInWindow(window);
	const writes = COMPACT_PERIODS.flatMap((period) => tracks[period]?.writes ?? [])
		.filter((write) => {
			const day = writeInstant(write).slice(0, 10);
			return day >= window.start && day <= window.end;
		}).sort(byNewest);
	const monthly = writes.find((write) => write.period === 'monthly') ?? null;
	const monthlyGroup = monthly === null ? [] : writes.filter((write) =>
		write.period === 'monthly' && write.job === monthly.job && write.runId === monthly.runId &&
		write.attempt === monthly.attempt && write.covers === monthly.covers);
	const byDay = new Map<string, CompactWrite[]>();
	for (const write of writes) {
		const day = writeInstant(write).slice(0, 10);
		const onDay = byDay.get(day) ?? [];
		onDay.push(write);
		byDay.set(day, onDay);
	}

	return {
		monthly, monthlyGroup, calendar, byDay, latest: writes[0] ?? null,
		lanes: COMPACT_PERIODS.map((period) => {
			const track = tracks[period];
			const found = (day: string) => (byDay.get(day) ?? []).filter((write) => write.period === period);
			const cells = calendar.map((date) => {
				const written = found(date);
				const narrowed = period === 'daily' && track !== undefined && track.days < requestedDays;
				const incomplete = track === undefined || track.omitted || track.issues.length > 0 || narrowed;
				const undated = (track?.undated ?? 0) > 0;
				const state = written.length > 0 ? 'written' : incomplete ? 'unavailable' : undated ? 'unreported' : 'checked';
				const text = written.length > 0 ? `${written.length} ${written.length === 1 ? 'pack' : 'packs'} written`
					: track === undefined ? 'Checking packs'
					: track.omitted || narrowed ? 'Read limit'
					: incomplete ? 'Incomplete check'
					: undated ? 'Some packs have no recorded write date' : 'No write found';
				return {
					state, text, draw: written.length > 0 || (period === 'daily' && track !== undefined && (incomplete || !undated))
				} as const;
			});
			return { name: PERIOD_LABEL[period], cells };
		})
	};
}

export function gardenerWait(tracks: Tracks, reports: Answer, activity: ReturnType<typeof compactActivity> | null) {
	const parts = COMPACT_PERIODS.filter((period) => tracks[period] === undefined).map((period) => `${period} pack check`);
	if (reports === 'pending') parts.push('task reports');
	const usableReports = reports !== 'pending' && (reports.state === 'ok' || reports.state === 'quiet');
	const usablePack = activity?.lanes.some(({ cells }) =>
		cells.some(({ draw, state }) => draw && (state === 'written' || state === 'checked'))) ?? false;
	return { parts, reserve: parts.length > 0 && !usableReports && !usablePack };
}

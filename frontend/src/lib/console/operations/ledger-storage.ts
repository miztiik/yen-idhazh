/** How big is each ledger's compact data on each UTC day, and what grew fastest? */
import type { LedgerCatalog } from '../../data/ledger-catalog';
import type { TaskReport } from './gardener-reports';

export interface LedgerStorageRules {
	readonly behindAfterDays: number;
	readonly growthMinBytes: number;
	readonly topShown: number;
	readonly stackSeries: number;
	readonly deviationSd: number;
	readonly deviationMinChanges: number;
}

export type LedgerView = 'growth' | 'size';

export interface TrackedLedger {
	readonly task: string;
	readonly ledger: string;
	readonly label: string;
}

export interface LedgerSeries {
	readonly task: string;
	readonly label: string;
	/** One reading a calendar day, null where the Gardener recorded none. */
	readonly bytes: readonly (number | null)[];
}

export interface Growth {
	readonly firstDay: string;
	readonly lastDay: string;
	readonly first: number;
	readonly last: number;
	readonly pct: number | null;
}

export interface GrowthRow extends LedgerSeries {
	readonly growth: Growth;
}

const COMPACTION_PREFIX = 'compact-';
// Test runs keep copies of a few ledgers. They are not ledgers of their own, so they share one row.
const TRIAL_PREFIX = `${COMPACTION_PREFIX}trial-`;

export function trackedLedgers(catalog: LedgerCatalog): TrackedLedger[] {
	return catalog.entries
		.filter((entry) => entry.grain === 'raw-and-compact')
		.map((entry) => ({ task: `${COMPACTION_PREFIX}${entry.prefix.replaceAll('/', '-')}`, ledger: entry.name, label: entry.prefix }));
}

/** One day's sum over the series that have reported by then; unread where one of them has no reading that day. */
function sumReported(parts: readonly LedgerSeries[], calendar: readonly string[]): (number | null)[] {
	const reported = new Set<LedgerSeries>();
	return calendar.map((_, at) => {
		for (const part of parts) if (part.bytes[at] !== null) reported.add(part);
		const values = [...reported].map((part) => part.bytes[at] ?? null);
		return values.length === 0 || values.includes(null) ? null : values.reduce<number>((sum, value) => sum + value!, 0);
	});
}

/** The newest recorded size wins when one day holds several attempts. */
export function ledgerSeries(
	calendar: readonly string[],
	byDay: ReadonlyMap<string, readonly TaskReport[]>,
	ledgers: readonly TrackedLedger[]
): LedgerSeries[] {
	const labels = new Map(ledgers.map(({ task, label }) => [task, label]));
	const found = new Map<string, (TaskReport | null)[]>();
	calendar.forEach((day, at) => {
		for (const report of byDay.get(day) ?? []) {
			if (!report.task.startsWith(COMPACTION_PREFIX) || report.storedBytes === null) continue;
			const held = found.get(report.task) ?? calendar.map(() => null);
			const prior = held[at];
			if (prior === null || report.endedAt >= prior.endedAt) held[at] = report;
			found.set(report.task, held);
		}
	});
	const rows = [...found].map(([task, reports]) => ({
		task,
		label: labels.get(task) ?? task.slice(COMPACTION_PREFIX.length),
		bytes: reports.map((report) => report?.storedBytes ?? null)
	}));
	const tests = rows.filter(({ task }) => task.startsWith(TRIAL_PREFIX));
	const folded = tests.length === 0 ? rows : [
		...rows.filter(({ task }) => !task.startsWith(TRIAL_PREFIX)),
		{ task: TRIAL_PREFIX, label: 'test runs', bytes: sumReported(tests, calendar) }
	];
	return folded.sort((a, b) => a.label.localeCompare(b.label));
}

/** How many ledgers a list holds; the test-run row sits beside them and is never counted as one. */
export function countLedgers(rows: readonly { readonly task?: string }[]): { ledgers: number; andTests: string } {
	const tests = rows.some(({ task }) => task === TRIAL_PREFIX);
	return { ledgers: rows.length - Number(tests), andTests: tests ? ' and test runs' : '' };
}

/** A percent change as a reader's figure: whole numbers, and never a rounded-away movement. */
export function percentChange(pct: number): string {
	if (pct !== 0 && Math.abs(pct) < 0.5) return pct > 0 ? '+<1%' : '-<1%';
	return `${pct > 0 ? '+' : ''}${Math.round(pct)}%`;
}

export function growthOf(series: LedgerSeries, calendar: readonly string[]): Growth | null {
	const read = series.bytes.flatMap((value, at) => value === null ? [] : [{ value, day: calendar[at]! }]);
	const first = read[0];
	const last = read.at(-1);
	if (first === undefined || last === undefined) return null;
	return {
		firstDay: first.day, lastDay: last.day, first: first.value, last: last.value,
		pct: read.length < 2 || first.value === 0 ? null : ((last.value - first.value) / first.value) * 100
	};
}

export function growthRows(all: readonly LedgerSeries[], calendar: readonly string[]): GrowthRow[] {
	return all.flatMap((series) => {
		const growth = growthOf(series, calendar);
		return growth === null ? [] : [{ ...series, growth }];
	}).sort((a, b) => (b.growth.pct ?? -Infinity) - (a.growth.pct ?? -Infinity) || b.growth.last - a.growth.last);
}

/** The rows one view ranks, each with the size of its bar. The growth top leaves out tiny and unchanged ledgers. */
export function ledgersForView(
	rows: readonly GrowthRow[],
	view: LedgerView,
	rules: LedgerStorageRules,
	all: boolean
): { row: GrowthRow; magnitude: number }[] {
	const eligible = view === 'growth' && !all
		? rows.filter(({ growth }) => growth.pct !== null && growth.pct > 0 && growth.last >= rules.growthMinBytes)
		: rows;
	return eligible.map((row) => ({ row, magnitude: view === 'size' ? row.growth.last : Math.max(0, row.growth.pct ?? 0) }));
}

/** A day is partial when a ledger seen earlier in the window has no reading, so its total is not the whole. */
export function storageTotals(all: readonly LedgerSeries[], calendar: readonly string[]) {
	const seen = new Set<string>();
	return calendar.map((day, at) => {
		let total: number | null = null;
		for (const series of all) {
			const value = series.bytes[at] ?? null;
			if (value !== null) {
				total = (total ?? 0) + value;
				seen.add(series.task);
			}
		}
		const partial = total !== null && all.some((series) => seen.has(series.task) && series.bytes[at] === null);
		return { day, value: total, partial };
	});
}

/** Largest newest reading first, ties by name. */
export function largestFirst(all: readonly LedgerSeries[], calendar: readonly string[]): LedgerSeries[] {
	const newest = (series: LedgerSeries) => growthOf(series, calendar)?.last ?? 0;
	return [...all].sort((a, b) => newest(b) - newest(a) || a.label.localeCompare(b.label));
}

/** The largest ledgers keep their own layer; the rest share one, marked `rest`. */
export function stackLayers(all: readonly LedgerSeries[], calendar: readonly string[], rules: LedgerStorageRules) {
	const ranked = largestFirst(all, calendar);
	const own = ranked.slice(0, rules.stackSeries);
	const rest = ranked.slice(rules.stackSeries);
	const layers = own.map(({ label, bytes }) => ({ label, bytes, rest: false }));
	if (rest.length > 0) {
		const { ledgers, andTests } = countLedgers(rest);
		layers.push({
			label: `Other (${ledgers}${andTests})`,
			bytes: calendar.map((_, at) => rest.reduce<number | null>((sum, series) => {
				const value = series.bytes[at] ?? null;
				return value === null ? sum : (sum ?? 0) + value;
			}, null)),
			rest: true
		});
	}
	return layers;
}

/** What percent of each day's total the ledgers with their own layer hold; none where one of them has no reading. */
export function namedShare(
	layers: ReturnType<typeof stackLayers>,
	totals: ReturnType<typeof storageTotals>
) {
	const named = layers.filter((layer) => !layer.rest);
	return totals.map(({ day, value }, at) => ({
		day,
		value: !value || named.some((layer) => layer.bytes[at] === null) ? null
			: (named.reduce((sum, layer) => sum + layer.bytes[at]!, 0) / value) * 100
	}));
}

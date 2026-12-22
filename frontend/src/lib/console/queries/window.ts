/** Which days does a panel ask, and which one answer does this page keep? */
import type {
	DateStamp, LedgerName, LedgerReach, Predicate, SliceOptions, SliceResult
} from '../../data/ledger';
import { isDay, partialCoverage } from '../../data/slice-shapes';
import { readSession } from '../../data/read-session';

export interface PanelQuery {
	readonly name: string;
	readonly ledger: LedgerName;
	readonly columns: readonly string[];
	readonly where?: readonly Predicate[];
	readonly span: 'window' | 'newest-day' | 'widest';
	/** Read the preceding filed day for charts keyed on actual completion UTC. */
	readonly previousFiledDay?: boolean;
	/** Member queries combined into this explicit-column union scan, for selective retry invalidation. */
	readonly coalescedFrom?: readonly PanelQuery[];
}

export interface RouteReach {
	readonly through: DateStamp | null;
	readonly ledgers: Readonly<Partial<Record<LedgerName, LedgerReach>>>;
}

export interface Range {
	readonly from: DateStamp;
	readonly to: DateStamp;
	readonly days: number;
	readonly asked: number;
	readonly readFrom?: DateStamp;
}

/** UTC milliseconds in one day; a calendar unit, not a tunable. */
const DAY_MS = 86_400_000;

function positiveDays(days: number, name: string): void {
	if (!Number.isSafeInteger(days) || days <= 0) {
		throw new Error(`${name} must be a positive whole number of UTC days`);
	}
}

function dayMillis(day: DateStamp, name: string): number {
	if (!isDay(day)) throw new Error(`${name} is not a YYYY-MM-DD UTC day: ${day}`);
	return Date.parse(`${day}T00:00:00Z`);
}

export function windowRange(asked: number, through: DateStamp, first: DateStamp): Range {
	positiveDays(asked, 'asked');
	const to = dayMillis(through, 'through');
	const began = dayMillis(first, 'first');
	if (began > to) throw new Error(`first ${first} comes after through ${through}`);
	const from = Math.max(began, to - (asked - 1) * DAY_MS);
	if (!Number.isFinite(new Date(from).getTime())) {
		throw new Error(`asked ${asked} reaches outside the UTC calendar`);
	}
	const fromDay = new Date(from).toISOString().slice(0, 10);
	if (!isDay(fromDay)) throw new Error(`asked ${asked} reaches outside the YYYY-MM-DD UTC calendar`);
	return { from: fromDay, to: through, days: (to - from) / DAY_MS + 1, asked };
}

/** Presets arrive from the route's console value, never a second config reader. */
export function rangeFor(
	query: PanelQuery, preset: number, reach: RouteReach, windowPresets: readonly number[]
): Range | LedgerReach {
	positiveDays(preset, 'preset');
	const ledger = reach.ledgers[query.ledger];
	if (ledger === undefined) throw new Error(`${query.name}: route reach names no ${query.ledger}`);
	if (ledger.state !== 'ok') return ledger;
	if (reach.through === null) throw new Error(`${query.name}: an ok ledger needs route through`);
	// A ledger that began after the common end has no day in this route's window.
	if (ledger.first > reach.through) return { state: 'quiet' };
	if (query.span === 'newest-day') return windowRange(1, reach.through, ledger.first);
	if (query.span === 'window') {
		const range = windowRange(preset, reach.through, ledger.first);
		if (!query.previousFiledDay || range.from === ledger.first) return range;
		return { ...range, readFrom: new Date(dayMillis(range.from, 'from') - DAY_MS).toISOString().slice(0, 10) };
	}
	if (windowPresets.length === 0) throw new Error(`${query.name}: window_presets names no preset`);
	for (const days of windowPresets) positiveDays(days, `${query.name}: window_presets`);
	return windowRange(Math.max(...windowPresets), reach.through, ledger.first);
}

/** The real browser door, or its disk twin in a correctness test. */
export interface PanelDoor {
	readonly currentSession?: (ledger: LedgerName) => symbol;
	readonly reach: (ledger: LedgerName) => Promise<LedgerReach>;
	readonly rows: (ledger: LedgerName, options: SliceOptions) => Promise<SliceResult>;
}

export interface QueryWindow {
	routeReach(ledgers: readonly LedgerName[]): Promise<RouteReach>;
	sliceOnce(query: PanelQuery, range: Range, refresh?: boolean): Promise<SliceResult>;
	heldSlice(query: PanelQuery, range: Range): SliceResult | null;
	/** Forget selected answers before retry; the door retries failed fetches itself. */
	retryAsks(queries?: readonly PanelQuery[]): void;
}

interface HeldSlice {
	promise: Promise<SliceResult>;
	answer: SliceResult | null;
}

/** Keep a bounded set of recent windows per declared query for this read session. */
export function createQueryWindow(door: PanelDoor, rangeLimit = 1): QueryWindow {
	positiveDays(rangeLimit, 'rangeLimit');
	const held = new Map<string, { session: symbol | undefined; windows: Map<string, HeldSlice>; members: readonly string[] }>();
	const identity = (query: PanelQuery) => JSON.stringify([query.name, query.ledger, query.columns, query.where ?? []]);
	const sliceKey = (range: Range) => JSON.stringify([range.readFrom ?? range.from, range.to]);
	function keptWindows(query: PanelQuery, key: string) {
		const entry = held.get(key);
		return entry?.session === door.currentSession?.(query.ledger) ? entry?.windows : undefined;
	}
	function reuse(windows: Map<string, HeldSlice>, key: string, value: HeldSlice) {
		windows.delete(key);
		windows.set(key, value);
	}
	return {
		async routeReach(ledgers) {
			const entries = await Promise.all([...new Set(ledgers)].map(async (ledger) =>
				[ledger, await door.reach(ledger)] as const));
			const days = entries.flatMap(([, reach]) => reach.state === 'ok' ? [reach.through] : []);
			return { through: days.sort()[0] ?? null, ledgers: Object.fromEntries(entries) };
		},
		heldSlice(query, range) {
			const windows = keptWindows(query, identity(query));
			const key = sliceKey(range);
			const entry = windows?.get(key);
			if (windows === undefined || entry === undefined || entry.answer === null) return null;
			reuse(windows, key, entry);
			return entry.answer;
		},
		sliceOnce(query, range, refresh = false) {
			const key = identity(query);
			const window = sliceKey(range);
			const windows = keptWindows(query, key) ?? new Map<string, HeldSlice>();
			const previous = windows.get(window);
			if (previous !== undefined && (!refresh || previous.answer === null)) {
				reuse(windows, window, previous);
				return previous.promise;
			}
			const forget = (answer: Promise<SliceResult>) => {
				if (windows.get(window)?.promise === answer) windows.delete(window);
			};
			const entry: HeldSlice = {
				answer: null,
				promise: door.rows(query.ledger, {
					columns: query.columns, from: range.readFrom ?? range.from, to: range.to,
					...(query.where === undefined ? {} : { where: query.where })
				}).then(
					(result) => {
						if (result.state === 'missing' || result.state === 'unreachable' || partialCoverage(result.coverage)) forget(entry.promise);
						else entry.answer = result;
						return result;
					},
					(error: Error) => { forget(entry.promise); throw error; }
				)
			};
			windows.set(window, entry);
			const members = (query.coalescedFrom ?? [query]).map(identity);
			held.set(key, { session: door.currentSession?.(query.ledger), windows, members });
			while (windows.size > rangeLimit) windows.delete(windows.keys().next().value!);
			return entry.promise;
		},
		retryAsks(queries) {
			if (queries === undefined) held.clear();
			else {
				const targets = new Set(queries.map(identity));
				for (const [key, entry] of held) {
					if (targets.has(key) || entry.members.some((member) => targets.has(member))) held.delete(key);
				}
			}
		}
	};
}

const page = createQueryWindow({
	currentSession: readSession,
	reach: async (ledger) => (await import('../../data/ledger')).ledgerReach(ledger),
	rows: async (ledger, options) => {
		const { slice } = await import('../../data/ledger');
		return slice(ledger, options);
	}
}, typeof __CONSOLE__ === 'undefined' ? 1 : __CONSOLE__.shared.window_presets.length);

export const routeReach = page.routeReach;
export const sliceOnce = page.sliceOnce;
export const heldSlice = page.heldSlice;
export const retryAsks = page.retryAsks;

export { tallyAsks, type RouteState } from '../query-state';

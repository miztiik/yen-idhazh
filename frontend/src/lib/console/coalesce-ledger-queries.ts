/** Merge compatible ledger reads into one explicit-column union scan and project per-panel views. */
import type { Predicate, Row, SliceResult } from '../data/ledger';
import { heldSlice, sliceOnce, type PanelQuery, type QueryWindow, type Range } from './queries/window';

export interface CoalescedAsk<Id extends string = string> {
	readonly id: Id;
	readonly query: PanelQuery;
	readonly range: Range;
}

export interface CoalescedGroup<Id extends string = string> {
	readonly key: string;
	readonly query: PanelQuery;
	readonly range: Range;
	readonly asks: readonly CoalescedAsk<Id>[];
	readonly needsProjection: boolean;
}

export interface CoalescedRead {
	/** Populated synchronously when the backing slice is already held in memory. */
	readonly held: SliceResult | null;
	readonly promise: Promise<SliceResult>;
}

export type CoalesceReader = Pick<QueryWindow, 'heldSlice' | 'sliceOnce'>;

const defaultReader: CoalesceReader = { heldSlice, sliceOnce };

function canonicalPredicates(where?: readonly Predicate[]): readonly [string, Predicate['op'], unknown][] {
	if (where === undefined || where.length === 0) return [];
	return where
		.map((predicate): [string, Predicate['op'], unknown] => {
			const value = predicate.op === 'in' && Array.isArray(predicate.value)
				? [...predicate.value].sort((left, right) => {
					const leftKind = typeof left;
					const rightKind = typeof right;
					if (leftKind !== rightKind) return leftKind.localeCompare(rightKind);
					return left < right ? -1 : left > right ? 1 : 0;
				})
				: predicate.value;
			return [predicate.column, predicate.op, value];
		})
		.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

function queryIdentity(query: PanelQuery): string {
	return JSON.stringify([query.name, query.ledger, query.columns, canonicalPredicates(query.where)]);
}

function compatibilityKey(query: PanelQuery, range: Range): string {
	return JSON.stringify([query.ledger, range.readFrom ?? range.from, range.to, canonicalPredicates(query.where)]);
}

function projectRow(row: Row, columns: readonly string[]): Row {
	const projected: Row = {};
	for (const column of columns) {
		projected[column] = Object.hasOwn(row, column) ? row[column] : null;
	}
	return projected;
}

/** Narrow a coalesced slice to one panel's declared columns without dropping coverage or metadata. */
export function projectSlice(result: SliceResult, columns: readonly string[]): SliceResult {
	if (result.state !== 'ok') return result;
	return { ...result, rows: result.rows.map((row) => projectRow(row, columns)) };
}

/** Partition asks sharing `(ledger, effectiveFrom, to, where)` into explicit-column union groups. */
export function planCoalescedGroups<Id extends string>(
	asks: readonly CoalescedAsk<Id>[]
): readonly CoalescedGroup<Id>[] {
	const buckets = new Map<string, CoalescedAsk<Id>[]>();
	for (const ask of asks) {
		const key = compatibilityKey(ask.query, ask.range);
		const bucket = buckets.get(key);
		if (bucket === undefined) buckets.set(key, [ask]);
		else bucket.push(ask);
	}

	const groups: CoalescedGroup<Id>[] = [];
	for (const [key, groupAsks] of buckets) {
		const uniqueByIdentity = new Map<string, PanelQuery>();
		for (const ask of groupAsks) {
			const id = queryIdentity(ask.query);
			if (!uniqueByIdentity.has(id)) uniqueByIdentity.set(id, ask.query);
		}
		const uniqueQueries = [...uniqueByIdentity.values()];
		if (uniqueQueries.length === 1) {
			groups.push({
				key,
				query: uniqueQueries[0],
				range: groupAsks[0].range,
				asks: groupAsks,
				needsProjection: false
			});
			continue;
		}
		const first = groupAsks[0];
		const effectiveFrom = first.range.readFrom ?? first.range.from;
		const columns = [...new Set(uniqueQueries.flatMap((query) => query.columns))].sort();
		const memberNames = [...new Set(uniqueQueries.map((query) => query.name))].sort();
		const where = first.query.where;
		const wideQuery: PanelQuery = {
			name: `coalesced:${first.query.ledger}:${memberNames.join('+')}`,
			ledger: first.query.ledger,
			columns,
			...(where === undefined || where.length === 0 ? {} : { where }),
			span: first.query.span,
			coalescedFrom: uniqueQueries
		};
		const wideRange: Range = {
			from: effectiveFrom,
			to: first.range.to,
			days: first.range.days,
			asked: first.range.asked
		};
		groups.push({
			key,
			query: wideQuery,
			range: wideRange,
			asks: groupAsks,
			needsProjection: true
		});
	}
	return groups;
}

/** Run one slice per compatible group through the query window and project each ask's exact columns. */
export function coalesceLedgerQueries<Id extends string>(
	asks: readonly CoalescedAsk<Id>[],
	reader: CoalesceReader = defaultReader,
	refresh = false
): ReadonlyMap<Id, CoalescedRead> {
	const results = new Map<Id, CoalescedRead>();
	const uncached: CoalescedAsk<Id>[] = [];

	for (const ask of asks) {
		const cached = refresh ? null : reader.heldSlice(ask.query, ask.range);
		if (cached !== null) {
			results.set(ask.id, { held: cached, promise: Promise.resolve(cached) });
		} else {
			uncached.push(ask);
		}
	}

	for (const group of planCoalescedGroups(uncached)) {
		const cached = refresh ? null : reader.heldSlice(group.query, group.range);
		if (cached !== null) {
			for (const ask of group.asks) {
				const projected = group.needsProjection ? projectSlice(cached, ask.query.columns) : cached;
				results.set(ask.id, { held: projected, promise: Promise.resolve(projected) });
			}
			continue;
		}
		const shared = reader.sliceOnce(group.query, group.range, refresh);
		for (const ask of group.asks) {
			const promise = group.needsProjection
				? shared.then((answer) => projectSlice(answer, ask.query.columns))
				: shared;
			results.set(ask.id, { held: null, promise });
		}
	}

	return results;
}

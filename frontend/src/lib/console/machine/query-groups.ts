/** Which Hardware questions share an evidence endpoint? */
import * as queries from '../queries/machine';
import { windowRange, type PanelQuery, type Range, type RouteReach } from '../queries/window';
import type { DeclaredPanelQuery } from '../queries/declared-query';
import type { LedgerName, LedgerReach } from '../../data/ledger';

const COUNT_LEDGERS = ['item-health', 'host-fingerprint', 'run-shards'] as const;
export const countItemsQuery = {
	...queries.articleCostQuery, name: 'countItemsQuery', columns: ['date', 'run_id', 'machine_job', 'machine_shard']
} as const satisfies DeclaredPanelQuery;
export const countHostsQuery = { ...queries.platformMixQuery, name: 'countHostsQuery', span: 'window' } as const satisfies DeclaredPanelQuery;
export const COUNT_QUERIES = [queries.runShardsQuery, countItemsQuery, countHostsQuery] as const;
export const tokenHistoryQuery = { ...queries.readAgainstWrittenQuery, span: 'widest' } as const satisfies DeclaredPanelQuery;

export const MACHINE_QUERY_GROUPS = [
	{
		id: 'item',
		ledgers: ['item-health'],
		queries: [
			queries.slowerMachinesQuery, queries.slowerOnSameWorkQuery, queries.closestToMemoryQuery,
			queries.memoryHeldQuery, queries.contextHeadroomQuery, queries.articleCostQuery, queries.promptReuseQuery,
			queries.readAgainstWrittenQuery
		]
	},
	{ id: 'host', ledgers: ['host-fingerprint'], queries: [queries.platformMixQuery] },
	{ id: 'count', ledgers: COUNT_LEDGERS, queries: COUNT_QUERIES }
] as const satisfies readonly { id: string; ledgers: readonly LedgerName[]; queries: readonly PanelQuery[] }[];

/** Counts reconcile only the selected days that all three records could answer. */
export function machineCountRange(reach: RouteReach, days: number): Range | null {
	if (reach.through === null) return null;
	let first = '';
	for (const ledger of COUNT_LEDGERS) {
		const record = reach.ledgers[ledger];
		if (record?.state !== 'ok') return null;
		if (record.first > first) first = record.first;
	}
	return first <= reach.through ? windowRange(days, reach.through, first) : null;
}

/** Optional metadata can fill only the dates it shares with the primary question. */
export function matchingHardwareRange(range: Range | LedgerReach, metadata: LedgerReach): Range | LedgerReach {
	if ('state' in range) return range;
	if (metadata.state !== 'ok') return metadata;
	const first = range.from > metadata.first ? range.from : metadata.first;
	const end = range.to < metadata.through ? range.to : metadata.through;
	return first <= end ? windowRange(range.asked, end, first) : { state: 'quiet' };
}

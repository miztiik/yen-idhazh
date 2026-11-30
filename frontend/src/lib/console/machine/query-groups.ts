/** Which Hardware questions share an evidence endpoint? */
import * as queries from '../queries/machine';
import type { PanelQuery } from '../queries/window';
import type { LedgerName } from '../../data/ledger';

export const MACHINE_QUERY_GROUPS = [
	{
		id: 'native',
		ledgers: ['item-health', 'host-fingerprint', 'run-shards'],
		queries: [
			queries.runShardsQuery,
			queries.slowerMachinesQuery, queries.platformMixQuery, queries.closestToMemoryQuery,
			queries.memoryHeldQuery, queries.contextHeadroomQuery, queries.articleCostQuery,
			queries.articleCostHostsQuery, queries.readAgainstWrittenQuery
		]
	},
	{
		id: 'prompt-reuse',
		ledgers: [queries.promptReuseQuery.ledger],
		live: queries.promptReuseQuery.live,
		queries: [queries.promptReuseQuery]
	},
	{
		id: 'slower-on-same-work',
		ledgers: ['item-health'],
		queries: [queries.slowerOnSameWorkQuery]
	}
] as const satisfies readonly { id: string; ledgers: readonly LedgerName[]; live?: boolean; queries: readonly PanelQuery[] }[];

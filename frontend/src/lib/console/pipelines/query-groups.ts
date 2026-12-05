/** Which native questions share an evidence endpoint on Pipelines? */
import * as queries from '../queries/pipelines';
import { queueWaitQuery } from '../queries/queue-wait';
import { rangeFor, type PanelQuery, type RouteReach } from '../queries/window';
import type { LedgerName } from '../../data/ledger';
import { retryReach } from './record-window';

export const WRITE_COST_EVALUATIONS = 'summary-quality-evals';

export const PIPELINES_QUERY_GROUPS = [
	{
		id: 'native',
		ledgers: ['item-health'],
		queries: [
			queries.failureMixQuery, queries.failedRuleQuery, queries.itemTimeSplitQuery,
			queries.stageTimingsQuery, queries.runTimelineQuery, queries.articleAgeQuery
		]
	},
	{
		id: 'article-timing',
		ledgers: ['item-health'],
		queries: [queries.slowestArticlesQuery, queries.tailTrendQuery, queries.shardRateQuery, queueWaitQuery]
	},
	{
		id: 'write-cost',
		ledgers: ['item-health', WRITE_COST_EVALUATIONS],
		queries: [queries.writeCostQuery]
	}
] as const satisfies readonly { id: string; ledgers: readonly LedgerName[]; queries: readonly PanelQuery[] }[];

export function pipelinesReach(group: (typeof PIPELINES_QUERY_GROUPS)[number]['id'], refreshed: RouteReach, previous: RouteReach | null) {
	if (group !== 'write-cost') return retryReach(previous, refreshed);
	const evaluations = refreshed.ledgers[WRITE_COST_EVALUATIONS];
	const items = refreshed.ledgers[queries.writeCostQuery.ledger];
	const through = items?.state === 'ok' && evaluations?.state === 'ok' ? refreshed.through : null;
	const pinned = previous?.through;
	return { ...refreshed, through: through !== null && pinned && pinned < through ? pinned : through };
}

export function pipelinesRange(query: PanelQuery, days: number, reach: RouteReach, presets: readonly number[]) {
	if (query.name === queries.writeCostQuery.name) {
		const evaluations = reach.ledgers[WRITE_COST_EVALUATIONS];
		if (evaluations === undefined) throw new Error('Write cost needs evaluation reach.');
		if (evaluations.state !== 'ok') return evaluations;
	}
	return rangeFor(query, days, reach, presets);
}

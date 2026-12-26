/** What does each Voices panel ask the published item ledger? */
import type { DeclaredPanelQuery } from './declared-query';

export const feedsFailedQuery = {
	name: 'feedsFailedQuery', ledger: 'item-health',
	columns: ['date', 'source_id', 'stage', 'outcome', 'code', 'http_status', 'source_form', 'tier'],
	where: [{ column: 'stage', op: '=', value: 'fetch' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const feedHealthQuery = {
	name: 'feedHealthQuery', ledger: 'feed-health-state',
	columns: ['date', 'run_id', 'feed_id', 'checked_at', 'outcome', 'items', 'status'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const fetchTimeQuery = {
	name: 'fetchTimeQuery', ledger: 'item-health',
	columns: ['source_id', 'fetch_ms', 'fetch_connect_ms', 'fetch_ttfb_ms', 'robots_ms', 'retry_total_ms', 'retry_count'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const whyChosenQuery = {
	name: 'whyChosenQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'source_id', 'selection_score', 'authority_score', 'tier_score', 'feed_weight', 'feed_reliability', 'recency_bonus', 'lens_bonus', 'watchlist_bonus', 'carriage_step'],
	span: 'newest-day'
} as const satisfies DeclaredPanelQuery;

export const topVoicesQuery = {
	name: 'topVoicesQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'source_id', 'outcome'],
	where: [{ column: 'outcome', op: '=', value: 'ok' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const classificationQuery = {
	name: 'classificationQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'outcome', 'article_kind', 'sentiment', 'stance_on_change', 'stance_on_economic_power', 'stance_on_state_power', 'stance_on_borders', 'stance_on_personal_sphere'],
	where: [{ column: 'outcome', op: '=', value: 'ok' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

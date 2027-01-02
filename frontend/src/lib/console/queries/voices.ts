/** What does each Voices panel ask the ledgers? */
import type { DeclaredPanelQuery } from './declared-query';

export const feedsFailedQuery = {
	name: 'feedsFailedQuery', ledger: 'item-health',
	columns: ['date', 'source_id', 'stage', 'outcome', 'code', 'tier'],
	where: [{ column: 'stage', op: '=', value: 'fetch' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const feedHealthQuery = {
	name: 'feedHealthQuery', ledger: 'feed-health-state',
	columns: ['date', 'run_id', 'feed_id', 'checked_at', 'outcome', 'items', 'status'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const whyChosenQuery = {
	name: 'whyChosenQuery', ledger: 'selected-articles',
	columns: ['date', 'run_id', 'url_key', 'feed_id', 'ratings'],
	span: 'newest-day'
} as const satisfies DeclaredPanelQuery;

export const publishedArticlesQuery = {
	name: 'publishedArticlesQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'url_key', 'outcome'],
	where: [{ column: 'outcome', op: '=', value: 'ok' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const selectedPublishersQuery = {
	name: 'selectedPublishersQuery', ledger: 'selected-articles',
	columns: ['date', 'run_id', 'url_key', 'publisher_id'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const classificationQuery = {
	name: 'classificationQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'outcome', 'article_kind', 'sentiment', 'stance_on_change', 'stance_on_economic_power', 'stance_on_state_power', 'stance_on_borders', 'stance_on_personal_sphere', 'section_ids', 'tags'],
	where: [{ column: 'outcome', op: '=', value: 'ok' }],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

/** Bounded, body-free evidence for the Content curation tab. */
import type { DeclaredPanelQuery } from './declared-query';

export const curationFeedQuery = {
	name: 'curationFeedQuery', ledger: 'feed-health-state', span: 'window', previousFiledDay: true,
	columns: ['date', 'run_id', 'attempt', 'feed_id', 'endpoint_key', 'checked_at', 'check_result', 'status',
		'items', 'links', 'availability', 'availability_updated_at', 'rest_until', 'retired_at', 'retirement_reason',
		'last_failure_code', 'counts_complete', 'article_requests', 'article_request_outcomes', 'publisher_id']
} as const satisfies DeclaredPanelQuery;

export const curationSelectionQuery = {
	name: 'curationSelectionQuery', ledger: 'selected-articles', span: 'window',
	columns: ['date', 'run_id', 'attempt', 'url_key', 'feed_id', 'publisher_id', 'weight', 'ratings', 'title', 'editorial_rank']
} as const satisfies DeclaredPanelQuery;

export const curationRejectionsQuery = {
	name: 'curationRejectionsQuery', ledger: 'rejected-articles', span: 'window', previousFiledDay: true,
	columns: ['date', 'run_id', 'attempt', 'feed_id', 'url_key', 'reason_code', 'http_status', 'fetch_failure']
} as const satisfies DeclaredPanelQuery;

export const curationPublicationQuery = {
	name: 'curationPublicationQuery', ledger: 'item-health', span: 'window',
	columns: ['date', 'source_id', 'url_key', 'outcome', 'code']
} as const satisfies DeclaredPanelQuery;

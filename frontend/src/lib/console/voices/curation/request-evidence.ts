/** Count dispatched requests separately from articles, retaining unknown outcomes and recorded publishers. */
import { FeedHealthStateRowSchema } from '../../../../../../packages/common-contracts/src/schemas/feed-health-state.schema';
import type { Row } from '../../../data/ledger';
import { numberOf } from '../record';
import { httpReason } from './feed-evidence';

export function summarizeArticleRequests(rows: readonly Row[]) {
	let total = 0, succeeded = 0, failed = 0, outcomeRequests = 0;
	const failures = new Map<string, number>();
	let known = false, complete = rows.length > 0;
	for (const row of distinctRequestRows(rows)) {
		const requests = numberOf(row.article_requests);
		if (requests === null) complete = false;
		else { total += requests; known = true; }
		const cell = row.article_request_outcomes;
		const outcomes = cell == null ? null : FeedHealthStateRowSchema.shape.article_request_outcomes.parse(
			typeof cell === 'string' ? JSON.parse(cell) : cell
		);
		if (outcomes === null) { complete = false; continue; }
		const measured = outcomes.reduce((sum, group) => sum + group.count, 0);
		if (requests === null || measured !== requests) {
			throw new Error('Article request outcomes do not reconcile with the recorded request count');
		}
		for (const group of outcomes) {
			if (group.http_status === null && group.failure_code === null) { complete = false; continue; }
			outcomeRequests += group.count;
			if (group.failure_code !== null || (group.http_status !== null && group.http_status >= 400)) {
				failed += group.count;
				const reason = group.http_status !== null && group.http_status >= 400 ? httpReason(group.http_status)
					: `${group.http_status === null ? '' : `HTTP ${group.http_status}: `}${group.failure_code?.replaceAll('_', ' ') ?? 'Request failed'}`;
				failures.set(reason, (failures.get(reason) ?? 0) + group.count);
			}
			else succeeded += group.count;
		}
	}
	return {
		total: known ? total : null, succeeded, failed, outcomeRequests, failures,
		unclassified: known ? total - outcomeRequests : null, complete,
		failedShare: complete && total > 0 ? failed / total : null
	};
}

export function publisherRequestSummaries(rows: readonly Row[]) {
	const publishers = new Map<string | null, Row[]>();
	for (const row of distinctRequestRows(rows)) {
		const id = typeof row.publisher_id === 'string' && row.publisher_id ? row.publisher_id : null;
		const group = publishers.get(id) ?? [];
		group.push(row);
		publishers.set(id, group);
	}
	return [...publishers].map(([publisherId, group]) => ({ publisherId, ...summarizeArticleRequests(group) }));
}

function distinctRequestRows(rows: readonly Row[]): Row[] {
	const seen = new Map<string, Row>();
	return rows.filter((row) => {
		if (typeof row.run_id !== 'string' || typeof row.date !== 'string' || typeof row.feed_id !== 'string'
			|| typeof row.endpoint_key !== 'string' || typeof row.attempt !== 'number') return true;
		const key = JSON.stringify([row.run_id, row.attempt, row.date, row.feed_id, row.endpoint_key]);
		const held = seen.get(key);
		if (held === undefined) { seen.set(key, row); return true; }
		if (held.article_requests !== row.article_requests || held.article_request_outcomes !== row.article_request_outcomes
			|| held.publisher_id !== row.publisher_id) throw new Error('Conflicting request summaries for the same feed work');
		return false;
	});
}

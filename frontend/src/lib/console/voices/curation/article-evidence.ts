/** Settle one address per feed and closed UTC day, using the producer's attribution rules. */
import type { Row } from '../../../data/ledger';
import { countsAgainstSource, ItemHealthFailureCodeSchema } from '../../../../../../packages/common-contracts/src/schemas/item-health-failure.schema';
import { isTerminalArticleFailureReason } from '../../../../../../packages/common-contracts/src/article-refusal-reasons';
import { isSourceRefusal } from '../../../../../../packages/common-contracts/src/attribute-ingest-outcomes';
import { httpReason } from './feed-evidence';

const reasons: Readonly<Record<string, string>> = {
	PAYWALL_OR_BLOCKED: 'Paywalled or blocked',
	REJECTED_SCREENING_MIN_WORDS: 'Too little text',
	EXTRACT_EMPTY: 'No article text extracted',
	EXTRACT_FAILED: 'Extraction failed',
	FETCH_TIMEOUT: 'Timed out',
	FETCH_FAILED: 'Download failed',
	MISSING_REQUIRED_FIELDS: 'Required fields missing',
	CONCEALED_TEXT: 'Concealed text',
	paywalled: 'Paywalled',
	no_text: 'No article text',
	too_short: 'Too little text'
};
export function articleFailure(row: Row): string | null {
	const reason = row.reason_code;
	if (typeof reason !== 'string' || !isTerminalArticleFailureReason(reason)) return null;
	if (typeof row.http_status === 'number' && row.http_status >= 400) return httpReason(row.http_status);
	return reasons[reason] ?? 'HTTP failure';
}

export interface SourceOffer {
	date: string; feed: string; published: boolean; loss: string | null;
}

export function sourceOffers(items: readonly Row[], refused: readonly Row[], days: ReadonlySet<string>, active: ReadonlySet<string>): SourceOffer[] {
	const offers = new Map<string, SourceOffer>();
	function add(row: Row, feed: Row[string], published: boolean, loss: string | null) {
		if (typeof row.date !== 'string' || !days.has(row.date) || typeof feed !== 'string' || !active.has(feed)
			|| typeof row.url_key !== 'string' || !row.url_key) return;
		const key = `${row.date}:${feed}:${row.url_key}`;
		const held = offers.get(key);
		if (held === undefined) {
			offers.set(key, { date: row.date, feed, published, loss });
			return;
		}
		held.published ||= published;
		if (loss !== null && held.loss !== loss) held.loss = held.loss === null ? loss : 'Multiple recorded reasons';
	}
	for (const row of items) {
		const checked = ItemHealthFailureCodeSchema.safeParse(row.code);
		const loss = checked.success && typeof row.outcome === 'string' && countsAgainstSource({ outcome: row.outcome, code: checked.data })
			? `After selection: ${reasons[checked.data] ?? checked.data.replaceAll('_', ' ')}` : null;
		add(row, row.source_id, row.outcome === 'ok', loss);
	}
	for (const row of refused) {
		if (isSourceRefusal({ reason_code: row.reason_code, http_status: row.http_status, fetch_failure: row.fetch_failure })) {
			add(row, row.feed_id, false, `Planner: ${articleFailure(row) ?? 'Source refusal'}`);
		}
	}
	return [...offers.values()];
}

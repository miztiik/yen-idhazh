/** Which score parts put each of the newest day's chosen articles into the digest? */
import type { Row } from '../../data/slice-shapes';
import { deriveDigestItemId } from '../../../../../packages/common-contracts/src/derive-digest-item-id.ts';
import { partsOfOne } from '../../charts/d3/partsOfOne';
import { shortDate } from '../../format';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { readingRecords, wordOf } from './record';

const PARTS = ['Authority', 'Recency', 'Substance', 'Novelty'] as const;
const PENALTIES = [
	['article_pass_rate', 'Refusal history'],
	['substance_quality_score', 'Substance penalty'],
	['domain_diversity_penalty', 'Website repeat'],
	['feed_diversity_penalty', 'Feed repeat']
] as const;

/** The planner's score parts as the query door hands them over, or null where any is missing. */
function ratingsOf(cell: Row[string] | undefined) {
	if (typeof cell !== 'string') return null;
	const held = JSON.parse(cell) as {
		feed_authority_score?: unknown; recency_score?: unknown; marginal_score?: unknown;
		adjustments?: readonly { term?: unknown; value?: unknown }[];
	} | null;
	const terms = new Map((held?.adjustments ?? []).map((entry) => [entry.term, entry.value]));
	const numbers = [
		held?.feed_authority_score, held?.recency_score, held?.marginal_score, terms.get('novelty_bonus'),
		...PENALTIES.map(([term]) => terms.get(term))
	];
	if (!numbers.every((value): value is number => typeof value === 'number' && Number.isFinite(value))) return null;
	const [authority, recency, total, novelty, passRate, substance, website, feed] = numbers;
	const parts = [authority, recency, Math.max(0, substance), novelty];
	if (parts.some((value) => value < 0)) return null;
	return { authority, total, parts, penalties: [passRate, Math.min(0, substance), website, feed] };
}

const runNumber = (run: Row[string] | undefined): number | null => {
	const suffix = /-(\d+)$/.exec(wordOf(run, ''));
	return suffix === null ? null : Number(suffix[1]);
};

export function whyChosen(rows: readonly Row[], cap: number, numberFormat: NumberFormatConfig) {
	const score = (value: number) => formatNumber(value, numberFormat, { si: false });
	const day = rows.map((row) => wordOf(row.date, '')).filter(Boolean).sort().at(-1);
	const newest = new Map<string, { run: number; row: Row }>();
	let unidentified = 0;
	for (const row of rows) {
		if (day !== undefined && row.date !== day) continue;
		const key = wordOf(row.url_key, '');
		const run = runNumber(row.run_id);
		if (!/^[0-9a-f]{64}$/.test(key) || run === null) { unidentified += 1; continue; }
		if (run > (newest.get(key)?.run ?? -1)) newest.set(key, { run, row });
	}
	const candidates = [...newest].map(([key, { row }]) => ({ id: deriveDigestItemId(key), row, ratings: ratingsOf(row.ratings) }));
	const scored = candidates.flatMap((entry) => entry.ratings === null ? [] : [{ ...entry, ratings: entry.ratings }]);
	scored.sort((a, b) => b.ratings.total - a.ratings.total || a.id.localeCompare(b.id));
	const drawn = scored.slice(0, cap);
	const comparable = unidentified === 0 && scored.length === candidates.length && scored.length >= cap;
	const threshold = comparable ? scored.map((entry) => entry.ratings.authority).sort((a, b) => b - a)[cap - 1] : null;
	const displaced = threshold === null ? null : drawn.filter((entry) => entry.ratings.authority < threshold).length;
	const [largest] = PARTS.slice(1)
		.map((label, index) => ({ label, value: drawn.reduce((sum, entry) => sum + entry.ratings.parts[index + 1], 0) }))
		.sort((a, b) => b.value - a.value);
	const when = day === undefined ? 'the newest recorded day' : shortDate(day);
	const unknown = `the other parts' effect on the ${cap}-article choice cannot be established.`;
	const finding = unidentified > 0
		? `${unidentified} newest-day rows lack an article key or a numbered run, so ${unknown}`
		: scored.length !== candidates.length
			? `Only ${scored.length} of ${candidates.length} chosen articles have readable score parts, so ${unknown}`
			: displaced === null
				? `Only ${candidates.length} chosen articles were recorded, fewer than the ${cap} compared here.`
				: displaced === 0
					? `On ${when} the other parts brought in none of the ${cap}: authority alone picks the same ${cap}.`
					: `On ${when} the other parts brought in ${displaced} of the ${cap}: on authority alone they would not have made it. ${largest.label} added most.`;
	return {
		geometry: partsOfOne(drawn.map((entry) => ({
			label: entry.id, parts: PARTS.map((label, index) => ({ label, value: entry.ratings.parts[index] }))
		})), { order: PARTS, quantityByLabel: { Authority: 'authority', Recency: 'recency', Substance: 'substance', Novelty: 'novelty' } }),
		totals: drawn.map((entry) => score(entry.ratings.total)),
		count: candidates.length, scored: scored.length, drawn: drawn.length, hidden: scored.length - drawn.length,
		unreadable: candidates.length - scored.length, unidentified, finding,
		records: readingRecords(drawn.map((entry) => ({
			title: entry.id,
			facts: [
				{ label: 'Source', value: wordOf(entry.row.feed_id) },
				{ label: 'Newest run', value: wordOf(entry.row.run_id) },
				{ label: 'Selection score', value: score(entry.ratings.total) },
				...PARTS.map((label, index) => ({ label, value: score(entry.ratings.parts[index]) })),
				...PENALTIES.map(([, label], index) => ({ label, value: score(entry.ratings.penalties[index]) }))
			]
		})))
	};
}

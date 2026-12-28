/** Compare the saved selection scores and their signed parts for one cohort. */
import { mean } from 'd3-array';
import { toSelectionScore } from '../../../../../packages/common-contracts/src/scale-selection-score.ts';
import { SelectedArticleRatingsSchema, type SelectedArticleRatings } from '../../../../../packages/common-contracts/src/schemas/selected-article-ratings.schema.ts';
import type { Row } from '../../data/ledger';

export const formatSelectionScore = (value: number) => value.toFixed(2);

/** Every part on the score's 0-1 scale. A repeat penalty takes away no more than the article had. */
function scoreParts(ratings: SelectedArticleRatings, fallbackCeiling: number) {
	const [pass, substance, website, feed, novelty, saved] = ratings.adjustments;
	const ceiling = saved?.value ?? fallbackCeiling;
	const repeat = website!.value + feed!.value;
	const had = Math.max(0, ratings.base_article_score + novelty!.value);
	const kept = -repeat > had ? had / -repeat : 1;
	const scale = (value: number) => value / ceiling;
	return {
		authority: scale(ratings.feed_authority_score), recency: scale(ratings.recency_score),
		pass: scale(pass!.value), substance: scale(substance!.value), base: scale(ratings.base_article_score),
		website: scale(website!.value * kept), feed: scale(feed!.value * kept), novelty: scale(novelty!.value),
		marginal: saved === undefined ? toSelectionScore(ratings.marginal_score, ceiling) : ratings.marginal_score
	};
}

type ScoreParts = ReturnType<typeof scoreParts>;
export type SelectionEvidence = { row: Row; marginal: number | null; parts: ScoreParts | null };

export function selectionEvidence(row: Row, fallbackCeiling: number): SelectionEvidence {
	// The Query Door serializes the Parquet struct as JSON. Older rows may lack
	// a complete breakdown even when their marginal score can still be drawn.
	const ratings: unknown = typeof row.ratings === 'string' ? JSON.parse(row.ratings) : null;
	const result = SelectedArticleRatingsSchema.safeParse(ratings);
	if (result.success) {
		const parts = scoreParts(result.data, fallbackCeiling);
		return { row, marginal: parts.marginal, parts };
	}
	const marginal = ratings !== null && typeof ratings === 'object' && 'marginal_score' in ratings ? ratings.marginal_score : null;
	return { row, parts: null,
		marginal: typeof marginal === 'number' && Number.isFinite(marginal) ? toSelectionScore(marginal, fallbackCeiling) : null };
}

export function averageSelection(rows: readonly SelectionEvidence[]) {
	const complete = rows.flatMap(({ parts }) => parts ?? []);
	if (complete.length === 0) return null;
	const average = (key: keyof ScoreParts) => mean(complete, (part) => part[key])!;
	return { count: complete.length, authority: average('authority'), recency: average('recency'),
		pass: average('pass'), substance: average('substance'), base: average('base'),
		website: average('website'), feed: average('feed'), novelty: average('novelty'), marginal: average('marginal') };
}

export function topSelections(rows: readonly SelectionEvidence[], cap: number) {
	const ordered = rows.flatMap(({ row, parts }) => parts === null ? [] : [{ row, parts }])
		.sort((a, b) => b.parts.marginal - a.parts.marginal);
	const seen = new Set<Row[string]>();
	return ordered.filter(({ row }) => {
		if (typeof row.url_key !== 'string' || row.url_key === '') return true;
		if (seen.has(row.url_key)) return false;
		seen.add(row.url_key);
		return true;
	}).slice(0, cap);
}

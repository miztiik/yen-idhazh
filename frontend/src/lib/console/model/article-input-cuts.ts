/** Which extraction cuts, daily feed counts, and later summary outcomes were recorded? */
import type { Row } from '../../data/slice-shapes';
import { wordCount } from './summary-input-days';
import { cutWords } from './work';

export type CutOutcome = 'summarized' | 'context_exceeded' | 'no_summary' | 'not_recorded';
export interface CutExample {
	id: string; before: number; after: number; removed: number; outcome: CutOutcome;
}
export interface InputCutDay {
	measured: number;
	caps: number[];
	counts: Map<string, number>;
	examples: CutExample[];
}

const OUTCOME_RANK = { not_recorded: 0, no_summary: 1, context_exceeded: 2, summarized: 3 } satisfies Record<CutOutcome, number>;

function outcomeOf(row: Row): CutOutcome {
	if ((wordCount(row.summary_words) ?? 0) > 0) return 'summarized';
	if (row.stage !== 'summarize' || row.outcome !== 'failed') return 'not_recorded';
	return row.code === 'context_exceeded' ? 'context_exceeded' : 'no_summary';
}

export function articleInputCuts(rows: readonly Row[], calendar: readonly string[], feedLimit: number, exampleLimit: number) {
	const inWindow = new Set(calendar);
	const groups = new Map<string, { articles: Map<string, Omit<CutExample, 'removed'>>; caps: Set<number> }>();
	for (const row of rows) {
		const { date, source_id: id, url_key: key } = row;
		if (typeof date !== 'string' || !inWindow.has(date)) continue;
		let day = groups.get(date);
		if (day === undefined) {
			day = { articles: new Map(), caps: new Set() };
			groups.set(date, day);
		}
		const before = wordCount(row.source_words_before_cap), after = wordCount(row.source_words);
		if (typeof id !== 'string' || !id || typeof key !== 'string' || !key ||
			before === null || after === null || after > before) continue;
		if (after > 0 && cutWords(before, after) !== null) day.caps.add(after);
		const address = `${id}\0${key}`;
		const held = day.articles.get(address);
		const outcome = outcomeOf(row);
		if (!held || before > held.before || (before === held.before && after > held.after) ||
			(before === held.before && after === held.after && OUTCOME_RANK[outcome] > OUTCOME_RANK[held.outcome])) {
			day.articles.set(address, { id, before, after, outcome });
		}
	}
	const total = new Map<string, number>();
	const days = new Map<string, InputCutDay>();
	for (const [date, { articles, caps }] of groups) {
		const counts = new Map<string, number>();
		const examples: CutExample[] = [];
		for (const article of articles.values()) {
			const removed = cutWords(article.before, article.after);
			if (removed === null) continue;
			counts.set(article.id, (counts.get(article.id) ?? 0) + 1);
			total.set(article.id, (total.get(article.id) ?? 0) + 1);
			examples.push({ ...article, removed });
		}
		examples.sort((a, b) => b.removed - a.removed || a.id.localeCompare(b.id) || b.before - a.before);
		days.set(date, { measured: articles.size, caps: [...caps].sort((a, b) => a - b), counts, examples: examples.slice(0, exampleLimit) });
	}
	const feeds = [...total].sort(([id, count], [other, n]) => n - count || id.localeCompare(other))
		.slice(0, feedLimit).map(([id, count]) => ({ id, count }));
	return { days, feeds };
}

export function inputCutTally(day: InputCutDay, feeds: readonly { id: string }[]) {
	const total = [...day.counts.values()].reduce((sum, count) => sum + count, 0);
	const ranked = feeds.reduce((sum, { id }) => sum + (day.counts.get(id) ?? 0), 0);
	return { total, other: total - ranked };
}

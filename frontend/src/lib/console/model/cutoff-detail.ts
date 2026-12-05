/** Which article rows can show the evidence behind a summary ending? */
import type { Row } from '../../data/ledger';
import { measuredDuration, utcInstant } from '../pipelines/article-clocks';
import { finiteCell } from '../rates';

export type SummaryEnding = 'cutoff' | 'reported' | 'unknown';

function text(value: Row[string] | undefined): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function article(row: Row) {
	const endMs = utcInstant(row.item_ended_at);
	const workMs = measuredDuration(row.item_total_ms);
	const sourceWords = finiteCell(row.source_words);
	const endStamp = text(row.item_ended_at);
	if (endMs === null || endStamp === null || workMs === null || !Number.isSafeInteger(workMs) ||
		sourceWords === null || sourceWords < 0 || !Number.isSafeInteger(sourceWords)) return null;
	const finishReason = text(row.summary_finish_reason);
	const status: SummaryEnding = finishReason === 'length' ? 'cutoff' : finishReason === null ? 'unknown' : 'reported';
	return {
		endMs, endStamp, workMs, sourceWords, finishReason, status,
		run: text(row.run_id), item: text(row.item_id), source: text(row.source_id)
	};
}

/** A label-slot cutoff can affect the daily total but never selects this view's day. */
export function preferredCutoffDay(rows: readonly Row[], days: readonly string[]): string | null {
	const allowed = new Set(days);
	let latest: string | null = null;
	for (const row of rows) {
		const day = row.date;
		if (typeof day === 'string' && allowed.has(day) && (latest === null || day > latest) &&
			row.summary_finish_reason === 'length' && article(row) !== null) latest = day;
	}
	return latest ?? days.at(-1) ?? null;
}

export function cutoffDetail(rows: readonly Row[], day: string) {
	const articles: NonNullable<ReturnType<typeof article>>[] = [];
	let recorded = 0;
	let omittedCutoffs = 0;
	for (const row of rows) {
		// The digest's accounting day is not the UTC day of its last article end.
		if (row.date !== day) continue;
		recorded++;
		const held = article(row);
		if (held !== null) articles.push(held);
		else if (row.summary_finish_reason === 'length') omittedCutoffs++;
	}
	articles.sort((a, b) => a.endMs - b.endMs ||
		(a.run ?? '').localeCompare(b.run ?? '') || (a.item ?? '').localeCompare(b.item ?? '') ||
		(a.source ?? '').localeCompare(b.source ?? ''));
	return { articles, recorded, omittedCutoffs, datedAxis: articles.some((row) => row.endStamp.slice(0, 10) !== day) };
}

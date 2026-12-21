/** Native reuse readings keep requests separate and unknown distinct from zero. */
import { expect, test } from '@playwright/test';
import { reuseDays } from '../src/lib/console/machine/prompt-reuse';
import { promptReuseQuery } from '../src/lib/console/queries/machine';
import type { Row } from '../src/lib/data/ledger';

const DATE = '2026-09-20';

test('one UTC day pools only paired counters of each recorded kind, regardless of slot', () => {
	const rows: Row[] = [
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 1000, label_cached_tokens: 0,
			summary_kind: 'summarize', summary_input_tokens: 1000, summary_cached_tokens: 990 },
		{ date: DATE, label_kind: 'summarize', label_input_tokens: 2000, label_cached_tokens: 2000,
			summary_kind: 'visual_plan', summary_input_tokens: 100, summary_cached_tokens: 100 },
		{ date: DATE, label_kind: 'label', label_input_tokens: 200, label_cached_tokens: 60,
			summary_kind: 'summarize_and_plan', summary_input_tokens: 400, summary_cached_tokens: 80 }
	];
	expect(reuseDays(rows, 'visual_plan')).toEqual([{ date: DATE, input: 1100, cached: 100, articles: 2, share: 100 * 100 / 1100 }]);
	expect(reuseDays(rows, 'summarize')).toEqual([{ date: DATE, input: 3000, cached: 2990, articles: 2, share: 100 * 2990 / 3000 }]);
	expect(reuseDays(rows, 'label')).toEqual([{ date: DATE, input: 200, cached: 60, articles: 1, share: 30 }]);
	expect(reuseDays(rows, 'summarize_and_plan')).toEqual([{ date: DATE, input: 400, cached: 80, articles: 1, share: 20 }]);
});

test('an optional call with no counters and an unknown kind contribute nothing, but zero cache counts', () => {
	const rows: Row[] = [
		{ date: DATE, label_kind: null, label_input_tokens: null, label_cached_tokens: null,
			summary_kind: 'summarize', summary_input_tokens: 1000, summary_cached_tokens: 0 },
		{ date: DATE, label_kind: 'unknown', label_input_tokens: 100, label_cached_tokens: 100,
			summary_kind: null, summary_input_tokens: 100, summary_cached_tokens: 100 }
	];
	expect(reuseDays(rows, 'summarize')).toEqual([{ date: DATE, input: 1000, cached: 0, articles: 1, share: 0 }]);
	expect(reuseDays(rows, 'visual_plan')).toEqual([]);
	expect(reuseDays(rows, 'label')).toEqual([]);
	expect(reuseDays(rows, 'summarize_and_plan')).toEqual([]);
});

test('equal unpaired counts and invalid numbers cannot invent reuse', () => {
	const rows: Row[] = [
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 1000, label_cached_tokens: null,
			summary_kind: 'visual_plan', summary_input_tokens: null, summary_cached_tokens: 900 },
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 'Infinity', label_cached_tokens: 100 },
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 100, label_cached_tokens: 101 },
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 100, label_cached_tokens: -1 },
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 100, label_cached_tokens: 10.5 },
		{ date: DATE, label_kind: 'visual_plan', label_input_tokens: 0, label_cached_tokens: 0 }
	];
	expect(reuseDays(rows, 'visual_plan')).toEqual([]);
});

test('the current query declares the paired prompt and cached cells of both calls', () => {
	expect(promptReuseQuery.columns).toEqual([
		'date', 'label_kind', 'label_input_tokens', 'label_cached_tokens',
		'summary_kind', 'summary_input_tokens', 'summary_cached_tokens'
	]);
});

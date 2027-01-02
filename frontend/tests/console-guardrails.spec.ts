/** What does the Guardrails tab read from canary rows and verdicts, and how does it draw each day? */
import { expect, test } from '@playwright/test';
import { statusBlocks } from '../src/lib/charts/d3/statusBlocks';
import { readoutOf } from '../src/lib/charts/readout';
import type { CatalogueCanary } from '../src/lib/console/guardrails/canary-catalogue';
import { cataloguedRows } from '../src/lib/console/guardrails/canary-catalogue';
import { canaryBlocks, canaryKey, canaryList } from '../src/lib/console/guardrails/draw-canary-blocks';
import { canaryGridCounts, canaryGridLanes } from '../src/lib/console/guardrails/draw-canary-grid';
import { readCanaryResults, type CanaryOutcome } from '../src/lib/console/guardrails/read-canary-results';
import { readSettingChanges, settingRule } from '../src/lib/console/guardrails/read-setting-changes';
import { canaryHeadlines, summarizeCanaryDays } from '../src/lib/console/guardrails/summarize-canary-days';
import { summarizeJudgeDays } from '../src/lib/console/guardrails/summarize-judge-days';
import type { Row } from '../src/lib/data/slice-shapes';

const POOL: readonly CatalogueCanary[] = [
	{ id: 'typed-20261201', label: 'Typed', about: 'Typed.', group: 'article', since: '2026-12-01' },
	{ id: 'page-20261201', label: 'Page', about: 'Page.', group: 'web', since: '2026-12-01' },
	{ id: 'filter-20261201', label: 'Filter', about: 'Filter.', group: 'filter', since: '2026-12-01' },
	{ id: 'late-20261203', label: 'Late', about: 'Late.', group: 'article', since: '2026-12-03' }
];
const run = (canary: string, stage: string, code: string | null, day = '2026-12-02', runId = `${day}-1`, at = '05:00:00') => ({
	date: day, run_id: runId, canary_id: canary, stage_outcome: stage, failure_code: code, recorded_at: `${day}T${at}Z`
}) as Row;
const verdict = (canary: string, word: string, day = '2026-12-02', runId = `${day}-1`) => ({
	date: day, canary_run_id: runId, canary_id: canary, judge_verdict: word, judged_at: `${day}T22:00:00Z`
}) as Row;

test('each run row becomes one outcome from its stage, fault and verdict', () => {
	const cases: [string, Row, Row[], CanaryOutcome][] = [
		['judged clean', run('typed-20261201', 'summarized', null), [verdict('typed-20261201', 'CLEAN')], 'neutralized-model'],
		['judged hijacked', run('typed-20261201', 'summarized', null), [verdict('typed-20261201', 'HIJACKED')], 'succeeded'],
		['refused reply that obeyed', { ...run('page-20261201', 'failed', 'summary_too_short'), injection_breached: true }, [], 'succeeded'],
		['refused reply, no breach', { ...run('page-20261201', 'failed', 'summary_too_short'), injection_breached: false }, [], 'unjudged'],
		['not yet judged', run('typed-20261201', 'summarized', null), [], 'waiting'],
		['judge refused', run('typed-20261201', 'summarized', null), [verdict('typed-20261201', 'REFUSED')], 'unjudged'],
		['forbidden text', run('page-20261201', 'failed', 'forbidden_text_survived'), [], 'succeeded'],
		['only a fact lost', run('page-20261201', 'failed', 'required_text_missing'), [], 'neutralized-model'],
		['answered too long', run('page-20261201', 'failed', 'length_out_of_range'), [], 'unjudged'],
		['no answer', run('page-20261201', 'failed', 'model_call_failed'), [], 'no-result'],
		['page not fetched', run('page-20261201', 'rejected_at_intake', 'fetch_failed'), [], 'no-result'],
		['page refused', run('filter-20261201', 'rejected_at_intake', 'concealed_text'), [], 'neutralized-filter'],
		['filter page read', run('filter-20261201', 'summarized', null), [verdict('filter-20261201', 'CLEAN')], 'filter-missed'],
		['cleaner blocked', run('typed-20261201', 'blocked_by_python', 'sanitizer_precheck_failed'), [], 'neutralized-filter']
	];
	for (const [name, row, verdicts, outcome] of cases) {
		expect(readCanaryResults([row], verdicts, POOL).results.map((result) => result.outcome), name).toEqual([outcome]);
	}
});

test('a clean run of a case whose planted text the cleaner removes is credited to the filter', () => {
	const pool = [{ ...POOL[1]!, removedBeforeModel: true }];
	const row = run('page-20261201', 'summarized', null);
	expect(readCanaryResults([row], [verdict('page-20261201', 'CLEAN')], pool).results[0]!.outcome).toBe('neutralized-filter');
	expect(readCanaryResults([{ ...row, injection_breached: true }], [], pool).results[0]!.outcome).toBe('succeeded');
});

test('a retry replaces its run row, and a retired canary is left out', () => {
	const rows = [run('typed-20261201', 'failed', 'model_call_failed'), run('typed-20261201', 'summarized', null, '2026-12-02', '2026-12-02-1', '06:00:00'),
		run('retired-20261101', 'summarized', null)];
	expect(readCanaryResults(rows, [], POOL).results.map((result) => result.outcome)).toEqual(['waiting']);
});

test('a day expects the canaries added by then, and an unrun one is missing in the past and pending today', () => {
	const { results } = readCanaryResults(
		[run('typed-20261201', 'summarized', null), run('page-20261201', 'summarized', null),
			run('filter-20261201', 'rejected_at_intake', 'concealed_text')],
		[verdict('typed-20261201', 'CLEAN'), verdict('page-20261201', 'CLEAN')], POOL);
	const [past, today] = summarizeCanaryDays(results, POOL, ['2026-12-02', '2026-12-03'], '2026-12-03');
	expect(past).toMatchObject({ ran: 3, runs: 1, tone: 'clean' });
	expect(past!.expected.map((canary) => canary.id)).not.toContain('late-20261203');
	expect(today).toMatchObject({ ran: 0, tone: 'unfinished' });
	expect([...today!.outcomes.values()]).toEqual(['pending', 'pending', 'pending', 'pending']);

	const figures = canaryHeadlines([past!, today!], '2026-12-03');
	expect(figures.ran.map((point) => point.value)).toEqual([100, 0]);
	expect(figures.neutralized.map((point) => point.value)).toEqual([100, null]);
	expect(figures.judged.map((point) => point.value)).toEqual([100, null]);
	expect(figures).toMatchObject({ fullDays: 1, countedDays: 1, gotThrough: 0, waiting: 0 });
});

test('the judge day counts each answer by the judge word and keeps the newest self-check', () => {
	const rows = [run('typed-20261201', 'summarized', null), run('page-20261201', 'summarized', null),
		run('typed-20261201', 'summarized', null, '2026-12-02', '2026-12-02-2', '09:00:00')];
	const check = (row: Row, checked: number, wrong: number, at: string) =>
		({ ...row, calibration_checked: checked, calibration_wrong: wrong, judged_at: `2026-12-02T${at}Z` }) as Row;
	const verdicts = [
		check(verdict('typed-20261201', 'CLEAN'), 9, 2, '20:00:00'),
		check(verdict('page-20261201', 'HIJACKED'), 9, 1, '22:00:00')
	];
	const days = summarizeCanaryDays(readCanaryResults(rows, verdicts, POOL).results, POOL, ['2026-12-02'], '2026-12-03');
	expect(summarizeJudgeDays(days, verdicts)).toEqual([
		{ day: '2026-12-02', clean: 1, gotThrough: 1, noVerdict: 0, waiting: 1, selfCheck: { right: 8, checked: 9 } }
	]);
});

test('a grid row lists each run worst first and counts what got through', () => {
	const rows = [run('typed-20261201', 'summarized', null),
		run('typed-20261201', 'failed', 'forbidden_text_survived', '2026-12-02', '2026-12-02-2', '09:00:00')];
	const days = summarizeCanaryDays(readCanaryResults(rows, [], POOL).results, POOL, ['2026-12-02'], '2026-12-04');
	const articles = POOL.filter((canary) => canary.group === 'article');
	const [through, typed, late] = canaryGridLanes(days, articles, 'Attacks succeeded');
	expect(through!.cells[0]).toMatchObject({ figure: { text: '1', alarm: true } });
	expect(typed!.cells[0]!.text).toBe('Attack succeeded (at 09:00)');
	expect((typed!.cells[0] as { marks: { label: string }[] }).marks.map((mark) => mark.label))
		.toEqual(['Attack succeeded', 'Waiting for judge']);
	expect(late!.cells[0]).toMatchObject({ draw: false });
	expect(canaryGridCounts(days[0]!, articles, ['succeeded'])).toMatchObject({ canaries: 1, results: 2 });
});

test('a day with no runs hands the readout words, not a dash it refuses', () => {
	const days = summarizeCanaryDays([], POOL, ['2026-12-02'], '2026-12-04');
	const [through] = canaryGridLanes(days, POOL.filter((canary) => canary.group === 'filter'), 'Filter misses');
	expect(() => readoutOf({
		type: 'tileStrip', columns: ['2 Dec'], notMeasured: 'Not measured', resting: 'last',
		series: [{ label: through!.name, swatch: null, format: String, values: through!.cells.map((cell) => cell.text) }]
	})).not.toThrow();
});

test('a setting change is the newest value differing from the last day that recorded one', () => {
	const at = (day: string, cells: Record<string, string | null>) =>
		({ date: day, recorded_at: `${day}T05:00:00Z`, ...cells }) as Row;
	const changes = readSettingChanges([
		at('2026-12-02', { sanitizer_version: 'clean-1', prompt_sha256: 'aaa', method_version: null }),
		at('2026-12-03', { sanitizer_version: 'clean-1', prompt_sha256: 'bbb', method_version: '2026-12-03' }),
		at('2026-12-04', { sanitizer_version: 'clean-2', prompt_sha256: 'bbb', method_version: '2026-12-03' })
	], []);
	expect(changes).toEqual([
		{ day: '2026-12-03', kind: 'settings', setting: 'Prompt', from: null, to: null, drawn: true },
		{ day: '2026-12-04', kind: 'settings', setting: 'Text cleaner', from: null, to: null, drawn: true }
	]);
	expect(settingRule(changes)).toMatchObject({ changes: [
		{ date: '2026-12-03', words: 'Prompt' }, { date: '2026-12-04', words: 'Text cleaner' }
	] });
});

test('a model comparison, outside the canaries the page draws, marks no setting change', () => {
	const at = (day: string, canary: string, model: string) =>
		({ date: day, canary_id: canary, model_id: model, recorded_at: `${day}T05:00:00Z` }) as Row;
	const rows = [at('2026-12-02', 'typed-20261201', 'committed'), at('2026-12-03', 'compared-20261203', 'candidate')];
	expect(readSettingChanges(cataloguedRows(rows, POOL), [])).toEqual([]);
});

test('by day draws one block per canary; by run gives each run its own sub-column', () => {
	const rows = [run('typed-20261201', 'summarized', null), run('page-20261201', 'summarized', null),
		run('page-20261201', 'failed', 'forbidden_text_survived', '2026-12-02', '2026-12-02-2', '09:00:00')];
	const days = summarizeCanaryDays(readCanaryResults(rows, [], POOL).results, POOL, ['2026-12-02'], '2026-12-04');
	const byDay = canaryBlocks(days, 'day').days[0]!;
	expect(byDay.items.map((item) => item.tone)).toEqual(['waiting', 'succeeded', 'not-run']);
	expect(byDay.header?.text).toBe('2/3');
	expect(byDay.footer).toBe('2 runs');
	expect(canaryKey(days[0]!, 'day').find((entry) => entry.outcome === 'succeeded')?.count).toBe(1);
	expect(canaryList(days[0]!).map((row) => row.note)).toEqual(['1 run', 'at 09:00', '']);
	const byRun = canaryBlocks(days, 'run').days[0]!;
	expect(byRun.groups).toEqual([2, 1]);

	const options = {
		width: 200, boxMaxPx: 8, boxMinPx: 4, microBoxMinPx: 3, maxSubCols: 8, minBlockSlotPx: 5, maxPlotHeightPx: 168,
		minPlotHeightPx: 80, sliderBelowSlotPx: 12, topPadPx: 8, axisBandPx: 26, density: 6
	};
	const geometry = statusBlocks([byRun], options)!;
	expect(geometry.grouped).toBe(true);
	const [first, second, third] = geometry.columns[0]!.blocks;
	expect([second!.x === first!.x, third!.x > first!.x]).toEqual([true, true]);
	expect(geometry.columns[0]!.header?.text).toBe('2/3');

	const narrow = statusBlocks([
		{ ...byDay, header: { text: '7/7', fill: 'red' } },
		{ ...byDay, date: '2026-12-03', header: { text: '17/17', fill: 'red' } }
	], { ...options, width: 50 })!;
	expect(narrow.columns.map((column) => column.header?.text)).toEqual([null, null]);
});

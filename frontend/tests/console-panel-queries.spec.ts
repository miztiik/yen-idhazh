/** Declared panel questions cross the real disk door; windows and retries never invent evidence. */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { platformMixQuery, runShardsQuery } from '../src/lib/console/queries/machine';
import { summaryLengthQuery } from '../src/lib/console/queries/model';
import { compareRuns, failedRuleQuery, hostKey, joinItemHosts, newestRunRows } from '../src/lib/console/queries/shared';
import { feedsFailedQuery } from '../src/lib/console/queries/voices';
import { judgeDayQuery, judgeHistoryQuery } from '../src/lib/console/queries/judgement';
import {
	exactJudgeDay, judgeCoverage, judgeModelRule, judgeRange, latestJudgeReadings, selectedJudgeDate
} from '../src/lib/console/judge-observations';
import { modelThroughput } from '../src/lib/console/model/model-throughput';
import { throughputWithin } from '../src/lib/server/model-work';
import {
	createQueryWindow, rangeFor, tallyAsks, windowRange,
	type PanelDoor, type PanelQuery, type Range, type RouteReach
} from '../src/lib/console/queries/window';
import {
	coalesceLedgerQueries, planCoalescedGroups, projectSlice
} from '../src/lib/console/coalesce-ledger-queries';
import { finiteCell, itemRates, nearestRank, qualifyingWork } from '../src/lib/console/rates';
import type { Row, SliceResult } from '../src/lib/data/ledger';
import type { LedgerReach } from '../src/lib/data/ledger-reach';
import { reachFromDisk, sliceFromDisk } from '../src/lib/server/ledger-disk';
import { buildRows } from './support/ledger-lifecycle';
import { readSession, renewReadSession } from '../src/lib/data/read-session';
import { panelQueries as modelPanels } from '../src/lib/console/model/panels';
import { failedRuleQuery as pipelinesFailedRuleQuery, writeCostQuery } from '../src/lib/console/queries/pipelines';
import { dailyShardRates } from '../src/lib/console/pipelines/shard-rates';
import { nativeFailureMix } from '../src/lib/console/pipelines/failure-mix';
import { failureRuleRows, failureRules } from '../src/lib/console/failure-rules';
import { PIPELINES_QUERY_GROUPS } from '../src/lib/console/pipelines/query-groups';
import { slowestArticles } from '../src/lib/console/pipelines/slowest-articles';
import { PANEL_QUERIES } from '../src/lib/console/machine/records';
import { rankedList } from '../src/lib/charts/d3/rankedList';
import { numberFormat } from './support/number-format';
import { councilActivity, councilJudges, councilHistory, councilPartCounts } from '../src/lib/console/council-runs';
import { orderedMatrixLayout } from '../src/lib/charts/ordered-matrix';
import { compactActivity, gardenerWait } from '../src/lib/console/operations/gardener-activity';
import {
	describeGardenerTasks, GARDENER_RECOVERIES, GARDENER_STOPS, gardenerHoverFacts, gardenerOutcomes, gardenerReports
} from '../src/lib/console/operations/gardener-reports';
import { RecoveryNoteSchema, StopReasonSchema } from '../../packages/common-contracts/src/schemas/gardener-fault.schema';
import { layoutGardenerAttempts } from '../src/lib/console/operations/layout-gardener-attempts';
import { ledgerColours } from '../src/lib/console/operations/ledger-colours';
import { compactionCoverage, compactionDays } from '../src/lib/console/operations/ledger-coverage';
import { ledgerDeviations } from '../src/lib/console/operations/ledger-deviations';
import {
	countLedgers, growthRows, ledgerSeries, ledgersForView, namedShare, stackLayers, storageTotals
} from '../src/lib/console/operations/ledger-storage';
import type { CompactWriteTrack } from '../src/lib/data/compact-file-writes';
import { nextScheduledSlot, parseCorpusRuns } from '../src/lib/console/operations/corpus-run-rows';
import { corpusFlowParts, deriveCorpusView, itemRectX } from '../src/lib/console/operations/corpus-charts';
import { corpusDayFlow } from '../src/lib/console/operations/corpus-day-flow';
import { corpusDayAges } from '../src/lib/console/operations/corpus-day-ages';
import { parseDailyCronMinutes } from '../src/lib/server/config';
import type { DeclaredPanelQuery } from '../src/lib/console/queries/declared-query';

const PRESETS = [3, 7, 30] as const;

/** A windowed item question whose answer tells the fixture's rows apart; no panel asks it. */
const itemWindowQuery = {
	name: 'itemWindowQuery', ledger: 'item-health',
	columns: ['date', 'source_id', 'prefill_ms', 'input_tokens', 'cached_tokens', 'decode_ms', 'output_tokens'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

test('corpus chart derivation splits additions from removals, collapses wide windows to daily grain, and computes next scheduled slot', () => {
	const base = {
		date: '2026-12-06', digest_date: '2026-12-06', run_id: '2026-12-06-1', attempt: 1,
		observed_at_utc: '2026-12-06T21:25:50Z', trigger: 'scheduled', status: 'applied', input_coverage: 'read',
		rows_before: 0, rows_after: 59, new_rows: 55, evicted_rows: 0, stored_bytes: 220880,
		rotation_month: '2026-12', capacity_rows: 5000, month_target_rows: 500, month_replaced_after: 0,
		observed_items: 80, eligible_articles: 59, invalid_items: 0,
		fetch_failed_items: 6, extract_failed_items: 14, quality_rejected_items: 1, truncated_candidates: 0
	};
	const failed = {
		...base, date: '2026-12-07', run_id: '2026-12-07-2', observed_at_utc: '2026-12-07T02:38:00Z',
		status: 'failed', input_coverage: 'not_read', fault_reason: 'write_failed',
		rows_before: null, rows_after: null, new_rows: null, evicted_rows: null, stored_bytes: null,
		rotation_month: null, capacity_rows: null, month_target_rows: null, month_replaced_after: null,
		observed_items: null, eligible_articles: null, invalid_items: null,
		fetch_failed_items: null, extract_failed_items: null, quality_rejected_items: null, truncated_candidates: null
	};
	const parsed = parseCorpusRuns([base, { ...base, attempt: 2, observed_at_utc: '2026-12-06T22:37:17Z', new_rows: 45, observed_items: 67, fetch_failed_items: 6, extract_failed_items: 13, quality_rejected_items: 0 }, failed, { ...base, attempt: 0 }]);
	expect(parsed.ignored).toBe(1);

	const byRun = deriveCorpusView({
		runs: parsed.runs, calendar: ['2026-12-06', '2026-12-07'], unavailableDays: [],
		requestedGrain: 'run', plotWidth: 700, minBarSlotPx: 5
	});
	expect(byRun.effectiveGrain).toBe('run');
	expect(byRun.items).toHaveLength(3);
	expect(byRun.hasUncounted).toBe(true);
	expect(byRun.totals).toEqual({ total: 3, updated: 2, unchanged: 0, contended: 0, failed: 1 });
	// Two runs one day and one the next still draw bars of one width.
	expect(itemRectX(2, 1, 0, 1, byRun.peakRuns, 0, 700).w).toBe(itemRectX(2, 0, 0, 2, byRun.peakRuns, 0, 700).w);
	// Removals a run's additions do not cover are shown apart from swaps.
	expect(corpusFlowParts({ newRows: 2, evictedRows: 5, unreplacedRows: 3 })).toEqual({ replaced: 2, grown: 0, unreplaced: 3 });
	expect(corpusFlowParts({ newRows: 9, evictedRows: 4, unreplacedRows: 0 })).toEqual({ replaced: 4, grown: 5, unreplaced: 0 });

	// A running day compares with the day before up to the same hour.
	const at = (date: string, time: string, newRows: number) => ({
		...base, date, run_id: `${date}-${time}`, observed_at_utc: `${date}T${time}:00Z`, new_rows: newRows
	});
	const twoDays = parseCorpusRuns([
		at('2026-12-05', '08:00', 10), at('2026-12-05', '23:00', 40), { ...at('2026-12-06', '09:00', 2), evicted_rows: 5 }
	]).runs;
	const calendar = ['2026-12-05', '2026-12-06'];
	const running = corpusDayFlow(twoDays, calendar, null, '2026-12-06')!;
	expect(running.now).toMatchObject({ day: '2026-12-06', added: 2, removed: 5, quality: 1 });
	expect(running.before).toMatchObject({ day: '2026-12-05', added: 10 });
	expect(running.beforeLabel).toBe('5 Dec by 09:00 UTC');
	expect(corpusDayFlow(twoDays, calendar, '2026-12-06', '2026-12-07')!.before?.added).toBe(50);
	const dayByDay = deriveCorpusView({
		runs: twoDays, calendar, unavailableDays: [], requestedGrain: 'day', plotWidth: 700, minBarSlotPx: 5
	});
	expect(dayByDay.items.map((item) => item.unreplacedRows)).toEqual([0, 3]);

	const byDay = deriveCorpusView({
		runs: parsed.runs, calendar: ['2026-12-06', '2026-12-07'], unavailableDays: [],
		requestedGrain: 'day', plotWidth: 700, minBarSlotPx: 5
	});
	expect(byDay.items).toHaveLength(2);
	expect(byDay.items[0]!.newRows).toBe(100);
	expect(byDay.items[0]!.unreplacedRows).toBe(0);

	// Each day's age comes from its last run that recorded one; older receipts carry none.
	const aged = { ...base, age_days_min: 0, age_days_p25: 1, age_days_median: 2.5, age_days_p75: 4, age_days_max: 9 };
	const ageRuns = parseCorpusRuns([aged, { ...aged, attempt: 2, observed_at_utc: '2026-12-06T22:00:00Z', age_days_max: 12 }, failed]);
	expect(corpusDayAges(ageRuns.runs, ['2026-12-06', '2026-12-07'])).toEqual([
		{ day: '2026-12-06', articles: 59, min: 0, p25: 1, median: 2.5, p75: 4, max: 12 }
	]);
	expect(parseCorpusRuns([{ ...aged, age_days_median: -1 }]).ignored).toBe(1);

	const wideDays = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
	expect(deriveCorpusView({
		runs: [], calendar: wideDays, unavailableDays: [],
		requestedGrain: 'run', plotWidth: 700, minBarSlotPx: 5
	}).autoCollapsed).toBe(true);

	// A 360px phone (~240px plot) keeps By run for <=14D at the harvester's real peak of 13
	// runs a day; only >=30D or runs thinner than half a pixel fall back to daily totals.
	const mobile14 = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
	const runsOnDay = (count: number) => parseCorpusRuns(Array.from({ length: count }, (_, i) => ({
		...base, date: '2026-12-06', run_id: `2026-12-06-${i + 1}`, attempt: i + 1,
		observed_at_utc: `2026-12-06T${String(i % 24).padStart(2, '0')}:00:00Z`
	}))).runs;
	const phoneView = (count: number) => deriveCorpusView({
		runs: runsOnDay(count), calendar: mobile14, unavailableDays: [],
		requestedGrain: 'run', plotWidth: 240, minBarSlotPx: 5
	});
	expect(phoneView(13).effectiveGrain).toBe('run');
	expect(phoneView(13).autoCollapsed).toBe(false);
	expect(phoneView(40).effectiveGrain).toBe('day');
	expect(phoneView(40).autoCollapsed).toBe(true);

	// Every bar of a crowded day stays inside its own day slot.
	const slot = 240 / 14;
	for (let index = 0; index < 13; index++) {
		const bar = itemRectX(14, 5, index, 13, 13, 0, 240);
		expect(bar.x).toBeGreaterThanOrEqual(5 * slot);
		expect(bar.x + bar.w).toBeLessThanOrEqual(6 * slot);
	}

	const slots = parseDailyCronMinutes("  schedule:\n    - cron: '20 2 * * *'\n    - cron: '20 20 * * *'\n");
	expect(slots).toEqual([140, 1220]);
	expect(nextScheduledSlot(Date.parse('2026-12-07T19:00:00Z'), slots)).toBe('7 Dec 20:20 UTC');
	expect(nextScheduledSlot(Date.parse('2026-12-07T21:00:00Z'), slots)).toBe('8 Dec 02:20 UTC');
});

test('Council keeps judge widths, older digests and retries separate on the UTC execution axis', () => {
	const prep: Row = {
		date: '2026-11-23', run_id: '2026-11-24-45335697395', attempt: 2,
		judge_id: 'example-judge', started_at: '2026-11-24T23:57:00Z', evaluation_step: 'select_judge_work',
		work_part_index: null, work_part_count: 2, outcome: 'completed'
	};
	const part = { ...prep, evaluation_step: 'evaluate_work_part', work_part_index: 0 };
	const older = { ...prep, date: '2026-11-20', started_at: '2026-11-25T00:01:00Z',
		evaluation_step: 'combine_judge_results', outcome: 'nothing_to_do' };
	const history = councilHistory([prep, part, part, older,
		{ ...part, attempt: 1, work_part_index: 1, started_at: '2026-11-24T00:02:00Z' },
		{ ...prep, judge_id: 'other-judge', work_part_count: 3 },
		{ ...part, judge_id: 'other-judge', work_part_count: 3, work_part_index: 2, outcome: 'stopped_on_deadline' },
		{ ...prep, judge_id: 'quiet-judge', work_part_count: 0, outcome: 'nothing_to_do' }
	]);
	const judges = councilJudges(history.attempts, { start: '2026-11-24', end: '2026-11-25' });
	expect(judges.map(({ judge }) => judge)).toEqual(['example-judge', 'other-judge', 'quiet-judge']);
	const [retryOne, retryTwo] = judges[0].days.get('2026-11-24')!;
	expect([retryOne.attempt.attempt, retryTwo.attempt.attempt]).toEqual([1, 2]);
	expect(councilPartCounts(retryTwo)).toMatchObject({ completed: 1, reported: 1, unreported: 1 });
	expect(judges[0].days.get('2026-11-25')).toMatchObject([{ digest: older.date, combine: 'nothing_to_do' }]);
	const anotherJudge = judges[1].days.get('2026-11-24')![0];
	expect(anotherJudge.expected).toBe(3);
	expect(councilPartCounts(anotherJudge)).toMatchObject({ stopped_on_deadline: 1, unreported: 2 });
	expect(judges[2].days.get('2026-11-24')).toMatchObject([{ expected: 0, noWork: true }]);
	expect(councilJudges(history.attempts, { start: '2026-11-25', end: '2026-11-25' }).map(({ judge }) => judge))
		.toEqual(['example-judge']);
});

test('Council activity distinguishes reported steps, explicit no work, and silence by UTC step day', () => {
	const prep: Row = {
		date: '2026-11-20', run_id: '2026-11-24-45335697395', attempt: 1,
		judge_id: 'example-judge', started_at: '2026-11-24T23:57:00Z', evaluation_step: 'select_judge_work',
		work_part_index: null, work_part_count: 2, outcome: 'completed'
	};
	const history = councilHistory([
		prep,
		{ ...prep, started_at: '2026-11-25T00:01:00Z', evaluation_step: 'evaluate_work_part', work_part_index: 0, outcome: 'failed' },
		{ ...prep, started_at: '2026-11-25T00:01:00Z', evaluation_step: 'evaluate_work_part', work_part_index: 1, outcome: 'completed' },
		{ ...prep, started_at: '2026-11-24T23:59:00Z', evaluation_step: 'evaluate_work_part', work_part_index: 0, outcome: 'stopped_on_deadline' },
		{ ...prep, date: '2026-11-21', started_at: '2026-11-25T00:02:00Z', evaluation_step: 'combine_judge_results', work_part_count: 0, outcome: 'nothing_to_do' },
		{ ...prep, date: '2026-11-21', work_part_count: 0, outcome: 'nothing_to_do' },
		{ ...prep, judge_id: 'quiet-judge', work_part_count: 0, outcome: 'nothing_to_do' },
		{ ...prep, judge_id: 'historic-judge', started_at: '2026-11-23T23:57:00Z' },
		{ ...prep, judge_id: 'historic-judge', started_at: '2026-11-23T23:59:00Z',
			evaluation_step: 'evaluate_work_part', work_part_index: 0 }
	]);
	const lanes = councilActivity(history.attempts, ['2026-11-23', '2026-11-24', '2026-11-25']);
	expect(lanes.map(({ name, cells }) => [name, ...cells.map(({ state }) => state)])).toEqual([
		['Prepare work', 'reported', 'reported', 'unreported'],
		['Judge parts', 'reported', 'stopped', 'failed'],
		['Combine results', 'unreported', 'unreported', 'checked']
	]);
	expect(lanes[0].cells[0]).toHaveProperty('completionSwatch');
	expect(lanes[1].cells[0]).toEqual(lanes[0].cells[0]);
	expect(lanes[1].cells[2].text).toBe('Reported: Completed, Failed');
	expect(councilActivity(history.attempts, ['2026-11-25'], true)[0].cells[0].text)
		.toBe('No report returned; evidence is incomplete');
});

test('the compaction grid keeps the full UTC window and clips coarse milestones by write date', () => {
	const track = (period: CompactWriteTrack['period'], date: string, covers: string): CompactWriteTrack => ({
		period, candidates: 1, days: 7, spans: [], omitted: false, issues: [], undated: 0, notPacked: [],
		writes: [{ ledger: 'gardener', period, covers, writtenAt: Date.parse(date), runId: '2026-11-15-43688487431',
			attempt: 1, job: 'run-tasks', shard: 4, inputs: 2, rows: 18, bytes: 12_536 }]
	});
	const monthly = track('monthly', '2026-11-15T07:09:25Z', '2026-09');
	monthly.writes.push({ ...monthly.writes[0], ledger: 'run-shards', job: 'operator',
		writtenAt: Date.parse('2026-11-15T09:00:00Z') });
	const yearly = track('yearly', '2026-11-17T22:00:00Z', '2025');
	const viewport = { start: '2026-11-13', end: '2026-11-19' };
	const view = compactActivity({ monthly, yearly }, viewport, 7);
	expect(view.monthly).toMatchObject({ covers: '2026-09', job: 'operator' });
	expect(view.monthlyGroup.map(({ job }) => job)).toEqual(['operator']);
	expect(view.calendar).toHaveLength(7);
	expect(view.calendar[0]).toBe(viewport.start);
	expect(view.lanes[0].name).toBe('Monthly');
	expect(view.lanes[0].cells[0].draw).toBe(false);
	expect(view.lanes[0].cells[2]).toMatchObject({ state: 'complete', draw: true, text: '2 packs written' });
	expect(view.lanes[1].name).toBe('Yearly');
	expect(view.lanes[1].cells[4]).toMatchObject({ state: 'complete', draw: true, text: '1 pack written' });
	const narrow = { start: '2026-11-16', end: '2026-11-17' };
	const clipped = compactActivity({ monthly, yearly }, narrow, 2);
	expect(clipped.monthly).toBeNull();
	expect(clipped.latestMonthly).toMatchObject({ covers: '2026-09', job: 'operator' });
	expect(compactActivity({}, narrow, 2).calendar).toEqual([narrow.start, narrow.end]);
});

test('Gardener reconciles shards, daily verdicts, no-run vs unavailable days, and exception notes', () => {
	const artifact: Row = {
		date: '2026-11-15', run_id: '2026-11-15-43688487431', attempt: 1, job: 'run-tasks', shard: 0,
		task: 'workflow-artifacts', dry_run: true, stopped_because: 'ceiling', selected: 25, deleted: 10,
		work_ended_at: '2026-11-15T07:12:00Z', candidates_seen: 33, recovered: '[]'
	};
	const compact = { ...artifact, date: '2026-11-16', run_id: '2026-11-16-2', task: 'compact-gardener', dry_run: false,
		stopped_because: 'deferred', fault: 'packed-file-unreadable', resume_from: '2026-11-08',
		work_ended_at: '2026-11-16T00:01:00Z' };
	const complete = { ...compact, date: '2026-11-19', run_id: '2026-11-19-4',
		work_ended_at: '2026-11-19T00:01:00Z', duration_ms: 1079, stopped_because: 'exhausted',
		fault: null, resume_from: null };
	const { byDay } = gardenerReports([
		artifact,
		compact,
		{ ...compact, shard: 1 },
		{ ...compact, date: '2026-11-17', run_id: '2026-11-17-3', work_ended_at: '2026-11-17T00:01:00Z' },
		{ ...compact, task: 'prune-reports', stopped_because: 'ceiling', fault: null },
		{ ...compact, task: 'compact-articles', stopped_because: 'failed', fault: 'raised' },
		{ ...complete, recovered: '[{"note":"index-rebuilt","subject":"2026-09"}]' },
		{ ...complete, shard: 1, work_ended_at: '2026-11-19T00:02:00Z', recovered: '[]' }
	]);
	const calendar = ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
	const outcomes = gardenerOutcomes(calendar, byDay, {
		expectedShards: 2,
		unavailableDays: new Set(['2026-11-20'])
	});
	const [daily, failed, deferred, limit, recovery] = outcomes.lanes;
	expect(daily.cells.map(({ state }) => state)).toEqual([
		'partial', 'failed', 'partial', 'no-run', 'complete', 'unavailable'
	]);
	expect(outcomes.shardRow.columns[1]).toEqual({ cap: 'failed', segments: ['failed', 'deferred'] });
	expect(outcomes.shardRow.columns[4]).toEqual({ cap: 'complete', segments: ['recovered', 'complete'] });
	expect(outcomes.totals).toEqual({
		cleanDays: 1, partialDays: 2, alertDays: 2, unreadDays: 1, awaitingDays: 0, readableDays: 5
	});
	expect(describeGardenerTasks(byDay.get('2026-11-19') ?? [])).toMatchObject([
		{
			mark: 'complete',
			report: { shard: 0, task: 'compact-gardener', durationMs: 1079,
				recovery: [{ label: 'Existing file restored to index', subject: '2026-09' }] }
		},
		{ mark: 'complete', report: { shard: 1, task: 'compact-gardener', recovery: [] } }
	]);
	const hover = gardenerHoverFacts(outcomes.summaries, new Map([
		['2026-11-19', { monthlyCount: 2, monthlyLabel: 'September 2026', yearlyCount: 1, yearlyLabel: '2025', squashCount: 1 }]
	]));
	expect(hover[4]?.facts.map((fact) => ({ label: fact.label, swatchMark: fact.swatchMark }))).toEqual([
		{ label: 'Tasks finished', swatchMark: 'complete' },
		{ label: 'Attempts reported', swatchMark: undefined },
		{ label: 'Shards reported', swatchMark: 'complete' },
		{ label: 'Recovery', swatchMark: 'recovered' },
		{ label: 'Monthly rollup', swatchMark: 'monthly' },
		{ label: 'Yearly rollup', swatchMark: 'yearly' },
		{ label: 'History squash', swatchMark: 'squash' }
	]);
	expect(orderedMatrixLayout(36, 5)).toEqual({ cols: 2, rows: 3, cellPx: 10, gapPx: 2, widthPx: 22 });
	expect(orderedMatrixLayout(34, 12)).toEqual({ cols: 3, rows: 4, cellPx: 8, gapPx: 2, widthPx: 28 });
	expect(deferred.cells.map(({ draw }) => draw)).toEqual([false, true, true, false, false, false]);
	expect(deferred.cells[1]).toEqual({ state: 'deferred', draw: true, text: '2 task reports' });
	expect(failed.cells[1]).toEqual({ state: 'failed', draw: true, text: '1 task report' });
	expect(limit.cells[1]).toEqual({ state: 'limit', draw: true, text: '1 task report' });
	expect(activityNotesClean(outcomes.activityNotes[1])).toEqual([
		{ label: 'Task failed', value: 'compact articles: raised (1)', swatch: null },
		{ label: 'Deferred', value: 'compact gardener: Pack unreadable (2)', swatch: null },
		{ label: 'Limit reached', value: 'prune reports (1)', swatch: null }
	]);
	expect(outcomes.activityNotes[0]).toEqual([]);
	expect(failed.cells[2].draw).toBe(false);
	expect(byDay.get('2026-11-15')).toMatchObject([{ dryRun: true, checked: 33, selected: 25, deleted: 10 }]);
	expect(recovery.cells[4].draw).toBe(true);
});

test('Gardener keeps runs and retries separate and leaves a cross-midnight shard on its wake day', () => {
	const day = '2026-12-22';
	const nextDay = '2026-12-23';
	const task: Row = {
		date: day, run_id: `${day}-1`, attempt: 1, job: 'run-tasks', shard: 0, task: 'compact-gardener',
		work_ended_at: `${day}T20:00:00Z`, dry_run: false, stopped_because: 'exhausted', recovered: '[]'
	};
	const { byDay } = gardenerReports([
		{ ...task, stopped_because: 'failed', fault: 'raised' },
		{ ...task, attempt: 2, shard: 1, work_ended_at: `${day}T21:00:00Z` },
		{ ...task, run_id: `${day}-2`, work_ended_at: `${day}T23:59:00Z` },
		{ ...task, run_id: `${day}-2`, shard: 1, work_ended_at: `${nextDay}T00:01:00Z` }
	]);
	const [summary, next] = gardenerOutcomes([day, nextDay], byDay, { expectedShards: 2 }).summaries;
	expect(summary).toMatchObject({ runs: 3, state: 'failed', shardsReported: 4, expectedReports: 6 });
	expect(summary.attempts.map(({ key, state, shardStates }) => ({ key, state, shardStates }))).toEqual([
		{ key: `${day}-2/1`, state: 'complete', shardStates: ['complete', 'complete'] },
		{ key: `${day}-1/2`, state: 'partial', shardStates: ['missing', 'complete'] },
		{ key: `${day}-1/1`, state: 'failed', shardStates: ['failed', 'missing'] }
	]);
	expect(next.runs).toBe(0);
});

test('the console names every stop and recovery word the Gardener writes', () => {
	expect([...GARDENER_STOPS]).toEqual(StopReasonSchema.options);
	expect([...GARDENER_RECOVERIES]).toEqual(RecoveryNoteSchema.options);
});

test('Gardener widens a busy day instead of shrinking away its attempt matrices', () => {
	const attempts = Array.from({ length: 90 }, () => 1);
	attempts[88] = 7;
	const plot = layoutGardenerAttempts(1100, 24, attempts);
	expect(plot.width).toBeGreaterThan(1100);
	expect(plot.days[88].width).toBeGreaterThanOrEqual(7 * plot.pitch);
	expect(plot.days[88].width).toBeGreaterThan(plot.days[89].width);
	expect(plot.matrix.cols * plot.matrix.rows).toBeGreaterThanOrEqual(24);
	expect(plot.matrix.widthPx).toBeLessThan(plot.pitch);
});

function activityNotesClean(lines: unknown) { return lines; }

test('a finished empty yearly pack check does not end the wait for usable Gardener evidence', () => {
	const day = '2026-11-17';
	const window = { start: day, end: day };
	const empty: CompactWriteTrack = { period: 'yearly', candidates: 0, days: 1, spans: [], omitted: false,
		issues: [], writes: [], undated: 0, notPacked: [] };
	const first = { yearly: empty };
	expect(gardenerWait(first, 'pending', compactActivity(first, window, 1))).toEqual({
		parts: ['monthly pack check', 'task reports'], reserve: true
	});

	expect(gardenerWait(first, { state: 'quiet' }, compactActivity(first, window, 1))).toEqual({
		parts: ['monthly pack check'], reserve: false
	});
});

test('Judgement intersects the displayed digest window with packed history and opens only the selected run and attempt', async ({}, info) => {
	const root = info.outputPath('judge-history');
	const date = '2026-08-18';
	const legacy = { date: '2026-08-17', run_id: '2026-08-20-1', attempt: 1, judge_model: 'first-judge' };
	const currentRun = { date, run_id: '2026-08-20-10' };
	const staleAttempt = { ...currentRun, attempt: 1, pairs_drawn: 11, pairs_returned: 7, judge_model: 'first-judge' };
	const selectedRow = {
		...currentRun, attempt: 2, pairs_drawn: 8, pairs_returned: 6, judge_model: 'second-judge',
		sample_tp: 2, sample_fp: 1, sample_fn: 0, sample_tn: 1, score_psi: 0, runners_reported: 1
	};
	const olderRun = {
		...selectedRow, run_id: '2026-08-20-9', attempt: 4, pairs_drawn: 50, pairs_returned: 46,
		sample_tp: null, sample_fp: null, sample_fn: null, sample_tn: null, score_psi: null, runners_reported: null
	};
	await buildRows(root, 'threshold-history', [
		{ covers: legacy.date, rows: [legacy] },
		{ covers: date, rows: [olderRun, selectedRow] },
		{ covers: '2026-08-19', rows: [] },
		{ covers: '2026-08-20', rows: [] },
		{ covers: '2026-08-21', rows: [{ date: '2026-08-21', run_id: '2026-08-21-1', attempt: 1, score_psi: 0.8 }] }
	]);
	const queries = createQueryWindow(diskDoor(root), PRESETS.length);
	const ledger = judgeHistoryQuery.ledger;
	const reach = (await queries.routeReach([ledger])).ledgers[ledger]!;
	const range = judgeRange({ start: '2026-08-16', end: '2026-08-20' }, reach)!;
	expect(range).toEqual({ from: legacy.date, to: '2026-08-20', days: 4, asked: 5 });
	const history = await queries.sliceOnce(judgeHistoryQuery, range);
	expect(history.state).toBe('ok');
	const readings = latestJudgeReadings([...history.rows, staleAttempt]);
	expect([...readings.keys()].sort()).toEqual([legacy.date, date]);
	const calendar = [legacy.date, date, '2026-08-19', '2026-08-20'];
	const { changes } = judgeModelRule(calendar, readings);
	expect(changes).toHaveLength(1);
	expect(changes[0]).toMatchObject({ date, kind: 'settings' });
	expect(changes[0]!.words).toContain(legacy.judge_model);
	expect(changes[0]!.words).toContain(selectedRow.judge_model);
	expect(judgeModelRule(calendar.slice(1), readings).changes).toEqual([]);
	expect(selectedJudgeDate(calendar, null, readings)).toBe(date);
	expect(selectedJudgeDate(calendar, legacy.date, readings)).toBe(legacy.date);
	expect(selectedJudgeDate(calendar.slice(1), legacy.date, readings)).toBe(date);
	const selected = readings.get(date)!;
	expect(selected.identity).toEqual({ date, run: currentRun.run_id, attempt: 2 });
	expect(judgeCoverage(selected.cells).stack).toEqual([4, 2, 2]);
	expect(selected.cells.score_psi).toBe(0);
	expect(judgeCoverage(readings.get(legacy.date)!.cells).stack).toBeNull();
	const details = await queries.sliceOnce(judgeDayQuery, { from: date, to: date, days: 1, asked: 1 });
	expect(exactJudgeDay([...details.rows, staleAttempt], selected.identity)?.runners_reported).toBe(1);
	expect(exactJudgeDay([olderRun, staleAttempt], selected.identity)).toBeNull();
});

test('only Pipelines asks the shared failed-rule question and retains every recorded model stage', () => {
	expect(modelPanels).not.toHaveProperty('refusing-rule');
	expect(Object.values(modelPanels).flat().map((query) => query.name)).not.toContain('failedRuleQuery');
	expect(pipelinesFailedRuleQuery).toBe(failedRuleQuery);
	const rows: Row[] = ['summarize', 'label', 'visual-plan'].map((stage) => ({
		date: '2030-06-14', stage, outcome: 'failed', code: 'model_reply', failed_rule: `${stage}-shape`
	}));
	const mix = nativeFailureMix(rows);
	expect(mix.stages).toEqual(['label', 'summarize', 'visual-plan']);
	for (const stage of mix.stages) {
		const ranking = failureRules(failureRuleRows(rows), { start: '2030-06-14', end: '2030-06-14' }, stage);
		expect(ranking.failed).toBe(1);
		expect(ranking.reasons).toEqual([{ key: `rule:${stage}-shape`, label: `Rule: ${stage}-shape`, count: 1, daily: [1], last: '2030-06-14' }]);
	}
});

test('native throughput uses the same nearest-rank readings for a day and its single run', () => {
	const date = '2030-06-14';
	const rows: Row[] = [10, 100].map((rate) => ({
		date, run_id: `${date}-1`, input_tokens: 100, cached_tokens: 0,
		output_tokens: 100, prefill_ms: 100_000 / rate, decode_ms: 200_000 / rate
	}));
	const [day] = modelThroughput(rows, { start: date, end: date });
	expect(day.items).toBe(2);
	expect(day.read).toEqual({ min: 10, p25: 10, median: 100, p75: 100, max: 100 });
	expect(day.write).toEqual({ min: 5, p25: 5, median: 50, p75: 50, max: 50 });
	expect(day.runs).toEqual([{ runId: `${date}-1`, read: 100, write: 50 }]);
	expect(day.readTps).toBeCloseTo(200 / 11);
	expect(day.writeTps).toBeCloseTo(200 / 22);
});

test('native throughput keeps separate run populations and excludes an incomplete paired reading', () => {
	const date = '2030-06-14';
	const rows: Row[] = [10, 100, 20, 200].map((rate, index) => ({
		date, run_id: `${date}-${index < 2 ? 1 : 2}`, input_tokens: 100, cached_tokens: 0,
		output_tokens: 100, prefill_ms: 100_000 / rate, decode_ms: 200_000 / rate
	}));
	rows.push({ ...rows[0], prefill_ms: 1, decode_ms: null });
	const [day] = modelThroughput(rows, { start: date, end: date });
	expect(day.items).toBe(4);
	expect(day.read.median).toBe(100);
	expect(day.write.median).toBe(50);
	expect(day.runs).toEqual([
		{ runId: `${date}-1`, read: 100, write: 50 },
		{ runId: `${date}-2`, read: 200, write: 100 }
	]);
	expect(modelThroughput(rows, { start: '2030-06-15', end: '2030-06-15' })).toEqual([]);
});

test('build-time throughput keeps interpolated readings without changing its weighted totals', () => {
	const date = '2030-06-14';
	const row = (run: string, prefill: string, input: string, decode: string, output: string) => ({
		date, run_id: run, prefill_ms: prefill, input_tokens: input,
		cached_tokens: '100', decode_ms: decode, output_tokens: output
	});
	const [day] = throughputWithin(new Map([[date, [
		row(`${date}-1`, '1000', '1100', '2000', '100'),
		row(`${date}-1`, '3000', '1600', '1000', '100'),
		row(`${date}-2`, '1000', '600', '1000', '50')
	]]]), new Map(), { start: date, end: date });
	expect(day.readTps).toBe(600);
	expect(day.writeTps).toBe(62.5);
	expect(day.items).toBe(3);
	expect(day.read).toEqual({ min: 500, p25: 500, median: 500, p75: 750, max: 1000 });
	expect(day.write).toEqual({ min: 50, p25: 50, median: 50, p75: 75, max: 100 });
	expect(day.runs).toEqual([
		{ runId: `${date}-1`, read: 750, write: 75 },
		{ runId: `${date}-2`, read: 500, write: 50 }
	]);
});

/** A named, bounded day fixture; numeric and boolean cells really enter Parquet. */
function item(day: string, source = 'fixture-source'): Row {
	return {
		date: day, run_id: `${day}-10`, machine_job: null, machine_shard: 0,
		prefill_ms: 1000, input_tokens: 300, cached_tokens: 100,
		decode_ms: 2000, output_tokens: 80,
		stage: 'fetch', outcome: 'failed', code: 'http_rate_limited', failed_rule: 'reply_shape',
		source_id: source, tier: 1
	};
}

function host(day: string): Row {
	return {
		version: '2026-10-10', date: day, run_id: `${day}-10`, job: 'work',
		pipeline_name: null, task_name: null, shard: 0,
		fingerprint: '0123456789abcdef', fingerprint_version: 2,
		unit_id: 'e0d16ee0-85e9-54c9-8581-855fe862dc20', attempt: 1,
		cpu_model: 'machine-a', l3_cache_bytes: 32 * 2 ** 20, cpu_logical_processors: 8,
		cores: null, threads: null, mhz_max: null, mhz_at_probe: null
	};
}

async function writeWindowLedgers(root: string): Promise<void> {
	await buildRows(root, 'item-health', [
		{ covers: '2026-09-24', rows: [item('2026-09-24')] },
		{ covers: '2026-09-25', rows: [item('2026-09-25')] },
		{ covers: '2026-09-26', rows: [item('2026-09-26', 'source-b')] }
	]);
	await buildRows(root, 'host-fingerprint', [
		{ covers: '2026-09-24', rows: [host('2026-09-24')] },
		{ covers: '2026-09-25', rows: [host('2026-09-25')] }
	]);
	await buildRows(root, 'summary-quality-evals', [
		{
			covers: '2026-09-25', rows: [{
				date: '2026-09-25', run_id: '2026-09-25-10', model_id: 'fixture-model',
				summary_words: 80, source_words_before_cap: 600, source_words: 400, compression: 0.2
			}]
		},
		{
			covers: '2026-09-26', rows: [{
				date: '2026-09-26', run_id: '2026-09-26-10', model_id: 'fixture-model',
				summary_words: 90, source_words_before_cap: 800, source_words: 600, compression: 0.15
			}]
		}
	]);
}

function diskDoor(root: string): PanelDoor {
	return {
		reach: (ledger) => reachFromDisk(root, ledger),
		rows: (ledger, options) => sliceFromDisk(root, ledger, options)
	};
}

function asRange(value: Range | LedgerReach): Range {
	expect('from' in value).toBe(true);
	if (!('from' in value)) throw new Error(`expected a range, got ${value.state}`);
	return value;
}

test('the count capability reads numeric and unknown rows and keeps unavailable states distinct', async ({}, info) => {
	const root = info.outputPath('manifest-counts');
	const options = { columns: ['date', 'run_id', 'shards'], from: '2026-10-11', to: '2026-10-11' };
	expect(await sliceFromDisk(root, 'run-shards', options)).toEqual({
		state: 'missing', rows: [], fault: 'not-packed'
	});
	await buildRows(root, 'run-shards', []);
	expect((await sliceFromDisk(root, 'run-shards', options)).state).toBe('quiet');
	const rows = [
		{ date: '2026-10-11', run_id: '2026-10-11-1', shards: 3 },
		{ date: '2026-10-11', run_id: '2026-10-11-2', shards: null }
	];
	await buildRows(root, 'run-shards', [{ covers: '2026-10-11', rows }]);
	const answer = await sliceFromDisk(root, 'run-shards', options);
	expect(answer.state).toBe('ok');
	expect(answer.rows).toEqual(rows);
	const file = path.join(root, 'compact', 'run-shards', 'daily', '2026', '10', '11.parquet');
	rmSync(file);
	expect(await sliceFromDisk(root, 'run-shards', options)).toEqual({
		state: 'unreachable', rows: [], at: '2026-10-11', fault: 'file-missing'
	});
});

test('UTC windows are inclusive across leap days and clamp at the ledger first day', () => {
	expect(windowRange(3, '2024-03-01', '2024-02-01')).toEqual({
		from: '2024-02-28', to: '2024-03-01', days: 3, asked: 3
	});
	expect(windowRange(30, '2026-01-02', '2025-12-31')).toEqual({
		from: '2025-12-31', to: '2026-01-02', days: 3, asked: 30
	});
	for (const asked of [0, -1, 1.5, NaN, Infinity]) {
		expect(() => windowRange(asked, '2026-09-26', '2026-09-24')).toThrow('asked');
	}
	expect(() => windowRange(2, '2026-02-30', '2026-01-01')).toThrow('through');
	expect(() => windowRange(2, '2026-03-01', '2026-02-30')).toThrow('first');
	expect(() => windowRange(2, '2026-09-24', '2026-09-25')).toThrow('first');
});

test('each span uses the shared data end and widest takes the explicitly passed presets', () => {
	const reach: RouteReach = {
		through: '2026-09-26',
		ledgers: {
			'run-shards': { state: 'ok', first: '2026-08-01', through: '2026-09-28', lastRows: null, fault: null },
			'item-health': { state: 'ok', first: '2026-08-01', through: '2026-09-26', lastRows: null, fault: null },
			'summary-quality-evals': { state: 'ok', first: '2026-08-01', through: '2026-09-28', lastRows: null, fault: null }
		}
	};
	expect(rangeFor(itemWindowQuery, 3, reach, PRESETS)).toEqual({
		from: '2026-09-24', to: '2026-09-26', days: 3, asked: 3
	});
	expect(rangeFor({ ...itemWindowQuery, span: 'newest-day' }, 3, reach, PRESETS)).toEqual({
		from: '2026-09-26', to: '2026-09-26', days: 1, asked: 1
	});
	expect(rangeFor(runShardsQuery, 3, reach, [7, 14])).toEqual({
		from: '2026-09-13', to: '2026-09-26', days: 14, asked: 14
	});
	expect(rangeFor(runShardsQuery, 3, reach, [4, 21])).toEqual({
		from: '2026-09-06', to: '2026-09-26', days: 21, asked: 21
	});
	expect(() => rangeFor(runShardsQuery, 3, reach, [])).toThrow('window_presets');
	expect(() => rangeFor(runShardsQuery, 3, reach, [0])).toThrow('window_presets');
	expect(() => rangeFor(runShardsQuery, 0, reach, PRESETS)).toThrow('preset');
	expect(() => rangeFor(platformMixQuery, 3, reach, PRESETS)).toThrow('host-fingerprint');
});

test('the real three-ledger door anchors at the oldest end and asks each ledger only from its first', async ({}, info) => {
	const root = info.outputPath('window-ledgers');
	await writeWindowLedgers(root);
	const reader = createQueryWindow(diskDoor(root));
	const reach = await reader.routeReach(['item-health', 'host-fingerprint', 'summary-quality-evals']);
	expect(reach.through).toBe('2026-09-25');
	const healthRange = asRange(rangeFor(itemWindowQuery, 3, reach, PRESETS));
	const scoreRange = asRange(rangeFor(summaryLengthQuery, 3, reach, PRESETS));
	expect(healthRange).toEqual({ from: '2026-09-24', to: '2026-09-25', days: 2, asked: 3 });
	expect(scoreRange).toEqual({ from: '2026-09-25', to: '2026-09-25', days: 1, asked: 3 });
	const health = await reader.sliceOnce(itemWindowQuery, healthRange);
	const score = await reader.sliceOnce(summaryLengthQuery, scoreRange);
	const machines = await reader.sliceOnce(platformMixQuery, asRange(rangeFor(platformMixQuery, 3, reach, PRESETS)));
	expect(health.state).toBe('ok');
	expect(health.rows).toEqual(['2026-09-24', '2026-09-25'].map((date) => ({
		date, source_id: 'fixture-source', prefill_ms: 1000, input_tokens: 300,
		cached_tokens: 100, decode_ms: 2000, output_tokens: 80
	})));
	expect(score.rows).toEqual([{
		date: '2026-09-25', run_id: '2026-09-25-10', model_id: 'fixture-model',
		summary_words: 80, compression: 0.2
	}]);
	expect(machines.rows).toEqual(['2026-09-24', '2026-09-25'].map(host));
	expect(platformMixQuery.columns).toEqual([
		'version', 'date', 'run_id', 'job', 'pipeline_name', 'task_name', 'shard', 'fingerprint', 'fingerprint_version',
		'unit_id', 'attempt', 'cpu_model', 'l3_cache_bytes', 'cpu_logical_processors',
		'cores', 'threads', 'mhz_max', 'mhz_at_probe'
	]);
});

test('item-only timing panels share the newest article day despite lagging hardware records', async ({}, info) => {
	const root = info.outputPath('consistent-article-window');
	const day = '2026-09-26';
	const article = (run: string, item: string, shard: number, ms: number | null): Row => ({
		date: day, run_id: `${day}-${run}`, item_id: item, source_id: 'source', machine_shard: shard, item_total_ms: ms,
		analyze_ms: null, summarize_ms: null, faithfulness_ms: null, stage_gap_ms: null, queue_wait_ms: null
	});
	await buildRows(root, 'item-health', [
		{ covers: '2026-09-24', rows: [item('2026-09-24')] },
		{ covers: '2026-09-25', rows: [item('2026-09-25')] },
		{ covers: day, rows: [article('9', 'older', 0, 99000), article('10', 'short', 0, 2000),
			article('10', 'long', 1, 4000), article('10', 'missing', 2, null)] }
	]);
	await buildRows(root, 'host-fingerprint', [{ covers: '2026-09-25', rows: [host('2026-09-25')] }]);
	await buildRows(root, 'run-shards', [{
		covers: '2026-09-24', rows: [{ date: '2026-09-24', run_id: '2026-09-24-10', shards: 3 }]
	}]);
	await buildRows(root, 'summary-quality-evals', [{
		covers: '2026-09-25', rows: [{ date: '2026-09-25', run_id: '2026-09-25-10', model_id: 'fixture-model' }]
	}]);
	const reader = createQueryWindow(diskDoor(root));
	const reaches = await Promise.all(PIPELINES_QUERY_GROUPS.map((group) => reader.routeReach(group.ledgers)));
	const timeline = PIPELINES_QUERY_GROUPS[0].queries.find((query) => query.name === 'runTimelineQuery')!;
	const ranking = PIPELINES_QUERY_GROUPS[1].queries[0];
	const timelineRange = asRange(rangeFor(timeline, 7, reaches[0], PRESETS));
	const rankingRange = asRange(rangeFor(ranking, 7, reaches[1], PRESETS));
	const tailRange = asRange(rangeFor(PIPELINES_QUERY_GROUPS[1].queries[1], 7, reaches[1], PRESETS));
	const writeRange = asRange(rangeFor(PIPELINES_QUERY_GROUPS[2].queries[0], 7, reaches[2], PRESETS));
	expect(timelineRange.to).toBe(day);
	expect(rankingRange).toEqual({ from: day, to: day, days: 1, asked: 1 });
	expect(tailRange).toEqual({ from: '2026-09-24', to: day, days: 3, asked: 7 });
	expect(writeRange.to).toBe('2026-09-25');
	const answer = await reader.sliceOnce(ranking, rankingRange);
	expect(answer.state).toBe('ok');
	const view = slowestArticles(answer.rows, numberFormat);
	expect(view.run).toBe(`${day}-10`);
	expect(view.unmeasured).toBe(1);
	expect(view).toMatchObject({ medianSeconds: 3, measured: 2 });
	expect(view.rows.map((row) => [row.label, row.value])).toEqual([['long - source', 4]]);
	expect(rankedList(view.rows, { max: 1 })?.rows.map((row) => row.label)).toEqual(['long - source']);
	expect(view.rows.every((row) => row.segments === undefined)).toBe(true);
	for (const id of ['machine-cards', 'processor-lost', 'disk-reads', 'slowest-articles']) expect(PANEL_QUERIES).not.toHaveProperty(id);
	expect(PANEL_QUERIES['article-cost'].map((query) => query.name)).toEqual(['readyTaskQuery']);
});

test('structured fetch predicates cross the real door rather than filtering the answer afterward', async ({}, info) => {
	const root = info.outputPath('fetch-predicate');
	await buildRows(root, 'item-health', [{
		covers: '2026-09-25',
		rows: [item('2026-09-25'), { ...item('2026-09-25'), stage: 'publish', outcome: 'ok', code: null }]
	}]);
	const reader = createQueryWindow(diskDoor(root));
	const reach = await reader.routeReach(['item-health']);
	const answer = await reader.sliceOnce(feedsFailedQuery, asRange(rangeFor(feedsFailedQuery, 3, reach, PRESETS)));
	expect(answer.rows).toEqual([{
		date: '2026-09-25', source_id: 'fixture-source', stage: 'fetch', outcome: 'failed',
		code: 'http_rate_limited', tier: 1
	}]);
});

test('unavailable reaches have no day and lead to no slice; empty and missing ledgers are distinct', async ({}, info) => {
	const root = info.outputPath('unavailable-reaches');
	await buildRows(root, 'host-fingerprint', []);
	await buildRows(root, 'item-health', [{ covers: '2026-09-25', rows: [item('2026-09-25')] }]);
	const index = path.join(root, 'compact', 'item-health', 'index', 'daily.json');
	writeFileSync(index, '{not valid JSON}\n');
	let calls = 0;
	const door = diskDoor(root);
	const reader = createQueryWindow({
		reach: door.reach,
		rows: (ledger, options) => { calls += 1; return door.rows(ledger, options); }
	});
	const reach = await reader.routeReach(['item-health', 'host-fingerprint', 'summary-quality-evals']);
	expect(reach.through).toBeNull();
	expect(reach.ledgers['item-health']).toEqual({ state: 'unreachable' });
	expect(reach.ledgers['host-fingerprint']).toEqual({ state: 'quiet' });
	expect(reach.ledgers['summary-quality-evals']).toEqual({ state: 'missing', fault: 'not-packed' });
	for (const query of [itemWindowQuery, platformMixQuery, summaryLengthQuery]) {
		const range = rangeFor(query, 3, reach, PRESETS);
		if ('from' in range) await reader.sliceOnce(query, range);
		expect(range).toEqual(reach.ledgers[query.ledger]);
		expect('at' in range).toBe(false);
	}
	expect(calls).toBe(0);
});

test('a ledger starting after the common data end is quiet rather than an inverted range', () => {
	const reach: RouteReach = {
		through: '2026-09-24',
		ledgers: { 'item-health': { state: 'ok', first: '2026-09-25', through: '2026-09-26', lastRows: null, fault: null } }
	};
	expect(rangeFor(itemWindowQuery, 3, reach, PRESETS)).toEqual({ state: 'quiet' });
});

test('recent windows survive tab and preset changes; eviction and explicit retry read again', async ({}, info) => {
	const root = info.outputPath('held-range');
	await writeWindowLedgers(root);
	const door = diskDoor(root);
	let calls = 0;
	const reader = createQueryWindow({
		reach: door.reach,
		rows: (ledger, options) => { calls += 1; return door.rows(ledger, options); }
	}, 2);
	const wide = windowRange(3, '2026-09-26', '2026-09-24');
	const narrow = windowRange(1, '2026-09-26', '2026-09-24');
	const first = reader.sliceOnce(itemWindowQuery, wide);
	expect(reader.sliceOnce(itemWindowQuery, wide)).toBe(first);
	expect((await first).rows).toHaveLength(3);
	const next = reader.sliceOnce(itemWindowQuery, narrow);
	expect(next).not.toBe(first);
	expect((await next).rows).toHaveLength(1);
	const back = reader.sliceOnce(itemWindowQuery, wide);
	expect(back).toBe(first);
	await back;
	expect(calls).toBe(2);
	const otherShape = { ...itemWindowQuery, columns: ['source_id'] };
	expect((await reader.sliceOnce(otherShape, wide)).rows[0]).toEqual({ source_id: 'fixture-source' });
	expect(reader.sliceOnce(itemWindowQuery, wide)).toBe(first);
	expect(calls).toBe(3);
	const middle = windowRange(2, '2026-09-26', '2026-09-24');
	await reader.sliceOnce(itemWindowQuery, middle);
	const evicted = reader.sliceOnce(itemWindowQuery, narrow);
	expect(evicted).not.toBe(next);
	await evicted;
	expect(calls).toBe(5);
	reader.retryAsks([itemWindowQuery]);
	const retried = reader.sliceOnce(itemWindowQuery, wide);
	expect(retried).not.toBe(back);
	await retried;
	expect(calls).toBe(6);
	reader.retryAsks();
	await reader.sliceOnce(itemWindowQuery, wide);
	expect(calls).toBe(7);
});

test('missing and unreachable slices are retried using real repaired files, not cached empty successes', async ({}, info) => {
	const root = info.outputPath('repair-ledger');
	const reader = createQueryWindow(diskDoor(root));
	const range = windowRange(1, '2026-09-25', '2026-09-25');
	const missing = reader.sliceOnce(itemWindowQuery, range);
	expect(await missing).toEqual({ state: 'missing', rows: [], fault: 'not-packed' });
	await buildRows(root, 'item-health', [{ covers: '2026-09-25', rows: [item('2026-09-25')] }]);
	const file = path.join(root, 'compact', 'item-health', 'daily', '2026', '09', '25.parquet');
	const bytes = readFileSync(file);
	rmSync(file);
	const unreachable = reader.sliceOnce(itemWindowQuery, range);
	expect(unreachable).not.toBe(missing);
	expect(await unreachable).toEqual({ state: 'unreachable', rows: [], at: '2026-09-25', fault: 'file-missing' });
	writeFileSync(file, bytes);
	const repaired = reader.sliceOnce(itemWindowQuery, range);
	expect(repaired).not.toBe(unreachable);
	expect((await repaired).rows).toHaveLength(1);
	expect(reader.sliceOnce(itemWindowQuery, range)).toBe(repaired);
	expect((await reader.routeReach(['item-health'])).through).toBe('2026-09-25');
});

test('an explicit new read session invalidates same-endpoint answers and preserves new promises against old completions', async ({}, info) => {
	const root = info.outputPath('refreshed-rows');
	const refreshedRoot = info.outputPath('new-session-rows');
	await writeWindowLedgers(root);
	await buildRows(refreshedRoot, 'item-health', [{ covers: '2026-09-26', rows: [item('2026-09-26', 'refreshed-source')] }]);
	let currentRoot = root;
	const door: PanelDoor = {
		reach: (ledger) => reachFromDisk(currentRoot, ledger),
		rows: (ledger, options) => sliceFromDisk(currentRoot, ledger, options)
	};
	const range = windowRange(1, '2026-09-26', '2026-09-24');
	let release: () => void = () => { throw new Error('no held read'); };
	let hold = false;
	let waiting = false;
	const reader = createQueryWindow({
		...door,
		currentSession: readSession,
		rows: async (ledger, options) => {
			const rows = await door.rows(ledger, options);
			if (hold) await new Promise<void>((resolve) => { release = resolve; waiting = true; });
			return rows;
		}
	});
	const first = reader.sliceOnce(itemWindowQuery, range);
	expect(reader.heldSlice(itemWindowQuery, range)).toBeNull();
	expect((await first).rows[0].source_id).toBe('source-b');
	expect(reader.heldSlice(itemWindowQuery, range)).toBe(await first);
	currentRoot = refreshedRoot;
	expect(reader.sliceOnce(itemWindowQuery, range)).toBe(first);
	renewReadSession();
	expect(reader.heldSlice(itemWindowQuery, range)).toBeNull();
	const refreshed = reader.sliceOnce(itemWindowQuery, range);
	expect(refreshed).not.toBe(first);
	expect((await refreshed).rows[0].source_id).toBe('refreshed-source');

	reader.retryAsks();
	hold = true;
	const old = reader.sliceOnce(itemWindowQuery, range);
	await expect.poll(() => waiting).toBe(true);
	hold = false;
	renewReadSession();
	const newSession = reader.sliceOnce(itemWindowQuery, range);
	await newSession;
	release();
	await old;
	expect(reader.sliceOnce(itemWindowQuery, range)).toBe(newSession);
});

test('rejected promises preserve the real I/O error and do not poison a later ask', async ({}, info) => {
	const root = info.outputPath('rejected-promise');
	await writeWindowLedgers(root);
	const required = info.outputPath('required.txt');
	const door = diskDoor(root);
	const reader = createQueryWindow({
		reach: door.reach,
		rows: async (ledger, options) => { await readFile(required); return door.rows(ledger, options); }
	});
	const range = windowRange(1, '2026-09-25', '2026-09-25');
	const rejected = reader.sliceOnce(itemWindowQuery, range);
	await expect(rejected).rejects.toThrow('ENOENT');
	mkdirSync(path.dirname(required), { recursive: true });
	writeFileSync(required, 'ready\n');
	const repaired = reader.sliceOnce(itemWindowQuery, range);
	expect(repaired).not.toBe(rejected);
	expect((await repaired).rows).toHaveLength(1);
});

for (const failOld of [false, true]) {
	test(`an old range completing late cannot replace or evict the new promise (${failOld ? 'I/O error' : 'answer'})`, async ({}, info) => {
		const root = info.outputPath('overlapping-ranges');
		await writeWindowLedgers(root);
		const required = info.outputPath('required.txt');
		writeFileSync(required, 'ready\n');
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		const door = diskDoor(root);
		const reader = createQueryWindow({
			reach: door.reach,
			rows: async (ledger, options) => {
				const answer = await door.rows(ledger, options);
				if (options.from === '2026-09-24') {
					await gate;
					await readFile(required);
				}
				return answer;
			}
		});
		const wide = windowRange(3, '2026-09-26', '2026-09-24');
		const narrow = windowRange(1, '2026-09-26', '2026-09-24');
		const old = reader.sliceOnce(itemWindowQuery, wide);
		const current = reader.sliceOnce(itemWindowQuery, narrow);
		expect((await current).rows).toEqual([{
			date: '2026-09-26', source_id: 'source-b', prefill_ms: 1000,
			input_tokens: 300, cached_tokens: 100, decode_ms: 2000, output_tokens: 80
		}]);
		if (failOld) rmSync(required);
		release();
		if (failOld) await expect(old).rejects.toThrow('ENOENT');
		else expect((await old).rows).toHaveLength(3);
		expect(reader.sliceOnce(itemWindowQuery, narrow)).toBe(current);
		expect((await current).rows[0]?.date).toBe('2026-09-26');
	});
}

test('tally precedence keeps truthful partial missing and unreachable counts even while pending', () => {
	const quiet: LedgerReach = { state: 'quiet' };
	const missing: LedgerReach = { state: 'missing', fault: 'not-packed' };
	const unreachable: LedgerReach = { state: 'unreachable' };
	const ok: SliceResult = {
		state: 'ok', rows: [item('2026-09-25')], first: '2026-09-25', through: '2026-09-25', lostDays: [], setAside: {}
	};
	expect(tallyAsks(['pending', unreachable, missing, missing])).toEqual({ state: 'loading', missing: 2, unreachable: 1 });
	expect(tallyAsks([ok, unreachable, missing])).toEqual({ state: 'unreachable', missing: 1, unreachable: 1 });
	expect(tallyAsks([ok, quiet, missing])).toEqual({ state: 'missing', missing: 1, unreachable: 0 });
	expect(tallyAsks([quiet, quiet])).toEqual({ state: 'quiet', missing: 0, unreachable: 0 });
	expect(tallyAsks([quiet, ok])).toEqual({ state: 'ok', missing: 0, unreachable: 0 });
	expect(tallyAsks([])).toEqual({ state: 'quiet', missing: 0, unreachable: 0 });
});

test('newest run is dated and numerically ordered, including run ids beyond safe JS integers', () => {
	const rows: Row[] = [
		{ run_id: '2026-09-25-999' }, { run_id: '2026-09-26-9' },
		{ run_id: '2026-09-26-10' }, { run_id: '2026-09-26-10' }
	];
	expect(newestRunRows(rows)).toEqual(rows.slice(2));
	expect(compareRuns('2026-09-26-9007199254740993', '2026-09-26-9007199254740992')).toBe(1);
	expect(compareRuns('2026-09-27-1', '2026-09-26-100')).toBe(1);
	expect(() => compareRuns('2026-02-30-1', '2026-09-26-1')).toThrow('run_id');
	expect(newestRunRows([])).toEqual([]);
});

test('item-host joins use the execution keys, default only the empty legacy job, and count unmatched items', () => {
	const base = { ...item('2026-09-25'), attempt: 1 };
	const hosts = [
		host('2026-09-25'),
		{ ...host('2026-09-25'), job: 'assemble', cpu_model: 'machine-c' }
	];
	const items = [
		base, { ...base, machine_job: '' },
		{ ...base, machine_job: 'assemble' },
		{ ...base, machine_shard: 1 }, { ...base, machine_shard: null },
		{ ...base, date: '2026-09-26' }, { ...base, run_id: '2026-09-25-9' }
	];
	const joined = joinItemHosts(items, hosts);
	expect(joined.rows).toHaveLength(7);
	expect(joined.unmatched).toBe(4);
	expect(joined.rows.slice(0, 3).map((row) => row.host?.cpu_model)).toEqual(['machine-a', 'machine-a', 'machine-c']);
	expect(hostKey(base, true)).toBe(hostKey(hosts[0]));
	expect(() => hostKey({ ...base, machine_shard: false }, true)).toThrow('shard');
});

test('item-host joins keep task and attempt separate from the actual job, with a finite digest alias', () => {
	const day = '2026-09-25';
	const legacy = { ...host(day), attempt: 1 };
	const native = { ...host(day), pipeline_name: 'digest', task_name: 'work', job: 'actual-runner-job', attempt: 2 };
	const other = { ...native, pipeline_name: 'other', task_name: 'work' };
	const itemRow = { ...item(day), machine_pipeline_name: 'digest', machine_task_name: 'work' };
	const { rows } = joinItemHosts([
		{ ...itemRow, attempt: 1 }, { ...itemRow, attempt: 2 }, { ...itemRow, attempt: 3 },
		{ ...itemRow, attempt: 2, machine_pipeline_name: 'other' },
		{ ...itemRow, attempt: 1, machine_pipeline_name: 'other' }
	], [legacy, native, other]);
	expect(rows.map(row => row.host)).toEqual([legacy, native, null, other, null]);
});

test('legacy itemRates keeps independent read and write evidence and its absent-cache behavior', () => {
	expect(itemRates({ prefill_ms: '1000', input_tokens: '300', cached_tokens: '100', decode_ms: '2000', output_tokens: '80' }))
		.toEqual({ read: 200, write: 40 });
	expect(itemRates({ prefill_ms: '1000', input_tokens: '300', decode_ms: '', output_tokens: '80' }))
		.toEqual({ read: 300, write: null });
	expect(itemRates({ prefill_ms: '', input_tokens: '300', cached_tokens: '100', decode_ms: '2000', output_tokens: '80' }))
		.toEqual({ read: null, write: 40 });
	expect(itemRates({ prefill_ms: 'NaN', input_tokens: '300', decode_ms: 'Infinity', output_tokens: '80' }))
		.toEqual({ read: null, write: null });
});

test('comparable rates require all five cells, finite evidence and positive fresh input and output', () => {
	const row = item('2026-09-25');
	expect(qualifyingWork(row)).toEqual({ freshInput: 200, output: 80, readMsPerToken: 5, writeMsPerToken: 25 });
	for (const column of ['prefill_ms', 'input_tokens', 'cached_tokens', 'decode_ms', 'output_tokens']) {
		for (const absent of [null, '', ' ', Infinity, NaN, false]) {
			expect(qualifyingWork({ ...row, [column]: absent })).toBeNull();
		}
	}
	expect(qualifyingWork({ ...row, cached_tokens: 300 })).toBeNull();
	expect(qualifyingWork({ ...row, output_tokens: 0 })).toBeNull();
	expect(qualifyingWork({ ...row, prefill_ms: 0, decode_ms: 0 }))
		.toEqual({ freshInput: 200, output: 80, readMsPerToken: 0, writeMsPerToken: 0 });
	expect(finiteCell('0')).toBe(0);
	expect(finiteCell('')).toBeNull();
	expect(finiteCell(false)).toBeNull();
	expect(nearestRank([1, 2, 8, 10], 0.5)).toBe(8);
	expect(nearestRank([1, 2, 8, 10], 0.9)).toBe(10);
	expect(nearestRank([], 0.5)).toBeNull();
});

test('the failed-rule ranking asks only for what it draws', () => {
	expect(failedRuleQuery.columns).toEqual(['date', 'stage', 'outcome', 'code', 'failed_rule']);
});
test('completion-time questions read one extra filed day without widening the displayed window', () => {
	const found: RouteReach = { through: '2026-11-11', ledgers: {
		'item-health': { state: 'ok', first: '2026-11-09', through: '2026-11-11', lastRows: null, fault: null }
	} };
	expect(rangeFor(writeCostQuery, 1, found, [1])).toEqual({
		from: '2026-11-11', to: '2026-11-11', readFrom: '2026-11-10', days: 1, asked: 1
	});
	expect(rangeFor(writeCostQuery, 7, found, [7])).not.toHaveProperty('readFrom');
});

test('shard percentiles weight workers, not items, and exclude incomplete attempts', () => {
	const date = '2026-11-10';
	const row: Row = { date, run_id: `${date}-1`, attempt: 1, machine_shard: 0, shard_item_count: 1,
		item_started_at: `${date}T00:00:00Z`, item_ended_at: `${date}T00:01:00Z`, outcome: 'failed' };
	const rates = dailyShardRates([
		row,
		{ ...row, attempt: 2, shard_item_count: 2 },
		{ ...row, attempt: 2, shard_item_count: 2, outcome: 'ok', item_ended_at: `${date}T00:00:30Z` },
		{ ...row, machine_shard: 1, shard_item_count: 2 },
		{ ...row, machine_shard: 2, item_ended_at: null }
	], [date, '2026-11-11']);
	expect(rates).toEqual([
		{ date, complete: 2, recorded: 4, median: 2, p10: 1, p90: 2, p95: 2 },
		{ date: '2026-11-11', complete: 0, recorded: 0, median: null, p10: null, p90: null, p95: null }
	]);
});

test('coalesceLedgerQueries merges compatible asks into one explicit column union and isolates incompatible predicates or spans', async () => {
	const range: Range = { from: '2026-11-10', to: '2026-11-11', days: 2, asked: 2 };
	const shifted: Range = { from: '2026-11-11', to: '2026-11-11', readFrom: '2026-11-10', days: 1, asked: 1 };
	const newest: Range = { from: '2026-11-11', to: '2026-11-11', days: 1, asked: 1 };
	const qA: PanelQuery = { name: 'qA', ledger: 'item-health', columns: ['date', 'stage', 'outcome'], span: 'window' };
	const qB: PanelQuery = { name: 'qB', ledger: 'item-health', columns: ['date', 'analyze_ms'], span: 'window', previousFiledDay: true };
	const qFiltered: PanelQuery = {
		name: 'qFiltered', ledger: 'item-health', columns: ['date', 'source_id', 'stage'],
		where: [{ column: 'stage', op: '=', value: 'fetch' }], span: 'window'
	};
	const qNewest: PanelQuery = { name: 'qNewest', ledger: 'item-health', columns: ['run_id', 'item_total_ms'], span: 'newest-day' };
	const qOtherLedger: PanelQuery = { name: 'qOther', ledger: 'host-fingerprint', columns: ['date', 'cpu_model'], span: 'window' };

	const planned = planCoalescedGroups([
		{ id: 'a', query: qA, range },
		{ id: 'b', query: qB, range: shifted },
		{ id: 'filtered', query: qFiltered, range },
		{ id: 'newest', query: qNewest, range: newest },
		{ id: 'other', query: qOtherLedger, range }
	]);
	expect(planned).toHaveLength(4);
	expect(planned[0]!.needsProjection).toBe(true);
	expect(planned[0]!.query.columns).toEqual(['analyze_ms', 'date', 'outcome', 'stage']);
	expect(planned[0]!.asks.map((ask) => ask.id)).toEqual(['a', 'b']);
	expect(planned[1]!.query).toBe(qFiltered);
	expect(planned[2]!.query).toBe(qNewest);
	expect(planned[3]!.query).toBe(qOtherLedger);

	const calls: { ledger: string; columns: readonly string[]; from: string; to: string; whereCount: number }[] = [];
	const rowsByLedger: Record<string, Row[]> = {
		'item-health': [
			{ date: '2026-11-10', stage: 'fetch', outcome: 'failed', analyze_ms: 120, source_id: 's1', run_id: '2026-11-10-1', item_total_ms: 200 },
			{ date: '2026-11-11', stage: 'summarize', outcome: 'ok', analyze_ms: 80, source_id: 's2', run_id: '2026-11-11-1', item_total_ms: 350 }
		],
		'host-fingerprint': [{ date: '2026-11-11', cpu_model: 'epyc' }]
	};
	const windowReader = createQueryWindow({
		reach: async () => ({ state: 'ok', first: '2026-11-10', through: '2026-11-11', lastRows: null, fault: null }),
		rows: async (ledger, options) => {
			calls.push({ ledger, columns: options.columns, from: options.from, to: options.to, whereCount: options.where?.length ?? 0 });
			const all = (rowsByLedger[ledger] ?? []).filter((row) => {
				if (options.where?.some((predicate) => row[predicate.column] !== predicate.value)) return false;
				return typeof row.date !== 'string' || (row.date >= options.from && row.date <= options.to);
			});
			const projected = all.map((row) => Object.fromEntries(options.columns.map((col) => [col, row[col] ?? null])));
			return {
				state: 'ok', rows: projected, first: options.from, through: options.to,
				lostDays: ['2026-11-09'], setAside: { '2026-11': 1 },
				coverage: { served: [{ from: options.from, to: options.to, source: 'staged' }], issues: [], liveGeneratedAt: null }
			};
		}
	}, 2);

	const firstRun = coalesceLedgerQueries([
		{ id: 'a', query: qA, range },
		{ id: 'b', query: qB, range: shifted },
		{ id: 'filtered', query: qFiltered, range }
	], windowReader);
	expect(calls).toHaveLength(2);
	const aAnswer = await firstRun.get('a')!.promise;
	const bAnswer = await firstRun.get('b')!.promise;
	const filteredAnswer = await firstRun.get('filtered')!.promise;
	expect(aAnswer.state).toBe('ok');
	expect(aAnswer.rows).toEqual([
		{ date: '2026-11-10', stage: 'fetch', outcome: 'failed' },
		{ date: '2026-11-11', stage: 'summarize', outcome: 'ok' }
	]);
	expect(bAnswer.rows).toEqual([
		{ date: '2026-11-10', analyze_ms: 120 },
		{ date: '2026-11-11', analyze_ms: 80 }
	]);
	expect(aAnswer).toMatchObject({ first: '2026-11-10', through: '2026-11-11', lostDays: ['2026-11-09'], setAside: { '2026-11': 1 } });
	expect(filteredAnswer.rows).toEqual([{ date: '2026-11-10', source_id: 's1', stage: 'fetch' }]);

	// Second ask reuses the coalesced cache synchronously with zero additional door calls.
	const cachedRun = coalesceLedgerQueries([
		{ id: 'a', query: qA, range },
		{ id: 'b', query: qB, range: shifted }
	], windowReader);
	expect(calls).toHaveLength(2);
	expect(cachedRun.get('a')!.held?.rows).toEqual(aAnswer.rows);
	expect(cachedRun.get('b')!.held?.rows).toEqual(bAnswer.rows);

	// Selective retry on one coalesced member invalidates its backing wide slice without touching unrelated entries.
	windowReader.retryAsks([qA]);
	const afterRetry = coalesceLedgerQueries([
		{ id: 'a', query: qA, range },
		{ id: 'b', query: qB, range: shifted },
		{ id: 'filtered', query: qFiltered, range }
	], windowReader);
	expect(afterRetry.get('filtered')!.held?.rows).toEqual(filteredAnswer.rows);
	expect(afterRetry.get('a')!.held).toBeNull();
	await afterRetry.get('a')!.promise;
	expect(calls).toHaveLength(3);
});

test('coalesceLedgerQueries propagates partial coverage, missing, and unreachable states without caching failures', async () => {
	const range: Range = { from: '2026-11-10', to: '2026-11-11', days: 2, asked: 2 };
	const q1: PanelQuery = { name: 'q1', ledger: 'item-health', columns: ['date', 'stage'], span: 'window' };
	const q2: PanelQuery = { name: 'q2', ledger: 'item-health', columns: ['date', 'outcome'], span: 'window' };
	const missing: SliceResult = { state: 'missing', rows: [], fault: 'not-packed' };
	expect(projectSlice(missing, q1.columns)).toBe(missing);

	let attempt = 0;
	const windowReader = createQueryWindow({
		reach: async () => ({ state: 'ok', first: '2026-11-10', through: '2026-11-11', lastRows: null, fault: null }),
		rows: async () => {
			attempt += 1;
			if (attempt === 1) {
				return {
					state: 'ok', rows: [{ date: '2026-11-10', stage: 'fetch', outcome: 'ok' }],
					first: '2026-11-10', through: '2026-11-11', lostDays: [], setAside: {},
					coverage: {
						served: [{ from: '2026-11-10', to: '2026-11-10', source: 'staged' }],
						issues: [{ from: '2026-11-11', to: '2026-11-11', source: 'live', reason: 'file-unreadable' }],
						liveGeneratedAt: '2026-11-11T12:00:00Z'
					}
				};
			}
			return { state: 'unreachable', rows: [], at: '2026-11-11', fault: 'file-missing' };
		}
	});

	const first = coalesceLedgerQueries([{ id: '1', query: q1, range }, { id: '2', query: q2, range }], windowReader);
	const r1 = await first.get('1')!.promise;
	const r2 = await first.get('2')!.promise;
	expect(r1.coverage?.issues).toHaveLength(1);
	expect(r2.rows).toEqual([{ date: '2026-11-10', outcome: 'ok' }]);

	// Partial answers are never retained, so a second ask re-reads the door.
	const second = coalesceLedgerQueries([{ id: '1', query: q1, range }, { id: '2', query: q2, range }], windowReader);
	expect(second.get('1')!.held).toBeNull();
	expect(await second.get('1')!.promise).toEqual({ state: 'unreachable', rows: [], at: '2026-11-11', fault: 'file-missing' });
	expect(await second.get('2')!.promise).toEqual({ state: 'unreachable', rows: [], at: '2026-11-11', fault: 'file-missing' });
	expect(attempt).toBe(2);
});

const storageRules = {
	behindAfterDays: 3, growthMinBytes: 100, topShown: 2, stackSeries: 1, deviationSd: 1, deviationMinChanges: 3
};
const storageDays = ['2026-12-30', '2026-12-31', '2027-01-01'];
const storageLedgers = ['a', 'b', 'c'].map((name) => ({ task: `compact-${name}`, ledger: name, label: name }));
const compaction = (day: string, task: string, storedBytes: number | null, extra: Record<string, unknown> = {}) => ({
	date: day, run_id: `${day}-1`, attempt: 1, job: 'run-tasks', shard: 0, task: `compact-${task}`, dry_run: false,
	stopped_because: 'exhausted', work_ended_at: `${day}T01:00:00Z`, recovered: '[]', stored_bytes: storedBytes, ...extra
});

test('ledger storage keeps the latest reading of a day and ranks growth by percent', () => {
	const { byDay } = gardenerReports([
		compaction('2026-12-30', 'a', 2000), compaction('2026-12-30', 'b', 10000),
		compaction('2026-12-31', 'a', 2000), compaction('2026-12-31', 'a', 5000, { attempt: 2, work_ended_at: '2026-12-31T02:00:00Z' }),
		compaction('2027-01-01', 'a', 6000), compaction('2027-01-01', 'b', 11000), compaction('2027-01-01', 'c', null)
	]);
	const all = ledgerSeries(storageDays, byDay, storageLedgers);
	expect(all.map(({ label, bytes }) => [label, bytes])).toEqual([['a', [2000, 5000, 6000]], ['b', [10000, null, 11000]]]);
	const rows = growthRows(all, storageDays);
	expect(ledgersForView(rows, 'growth', storageRules, false).map(({ row, magnitude }) => [row.label, magnitude])).toEqual([['a', 200], ['b', 10]]);
	expect(ledgersForView(rows, 'size', storageRules, false).map(({ magnitude }) => magnitude)).toEqual([6000, 11000]);
	const totals = storageTotals(all, storageDays);
	expect(totals.map(({ value, partial }) => [value, partial])).toEqual([[12000, false], [5000, true], [17000, false]]);
	const layers = stackLayers(all, storageDays, storageRules);
	expect(layers.map(({ label, rest }) => [label, rest])).toEqual([['b', false], ['Other (1)', true]]);
	expect(namedShare(layers, totals).map(({ value }) => value === null ? null : Math.round(value))).toEqual([83, null, 65]);
	expect(compactionDays(storageDays, byDay, storageLedgers).map(({ compacted }) => compacted)).toEqual([2, 1, 3]);
});

test('test-run copies share one row, unread on a day one of them is missing', () => {
	const { byDay } = gardenerReports([
		compaction('2026-12-30', 'a', 2000), compaction('2026-12-30', 'trial-a', 10),
		compaction('2026-12-31', 'a', 2000), compaction('2026-12-31', 'trial-a', 20), compaction('2026-12-31', 'trial-b', 5),
		compaction('2027-01-01', 'a', 2000), compaction('2027-01-01', 'trial-a', 30),
		{ ...compaction('2027-01-01', 'traces', 40), task: 'traces' }
	]);
	const all = ledgerSeries(storageDays, byDay, storageLedgers);
	expect(all.map(({ label, bytes }) => [label, bytes]))
		.toEqual([['a', [2000, 2000, 2000]], ['test runs', [10, 25, null]], ['traces', [null, null, 40]]]);
	expect(countLedgers(all)).toEqual({ ledgers: 2, andTests: ' and test runs' });
});

test('a ledger day far from its usual growth is marked up or down', () => {
	const marked = (bytes: (number | null)[]) => ledgerDeviations(bytes, 1, 3).map((found) => found?.side ?? null);
	expect(marked([100, 110, 121, 242, 266])).toEqual([null, null, null, 'high', null]);
	expect(marked([100, 110, 121, 121, 133])).toEqual([null, null, null, 'low', null]);
	// Even growth, a gap and too few days mark nothing.
	expect(marked([100, 110, 121, null, 133.1])).toEqual([null, null, null, null, null]);
	expect(marked([100, 110, 300])).toEqual([null, null, null]);
});

test('a ledger keeps its size-rank colour in the growth list', () => {
	const colours = ledgerColours(['d', 'a', 'e'], ['a', 'b', 'c']);
	expect([...colours.values()]).toEqual(['--chart-segment-2', '--chart-segment-1', '--chart-segment-3']);
});

test('compaction coverage counts a failed, behind or unread ledger as not compacted', () => {
	const { byDay } = gardenerReports([compaction('2027-01-01', 'a', 1, { stopped_because: 'failed', fault: 'raised' })]);
	const packed = [
		{ ledger: 'a', through: '2026-12-30', readable: true }, { ledger: 'b', through: '2026-12-28', readable: true },
		{ ledger: 'c', through: null, readable: true }
	];
	const coverage = compactionCoverage(storageLedgers, packed, byDay, '2027-01-01', storageRules);
	expect(coverage.entries.map(({ state, daysBehind }) => [state, daysBehind])).toEqual([['failed', null], ['behind', 1], ['empty', null]]);
	expect([coverage.compacted, coverage.total]).toEqual([1, 3]);
	// Every index missing reads like every index unreachable, so nothing was found to judge.
	const blank = packed.map((entry) => ({ ...entry, through: null }));
	expect([coverage.found, compactionCoverage(storageLedgers, blank, byDay, '2027-01-01', storageRules).found]).toEqual([true, false]);
	// A ledger never compacted still counts, and says what its cleanup task does.
	const cleanup = (task: string, extra: Record<string, unknown> = {}) => ({ ...compaction('2027-01-01', task, null, extra), task });
	const others = ['d', 'e', 'f'].map((name) => ({ ledger: name, label: name }));
	const all = compactionCoverage(storageLedgers, packed, gardenerReports([cleanup('d'), cleanup('e', { dry_run: true })]).byDay,
		'2027-01-01', storageRules, others);
	expect(all.entries.slice(3).map(({ state }) => state)).toEqual(['cleaned', 'dry-run', 'uncleaned']);
	expect([all.compacted, all.total]).toEqual([2, 6]);
});

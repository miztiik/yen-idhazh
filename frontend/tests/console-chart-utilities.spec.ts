/** Unit and server-rendered contract checks for shared Console chart utilities. */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { computeDayDelta, type DailySeriesPoint } from '../src/lib/console/compute-day-delta';
import {
	DEFAULT_BAR_TOP_RADIUS_PX,
	roundBarTopPath,
	roundBarTopRadius
} from '../src/lib/charts/round-bar-top';
import { nextLockedHeight } from '../src/lib/charts/lock-readout-height';
import { partsOfOne } from '../src/lib/charts/d3/partsOfOne';
import { emptyState } from '../src/lib/charts/d3/empty';
import { renderConfigured, serverCompiler } from './support/server-render';
import type { DaySelection, DaySelectionOptions } from '../src/lib/console/sync-day-selection.svelte';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test.describe('computeDayDelta', () => {
	const series: DailySeriesPoint[] = [
		{ day: '2026-12-01', value: 100 },
		{ day: '2026-12-02', value: 120 },
		{ day: '2026-12-03', value: 120 },
		{ day: '2026-12-04', value: 0 },
		{ day: '2026-12-05', value: 15 },
		{ day: '2026-12-06', value: null },
		{ day: '2026-12-07', value: 30 }
	];

	test('returns start-of-window neutral delta at index 0', () => {
		expect(computeDayDelta(series, 0, 'higher-is-better')).toEqual({
			value: 100,
			previous: null,
			deltaPct: null,
			direction: 'flat',
			verdict: 'neutral',
			currentDay: '2026-12-01',
			previousDay: null
		});
	});

	test('applies polarity through movementVerdict for rising, falling, and flat steps', () => {
		expect(computeDayDelta(series, 1, 'higher-is-better')).toEqual({
			value: 120,
			previous: 100,
			deltaPct: 20,
			direction: 'up',
			verdict: 'good',
			currentDay: '2026-12-02',
			previousDay: '2026-12-01'
		});
		expect(computeDayDelta(series, 1, 'lower-is-better').verdict).toBe('bad');
		expect(computeDayDelta(series, 1, 'no-agreed-direction').verdict).toBe('neutral');

		expect(computeDayDelta(series, 2, 'higher-is-better')).toEqual({
			value: 120,
			previous: 120,
			deltaPct: 0,
			direction: 'flat',
			verdict: 'neutral',
			currentDay: '2026-12-03',
			previousDay: '2026-12-02'
		});

		const drop = computeDayDelta(series, 3, 'lower-is-better');
		expect(drop).toEqual({
			value: 0,
			previous: 120,
			deltaPct: -100,
			direction: 'down',
			verdict: 'good',
			currentDay: '2026-12-04',
			previousDay: '2026-12-03'
		});
	});

	test('handles prior zero, null readings, and out-of-range indices safely', () => {
		expect(computeDayDelta(series, 4, 'higher-is-better')).toEqual({
			value: 15,
			previous: 0,
			deltaPct: null,
			direction: 'up',
			verdict: 'good',
			currentDay: '2026-12-05',
			previousDay: '2026-12-04'
		});
		expect(computeDayDelta(series, 5, 'higher-is-better')).toEqual({
			value: null,
			previous: 15,
			deltaPct: null,
			direction: 'flat',
			verdict: 'neutral',
			currentDay: '2026-12-06',
			previousDay: '2026-12-05'
		});
		expect(computeDayDelta(series, 6, 'higher-is-better')).toEqual({
			value: 30,
			previous: null,
			deltaPct: null,
			direction: 'flat',
			verdict: 'neutral',
			currentDay: '2026-12-07',
			previousDay: '2026-12-06'
		});
		expect(computeDayDelta(series, -1, 'higher-is-better').currentDay).toBeNull();
		expect(computeDayDelta(series, 99, 'higher-is-better').currentDay).toBeNull();
	});
});

test.describe('roundBarTopRadius and roundBarTopPath', () => {
	test('defaults to 6px on wide bars and clamps dynamically to barWidth / 2 and segHeight', () => {
		expect(DEFAULT_BAR_TOP_RADIUS_PX).toBe(6);
		expect(roundBarTopRadius(28, 40)).toBe(6);
		expect(roundBarTopRadius(10, 40)).toBe(5);
		expect(roundBarTopRadius(24, 3.5)).toBe(3.5);
		expect(roundBarTopRadius(24, 40, 4)).toBe(4);
	});

	test('returns 0 and emits flat square path below width or height threshold', () => {
		expect(roundBarTopRadius(3.5, 40)).toBe(0);
		expect(roundBarTopRadius(20, 1.5)).toBe(0);
		expect(roundBarTopRadius(20, 40, 0)).toBe(0);
		expect(roundBarTopRadius(Number.NaN, 40)).toBe(0);

		const sharp = roundBarTopPath(10, 20, 3, 40);
		expect(sharp).not.toContain('Q');
		expect(sharp).toBe('M10,60V20H13V60Z');
	});

	test('rounds only the two upper corners and preserves a flat square baseline', () => {
		const curved = roundBarTopPath(10, 20, 24, 40);
		expect(curved).toBe('M10,60V26Q10,20 16,20H28Q34,20 34,26V60Z');
	});
});

test.describe('nextLockedHeight', () => {
	test('holds high-water block size at constant width and resets when width changes', () => {
		const initial = nextLockedHeight(null, 540.2, 41.3);
		expect(initial).toEqual({ width: 540, height: 42 });

		const taller = nextLockedHeight(initial, 541, 63.1);
		expect(taller).toEqual({ width: 540, height: 64 });

		const shorter = nextLockedHeight(taller, 539, 40);
		expect(shorter).toEqual({ width: 540, height: 64 });

		const mobile = nextLockedHeight(shorter, 340, 92);
		expect(mobile).toEqual({ width: 340, height: 92 });

		const backToDesktop = nextLockedHeight(mobile, 540, 44);
		expect(backToDesktop).toEqual({ width: 540, height: 44 });
	});
});

test.describe('createDaySelection', () => {
	let createDaySelection: <T = string>(options?: DaySelectionOptions<T>) => DaySelection<T>;

	test.beforeAll(async ({}, info) => {
		const sourcePath = path.join(frontend, 'src', 'lib', 'console', 'sync-day-selection.svelte.ts');
		const stripped = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
			fileName: sourcePath,
			compilerOptions: {
				target: ts.ScriptTarget.ESNext,
				module: ts.ModuleKind.ESNext,
				verbatimModuleSyntax: true
			}
		}).outputText;
		const compiled = compileModule(stripped, { generate: 'client', filename: sourcePath });
		const dir = info.outputPath('sync-day-selection');
		mkdirSync(dir, { recursive: true });
		const out = path.join(dir, 'sync-day-selection.mjs');
		writeFileSync(out, compiled.js.code, 'utf8');
		({ createDaySelection } = await import(pathToFileURL(out).href));
	});

	test('manages hover precedence, toggle-off pin, clear, and keyboard stepping', () => {
		const sel = createDaySelection<string>();
		const days = ['2026-12-01', '2026-12-02', '2026-12-03'];

		expect(sel.active).toBeNull();
		expect(sel.isPinned).toBe(false);

		sel.hover('2026-12-02');
		expect(sel.active).toBe('2026-12-02');
		expect(sel.isPinned).toBe(false);

		sel.pin('2026-12-02');
		expect(sel.pinned).toBe('2026-12-02');
		expect(sel.hovered).toBeNull();
		expect(sel.active).toBe('2026-12-02');
		expect(sel.isPinned).toBe(true);

		sel.hover('2026-12-03');
		expect(sel.active).toBe('2026-12-03');
		expect(sel.isPinned).toBe(false);

		sel.hover(null);
		expect(sel.active).toBe('2026-12-02');
		expect(sel.isPinned).toBe(true);

		expect(sel.step(days, 'prev')).toBe('2026-12-01');
		expect(sel.step(days, 'prev')).toBe('2026-12-01');
		expect(sel.step(days, 'last')).toBe('2026-12-03');
		expect(sel.step(days, 'first')).toBe('2026-12-01');
		expect(sel.step(days, 'next')).toBe('2026-12-02');

		sel.pin('2026-12-02');
		expect(sel.pinned).toBeNull();
		expect(sel.active).toBeNull();

		sel.pin('2026-12-03');
		sel.clear();
		expect(sel.pinned).toBeNull();
		expect(sel.hovered).toBeNull();
	});

	test('supports custom equality predicates for structured item selections', () => {
		type Entry = { day: string; key: string };
		const sel = createDaySelection<Entry>({
			same: (a, b) => a.day === b.day && a.key === b.key
		});
		sel.pin({ day: '2026-12-03', key: 'run-1' });
		expect(sel.isPinned).toBe(true);
		sel.pin({ day: '2026-12-03', key: 'run-1' });
		expect(sel.pinned).toBeNull();
	});
});

test.describe('shared visual utility markup contracts', () => {
	test('PinChip, HeadlineMetric, ChartCrosshair, and bottom-only PartsOfOne render expected contracts', async ({}, info) => {
		const compile = serverCompiler(info.outputPath('utility-components'));
		const pinMod = await compile('src/lib/components/PinChip.svelte', 'PinChip', []);
		const headlineMod = await compile('src/lib/components/HeadlineMetric.svelte', 'HeadlineMetric', []);
		const crosshairMod = await compile('src/lib/charts/ChartCrosshair.svelte', 'ChartCrosshair', []);
		const emptyMod = await compile('src/lib/charts/d3/EmptyState.svelte', 'EmptyState', []);
		const partsMod = await compile('src/lib/charts/d3/PartsOfOne.svelte', 'PartsOfOne', [
			['./EmptyState.svelte', pathToFileURL(emptyMod).href],
			['$lib/components/ChartReadout.svelte', pathToFileURL(await compile('src/lib/components/ChartReadout.svelte', 'ChartReadout', [])).href]
		]);

		const PinChip = (await import(pathToFileURL(pinMod).href)).default;
		const HeadlineMetric = (await import(pathToFileURL(headlineMod).href)).default;
		const ChartCrosshair = (await import(pathToFileURL(crosshairMod).href)).default;
		const PartsOfOne = (await import(pathToFileURL(partsMod).href)).default;
		const horizonMod = await compile('src/lib/components/HorizonBeam.svelte', 'HorizonBeam', []);
		const grooveMod = await compile('src/lib/components/SlidingGroove.svelte', 'SlidingGroove', []);
		const HorizonBeam = (await import(pathToFileURL(horizonMod).href)).default;
		const SlidingGroove = (await import(pathToFileURL(grooveMod).href)).default;

		const activeBeamHtml = renderConfigured(HorizonBeam, {
			props: { active: true, placement: 'bottom', thicknessPx: 2, reducedOpacity: 0.55 }
		}).body;
		expect(activeBeamHtml).toContain('data-horizon-track');
		expect(activeBeamHtml).toContain('data-horizon-placement="bottom"');
		expect(activeBeamHtml).toContain('--horizon-thickness: 2px');
		expect(activeBeamHtml).toContain('--horizon-reduced-opacity: 0.55');
		expect(activeBeamHtml).toContain('data-horizon-beam');

		const idleBeamHtml = renderConfigured(HorizonBeam, {
			props: { active: false }
		}).body;
		expect(idleBeamHtml).not.toContain('data-horizon-track');

		const grooveHtml = renderConfigured(SlidingGroove, {
			props: {
				options: [
					{ value: 'run', label: 'By run' },
					{ value: 'day', label: 'By day' }
				],
				value: 'day',
				name: 'grain-contract',
				ariaLabel: 'Chart grain',
				onChange: () => undefined
			}
		}).body;
		expect(grooveHtml).toContain('data-sliding-groove');
		expect(grooveHtml).toContain('role="radiogroup"');
		expect(grooveHtml).toContain('aria-label="Chart grain"');
		expect(grooveHtml).toContain('--count: 2');
		expect(grooveHtml).toContain('--active-idx: 1');
		expect(grooveHtml).toContain('data-sliding-thumb');
		expect(grooveHtml).toContain('data-selected="true"');

		const chipHtml = renderConfigured(PinChip, {
			props: { label: '03 Dec', onClear: () => undefined }
		}).body;
		expect(chipHtml).toContain('data-pin-chip');
		expect(chipHtml).toContain('aria-label="Unpin 03 Dec"');
		expect(chipHtml).toContain('rotate(45 12 12)');
		expect(chipHtml).toContain('fill="currentColor" stroke="none"');
		expect(chipHtml).toContain('stroke-width="1.5"');

		const metricSeries: DailySeriesPoint[] = [
			{ day: '2026-12-02', value: 100 },
			{ day: '2026-12-03', value: 120 }
		];
		const pinnedHtml = renderConfigured(HeadlineMetric, {
			props: {
				series: metricSeries,
				index: 1,
				polarity: 'higher-is-better',
				pinnedDay: '2026-12-03',
				onClearPin: () => undefined
			}
		}).body;
		expect(pinnedHtml).toContain('data-headline-metric');
		expect(pinnedHtml).toContain('data-steady-slot');
		expect(pinnedHtml).toContain('>120</span>');
		expect(pinnedHtml).toContain('data-movement-verdict="good"');
		expect(pinnedHtml).toContain('+20%');
		expect(pinnedHtml).toContain('data-pin-chip');

		const startHtml = renderConfigured(HeadlineMetric, {
			props: { series: metricSeries, index: 0, polarity: 'lower-is-better' }
		}).body;
		expect(startHtml).toContain('Start of window');
		expect(startHtml).toContain('data-movement-verdict="neutral"');

		// A change the caller cannot compare keeps the prior's name and drops its value and arrow.
		const swappedHtml = renderConfigured(HeadlineMetric, {
			props: { series: metricSeries, index: 1, polarity: 'higher-is-better', incomparable: 'Slot sizes changed', hideDay: true }
		}).body;
		expect(swappedHtml).toContain('Slot sizes changed');
		expect(swappedHtml).toContain('data-movement-verdict="neutral"');
		expect(swappedHtml).not.toContain('delta-arrow up');
		expect(swappedHtml).toContain('vs 2 Dec');
		expect(swappedHtml).not.toContain('(100)');
		expect(swappedHtml).not.toContain('3 Dec');

		const crosshairHtml = renderConfigured(ChartCrosshair, {
			props: { x: 120, top: 10, bottom: 180, bandWidth: 24, pinned: true }
		}).body;
		expect(crosshairHtml).toContain('data-chart-selection-band="pinned"');
		expect(crosshairHtml).toContain('data-chart-selection-sides');
		expect(crosshairHtml).toContain('data-chart-crosshair');
		expect(crosshairHtml).toContain('x1="120" x2="120" y1="10" y2="180"');
		expect(crosshairHtml.match(/<line\b/g)).toHaveLength(1);

		const geometry = partsOfOne(
			[{ label: 'Row A', parts: [{ label: 'Alpha', value: 3 }, { label: 'Beta', value: 7 }] }],
			{ order: ['Alpha', 'Beta'] }
		);
		const partsHtml = renderConfigured(PartsOfOne, {
			props: {
				geometry,
				empty: emptyState('quiet', 'Empty'),
				name: 'parts-test',
				label: 'Parts test',
				width: 400,
				height: 120
			}
		}).body;
		expect(partsHtml.indexOf('class="parts-rows')).toBeLessThan(partsHtml.indexOf('class="parts-key'));
	});
});

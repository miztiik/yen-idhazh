/** Do ledger waiting words preserve the distinction between no rows and a failed read? */
import { expect, test } from '@playwright/test';
import { emptyState, recordEmptyState } from '../src/lib/charts/d3/empty';
import { recordWindowBounds, routeStanding, STATE_WORDS } from '../src/lib/console/waiting';
import { coverageException } from '../src/lib/console/window-coverage';

test('only different chart coverage warrants a local window label', () => {
	const common = { start: '2026-11-04', end: '2026-11-17' };
	expect(coverageException({ ...common }, common)).toBeNull();
	expect(coverageException({ ...common, start: '2026-11-08' }, common)).toBe('Shorter coverage');
	expect(coverageException({ ...common, end: '2026-11-16' }, common)).toBe('Older records only');
	expect(coverageException({ ...common, end: '2026-11-18' }, common)).toBe('Later records');
	expect(coverageException({ ...common, start: '2026-11-01' }, common)).toBe('Wider coverage');
	expect(coverageException(common, null)).toBe('Separate record');
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { render } from 'svelte/server';
import { serverCompiler } from './support/server-render';

test('each settled ledger state has its own words and only failure takes warning tint', () => {
	expect(STATE_WORDS).toEqual({
		quiet: 'Nothing recorded.',
		missing: 'Not published yet.',
		unreachable: 'Did not arrive.'
	});
	for (const kind of ['quiet', 'missing', 'unreachable'] as const) {
		expect(emptyState(kind)).toEqual({
			kind, shimmer: false, tone: kind === 'unreachable' ? 'warn' : 'neutral',
			sentence: STATE_WORDS[kind]
		});
	}
	expect(emptyState('loading').sentence).toBeNull();
	expect(recordEmptyState('loading')).toMatchObject({ sentence: null, record: true });
	expect(() => emptyState('too-few', '')).toThrow(/sentence/);
});

test('the route standing waits without giving an answer and counts missing and failed parts separately', () => {
	const reading = { days: 14, through: '2026-10-09', missing: 4, unreachable: 6, shimmer: false };
	expect(routeStanding({ ...reading, state: 'loading' })).toBe('Loading chart data.');
	expect(routeStanding({ ...reading, state: 'loading', shimmer: true })).toBe('Loading chart data.');
	expect(routeStanding({ ...reading, state: 'quiet' })).toBe('Nothing was recorded in these 14 days.');
	expect(routeStanding({ ...reading, state: 'missing' })).toBe('4 parts of the record are not published yet.');
	expect(routeStanding({ ...reading, missing: 1, state: 'missing' })).toBe('1 part of the record is not published yet.');
	expect(routeStanding({ ...reading, state: 'unreachable' })).toBe('6 parts of the record did not arrive.');
	expect(routeStanding({ ...reading, state: 'ok' })).toBe('The panels below reach 9 Oct 2026.');
	expect(() => routeStanding({ ...reading, state: 'ok', through: null })).toThrow(/day/);
});

test('record reach clips the preset to available UTC bounds', () => {
	expect(recordWindowBounds({ asked: 14, first: null, through: null })).toBeNull();
	expect(recordWindowBounds({ asked: 14, first: '2026-10-01', through: '2026-11-11' }))
		.toEqual({ start: '2026-10-29', end: '2026-11-11' });
	expect(recordWindowBounds({ asked: 14, first: '2026-11-09', through: '2026-11-11' }))
		.toEqual({ start: '2026-11-09', end: '2026-11-11' });
	expect(recordWindowBounds({ asked: 1, first: '2026-10-01', through: '2026-11-11' }))
		.toEqual({ start: '2026-11-11', end: '2026-11-11' });
	expect(() => recordWindowBounds({ asked: 0, first: '2026-10-01', through: '2026-10-09' })).toThrow(/preset/);
	expect(() => recordWindowBounds({ asked: 7, first: '2026-02-30', through: '2026-03-09' })).toThrow(/UTC days/);
});

test('the real server frame stays loading and empty even when settled answers are supplied', async ({}, testInfo) => {
	const compile = serverCompiler(resolve(testInfo.outputPath('components')));
	const rewrites = [
		['$lib/components/RouteStatus.svelte', './RouteStatus.server.mjs'],
		['$lib/components/Reserved.svelte', './Reserved.server.mjs']
	] as const;
	await compile('src/lib/components/RouteStatus.svelte', 'RouteStatus', rewrites);
	await compile('src/lib/components/Reserved.svelte', 'Reserved', rewrites);
	const module = await compile('tests/fixtures/panels/RouteWaiting.svelte', 'RouteWaiting', rewrites);
	const component = (await import(pathToFileURL(module).href)).default;
	const body = render(component, { props: {
		initialAnswers: [{ state: 'missing', rows: [], fault: 'not-packed' }],
		days: 14, through: '2026-10-09', shimmerAfterMs: 400, height: 220, width: 760
	} }).body;
	expect(body).toContain('data-route-state="loading"');
	expect(body).toContain('data-shimmer="off"');
	expect(body).toContain('Loading chart data...');
	expect(body).toContain('data-reserved-frame="waiting-fixture"');
	expect(body).not.toContain('data-real-count');
	expect(body).not.toContain('Not published yet.');
	expect(body).not.toContain('9 Oct');
	expect(body).not.toContain('data-console-retry');
	expect(body).not.toContain('reserved-bar');
});

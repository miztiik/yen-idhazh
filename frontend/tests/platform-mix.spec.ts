/** Which L3 group does the runners panel put each recorded job in, and does the group keep its colour? */

import { expect, test } from '@playwright/test';

import { fleetCacheView, fleetJobs } from '../src/lib/charts/fleet-cache';
import type { Row } from '../src/lib/data/slice-shapes';
import { numberFormat } from './support/number-format';

const MIB = 2 ** 20;

/** One machine row in the door's shape. */
function host(over: Row = {}): Row {
	return {
		version: '2026-09-20', date: '2026-09-26', run_id: '2026-09-26-1', job: 'work', shard: 0,
		fingerprint: 'aaaa000000000000', cpu_model: 'AMD EPYC 7763 64-Core Processor', ...over
	};
}

const view = (rows: Row[], end = '2026-09-27') =>
	fleetCacheView(fleetJobs(rows), { start: '2026-09-26', end, numberFormat });

test('groups join processor makers, count every job and keep zero apart from unmeasured', () => {
	const drawn = view([
		host({ l3_cache_bytes: 32 * MIB }),
		host({ l3_cache_bytes: 32 * MIB }),
		host({ cpu_model: 'Intel Xeon', fingerprint: 'bbbb000000000000', l3_cache_bytes: 32 * MIB }),
		host({ date: '2026-09-27', l3_cache_bytes: 64 * MIB }),
		host({ date: '2026-09-27', l3_cache_bytes: 0 }),
		host({ date: '2026-09-27', cpu_model: null, fingerprint: null, l3_cache_bytes: null })
	]);
	expect(drawn.rows.map((row) => row.label))
		.toEqual(['64 MiB L3', '32 MiB L3', '0 MiB L3', 'L3 not measured']);
	const counted = (date: string) => drawn.rows.map((row) =>
		drawn.jobs.filter((job) => job.date === date && job.row === row.key).length);
	expect([counted('2026-09-26'), counted('2026-09-27')]).toEqual([[0, 3, 0, 0], [1, 0, 1, 1]]);
});

test('a narrower window drops the jobs outside it and repaints no group', () => {
	const rows = [host({ l3_cache_bytes: 32 * MIB }), host({ date: '2026-09-27', l3_cache_bytes: 64 * MIB })];
	const narrow = view(rows, '2026-09-26');
	expect(narrow.jobs).toHaveLength(1);
	expect(narrow.rows).toEqual([view(rows).rows[1]]);
});

test('text cells read like typed ones, and a row with no day or a shape nobody knows is not a job', () => {
	const typed = host({ l3_cache_bytes: 32 * MIB });
	const asText: Row = Object.fromEntries(Object.entries(typed).map(([key, value]) => [key, String(value)]));
	expect(fleetJobs([asText])).toEqual(fleetJobs([typed]));
	expect(fleetJobs([typed])).toHaveLength(1);
	expect(fleetJobs([host({ date: '' }), host({ version: '1999-01-01' })])).toEqual([]);
});

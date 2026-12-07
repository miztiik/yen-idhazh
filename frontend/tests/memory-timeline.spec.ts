/** The two RAM views use independent samples and never add resident-set bounds. */
import { expect, test } from '@playwright/test';
import type { Row } from '../src/lib/data/ledger';
import { BYTES_PER_GIB as GIB, memoryMarkParts, memoryParts, memoryTimeline } from '../src/lib/console/machine/memory-timeline';

const day = '2026-12-02';
const next = '2026-12-03';
const row = (item: string, fields: Partial<Row> = {}): Row => ({
	date: day, item_id: item, source_id: 'recorded-source', item_ended_at: `${day}T10:00:00Z`,
	os_mem_total_bytes: 16 * GIB, os_mem_available_bytes: 4 * GIB,
	os_mem_available_min_bytes: 3 * GIB, ...fields
});

test('article end selects highest held RAM; during work selects the lowest available RAM from its own row', () => {
	const input = [
		row('end', { llama_rss_anon_bytes: 3 * GIB, python_rss_anon_bytes: GIB, llama_rss_bytes: 11 * GIB }),
		row('during', { os_mem_available_bytes: 6 * GIB, os_mem_available_min_bytes: 0 }),
		row('cross-midnight', { item_ended_at: `${next}T00:03:00Z` }),
		row('invalid', { os_mem_available_bytes: -GIB, os_mem_available_min_bytes: -1 })
	];
	const [end, following] = memoryTimeline(input, [day, next], 'end');
	expect(end.reading).toMatchObject({ item: 'end', available: 4 * GIB, resident: { model: 11 * GIB, worker: null } });
	const projected = memoryParts(end.reading!);
	expect(projected.parts).toEqual([{ key: 'model', bytes: 3 * GIB }, { key: 'other', bytes: 8 * GIB }, { key: 'worker', bytes: GIB }]);
	expect(projected.parts.reduce((sum, part) => sum + part.bytes, 0) + end.reading!.available).toBe(end.reading!.capacity);
	expect(following.reading?.item).toBe('cross-midnight');
	const minimum = memoryTimeline(input, [day, next], 'minimum');
	expect(minimum[0].reading).toMatchObject({ item: 'during', available: 0, capacity: 16 * GIB });
	expect(minimum[1].reading).toBeNull();
});

test('article-end ties use the earlier instant; work ties keep the larger recorded capacity', () => {
	const early = row('early', { item_ended_at: `${day}T01:00:00Z`, os_mem_total_bytes: 15 * GIB,
		os_mem_available_bytes: 3 * GIB });
	const late = row('late');
	for (const rows of [[late, early], [early, late]]) {
		expect(memoryTimeline(rows, [day], 'end')[0].reading?.item).toBe('early');
		expect(memoryTimeline(rows, [day], 'minimum')[0].reading?.item).toBe('late');
	}
});

test('unknown or inconsistent splits stay unsplit and clipping never rewrites the raw capacity', () => {
	const missing = memoryTimeline([row('no-anonymous', { llama_rss_anon_bytes: 2 * GIB })], [day], 'end')[0].reading!;
	expect(memoryParts(missing)).toEqual({ parts: [{ key: 'unsplit', bytes: 12 * GIB }], disagreement: null });
	const disagreement = memoryTimeline([row('disagrees', {
		os_mem_total_bytes: 18 * GIB, os_mem_available_bytes: GIB,
		llama_rss_anon_bytes: 16 * GIB, python_rss_anon_bytes: 2 * GIB
	})], [day], 'end')[0].reading!;
	const projected = memoryParts(disagreement);
	expect(projected).toEqual({ parts: [{ key: 'unsplit', bytes: 17 * GIB }], disagreement: GIB });
	expect(memoryMarkParts(projected.parts, 16 * GIB)).toEqual([{ key: 'unsplit', bytes: 16 * GIB }]);
	expect(disagreement).toMatchObject({ capacity: 18 * GIB, available: GIB });
});

test('a true zero has a baseline mark while invalid or absent observations stay gaps', () => {
	const minimum = memoryTimeline([
		row('all-available', { os_mem_available_min_bytes: 16 * GIB }),
		row('impossible', { os_mem_available_min_bytes: 17 * GIB }),
		row('unknown', { os_mem_available_min_bytes: null })
	], [day, next], 'minimum');
	expect(memoryMarkParts(memoryParts(minimum[0].reading!).parts, 16 * GIB)).toEqual([{ key: 'held', bytes: 0 }]);
	expect(minimum[1].reading).toBeNull();
});

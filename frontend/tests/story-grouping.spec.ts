import { expect, test } from '@playwright/test';
import { groupingDays, groupingReadings, summarizeGrouping } from '../src/lib/console/model/story-grouping';

const quiet = {
	date: '2026-12-05', algorithm: 'guarded-centroid', algorithm_version: '2026-12-03',
	grouping_config_sha256: 'a'.repeat(64), title_vector_status: 'built',
	items_published: 10, items_grouping_eligible: 8, items_folded: 0,
	groups_with_folds: 0, largest_group_size: 0
};
const withFold = {
	...quiet, date: '2026-12-07', items_published: 9, items_grouping_eligible: 6,
	items_folded: 3, groups_with_folds: 2, largest_group_size: 3
};

test('a window includes every group lead and divides by assessed, not published, articles', () => {
	const days = groupingReadings([withFold, quiet])!;
	expect(days.map((day) => day.date)).toEqual([quiet.date, withFold.date]);
	expect(summarizeGrouping(days)).toMatchObject({
		grouped: 5, assessed: 14, published: 19, share: 5 / 14,
		largest: { date: withFold.date, largest_group_size: 3 }
	});
});

test('an assessed zero differs from missing or unassessed evidence', () => {
	const unassessed = { ...quiet, date: '2026-12-08', items_grouping_eligible: 0 };
	const missing = '2026-12-06';
	expect(groupingDays(groupingReadings([withFold, quiet, unassessed])!, [quiet.date, missing, withFold.date, unassessed.date]))
		.toEqual([
			{ date: quiet.date, published: 10, assessed: 8, grouped: 0, groups: 0, largest: 0 },
			{ date: missing, published: null, assessed: null, grouped: null, groups: null, largest: null },
			{ date: withFold.date, published: 9, assessed: 6, grouped: 5, groups: 2, largest: 3 },
			{ date: unassessed.date, published: 10, assessed: 0, grouped: null, groups: null, largest: null }
		]);
	expect(summarizeGrouping(groupingReadings([quiet])!).share).toBe(0);
	expect(summarizeGrouping([]).share).toBeNull();
	expect(summarizeGrouping(groupingReadings([unassessed])!).share).toBeNull();
	expect(groupingReadings([quiet, quiet])).toBeNull();
	expect(groupingReadings([{ ...withFold, largest_group_size: 4 }])).toBeNull();
	expect(groupingReadings([{ ...quiet, items_folded: null }])).toBeNull();
});

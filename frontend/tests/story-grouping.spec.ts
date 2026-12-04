import { expect, test } from '@playwright/test';
import { groupingReadings, summarizeGrouping } from '../src/lib/console/model/story-grouping';

const quiet = {
	date: '2026-12-05', algorithm: 'guarded-centroid', algorithm_version: '2026-12-03',
	grouping_config_sha256: 'a'.repeat(64), title_vector_status: 'built',
	items_published: 10, items_grouping_eligible: 8, items_folded: 0,
	groups_with_folds: 0, largest_group_size: 0
};
const withFold = {
	...quiet, date: '2026-12-07', items_published: 3, items_grouping_eligible: 2,
	items_folded: 1, groups_with_folds: 1, largest_group_size: 2
};

test('a window uses the assessed article denominator, not the mean of daily rates', () => {
	const days = groupingReadings([withFold, quiet])!;
	expect(days.map((day) => day.date)).toEqual([quiet.date, withFold.date]);
	expect(summarizeGrouping(days)).toMatchObject({
		folded: 1, assessed: 10, published: 13, share: 0.1, largest: { date: withFold.date }
	});
});

test('an assessed zero differs from missing or unassessed evidence', () => {
	expect(summarizeGrouping(groupingReadings([quiet])!).share).toBe(0);
	expect(summarizeGrouping([]).share).toBeNull();
	expect(summarizeGrouping(groupingReadings([{ ...quiet, items_grouping_eligible: 0 }])!).share).toBeNull();
	expect(groupingReadings([quiet, quiet])).toBeNull();
	expect(groupingReadings([{ ...withFold, largest_group_size: 3 }])).toBeNull();
	expect(groupingReadings([{ ...quiet, items_folded: null }])).toBeNull();
});

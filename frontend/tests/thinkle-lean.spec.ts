/** A lean is named only when the model's picks stray further from chance than blind picks would. */
import { expect, test } from '@playwright/test';
import type { ThinkleRunsRow } from '../../packages/common-contracts/src/schemas/thinkle-runs-row.schema';
import { factorLeans, leanOf } from '../src/lib/console/thinkle/thinkle-influence';

const story = (item_id: string, value: number) =>
	({ item_id, factors: [{ name: 'tradition', value }], rating: null, shown_position: 2 });

/** Days of two stories, one with the trait, so a blind pick has it half the time. */
const days = (count: number, pickTrait: (day: number) => boolean) =>
	Array.from({ length: count }, (_, day) => ({
		pick_by: 'model', picks: [pickTrait(day) ? 'with' : 'without'], stories: [story('with', 1), story('without', 0)]
	})) as unknown as ThinkleRunsRow[];

const lean = (runs: ThinkleRunsRow[]) => leanOf(factorLeans(runs, 0.5).factors[0]!, 1.64);

test('a lean needs more than chance would give', () => {
	expect(lean(days(20, () => true))).toBe('towards');
	expect(lean(days(20, () => false))).toBe('away');
	expect(lean(days(20, (day) => day % 2 === 0))).toBe('chance');
	expect(lean(days(1, () => true))).toBe('chance');
});

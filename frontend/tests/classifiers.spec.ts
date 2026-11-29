/** Deterministic editorial classifier pill mapping from config/taxonomy.json. */
import { expect, test } from '@playwright/test';
import { classifierPills } from '../src/lib/payload/classifiers';
import taxonomy from '../../config/taxonomy.json' with { type: 'json' };

test.describe('editorial classifier pills, without a browser', () => {
	test('maps active format, sentiment, and live stances to taxonomy display names', () => {
		const pills = classifierPills({
			article_kind: 'opinion',
			sentiment: 'mixed',
			stances: [
				{ axis: 'stance-on-borders', value: 'nationalism' },
				{ axis: 'stance-on-change', value: 'progressivism' },
				{ axis: 'stance-on-economic-power', value: 'not-applicable' },
				{ axis: 'stance-on-state-power', value: 'not-applicable' },
				{ axis: 'stance-on-personal-sphere', value: 'civil-libertarianism' }
			]
		});

		const kindName = taxonomy.article_kinds.find((k) => k.id === 'opinion')?.display_name;
		const sentimentName = taxonomy.sentiments.find((s) => s.id === 'mixed')?.display_name;
		const changePole = taxonomy.stance_axes
			.find((a) => a.id === 'stance-on-change')
			?.poles.find((p) => p.id === 'progressivism')?.display_name;
		const borderPole = taxonomy.stance_axes
			.find((a) => a.id === 'stance-on-borders')
			?.poles.find((p) => p.id === 'nationalism')?.display_name;
		const personalPole = taxonomy.stance_axes
			.find((a) => a.id === 'stance-on-personal-sphere')
			?.poles.find((p) => p.id === 'civil-libertarianism')?.display_name;

		// Stances follow taxonomy axis order regardless of payload order, and declined axes vanish.
		expect(pills.map((pill) => [pill.group, pill.label])).toEqual([
			['article_kind', kindName],
			['sentiment', sentimentName],
			['stance', changePole],
			['stance', borderPole],
			['stance', personalPole]
		]);
		expect(pills.some((pill) => pill.id === 'not-applicable')).toBe(false);
		expect(pills[0].definition).toBe(
			taxonomy.article_kinds.find((k) => k.id === 'opinion')?.definition
		);
		expect(pills[2].question).toBe(
			taxonomy.stance_axes.find((a) => a.id === 'stance-on-change')?.question
		);
		expect(pills[2].definition).toBe(
			taxonomy.stance_axes
				.find((a) => a.id === 'stance-on-change')
				?.poles.find((p) => p.id === 'progressivism')?.definition
		);
	});

	test('returns no pills for unclassified older items and retains unknown historical ids', () => {
		expect(classifierPills({})).toEqual([]);
		expect(classifierPills({ article_kind: null, sentiment: null, stances: null })).toEqual([]);

		const pills = classifierPills({
			article_kind: 'legacy-kind',
			sentiment: 'legacy-tone',
			stances: [
				{ axis: 'legacy-axis', value: 'legacy-pole' },
				{ axis: 'legacy-declined', value: 'not-applicable' }
			]
		});
		expect(pills.map((pill) => [pill.group, pill.id, pill.label])).toEqual([
			['article_kind', 'legacy-kind', 'legacy-kind'],
			['sentiment', 'legacy-tone', 'legacy-tone'],
			['stance', 'legacy-pole', 'legacy-pole']
		]);
	});
});

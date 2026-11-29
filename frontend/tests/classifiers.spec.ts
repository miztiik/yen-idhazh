/** Deterministic editorial classifier pill mapping from config/taxonomy.json. */
import { expect, test } from '@playwright/test';
import { classifierPills } from '../src/lib/payload/classifiers';
import { classifierTone, deskTone, lensTone, sourceTone } from '../src/lib/reader-tones';
import taxonomy from '../../config/taxonomy.json' with { type: 'json' };

test.describe('editorial classifier pills, without a browser', () => {
	test('maps active sentiment and live stances to taxonomy display names and omits article_kind', () => {
		const pills = classifierPills({
			sentiment: 'mixed',
			stances: [
				{ axis: 'stance-on-borders', value: 'globalism' },
				{ axis: 'stance-on-change', value: 'progressivism' },
				{ axis: 'stance-on-economic-power', value: 'not-applicable' },
				{ axis: 'stance-on-state-power', value: 'not-applicable' },
				{ axis: 'stance-on-personal-sphere', value: 'civil-libertarianism' }
			]
		});

		const sentimentName = taxonomy.sentiments.find((s) => s.id === 'mixed')?.display_name;
		const changeAxis = taxonomy.stance_axes.find((a) => a.id === 'stance-on-change');
		const changePole = changeAxis?.poles.find((p) => p.id === 'progressivism')?.display_name;
		const borderPole = taxonomy.stance_axes
			.find((a) => a.id === 'stance-on-borders')
			?.poles.find((p) => p.id === 'globalism')?.display_name;
		const personalPole = taxonomy.stance_axes
			.find((a) => a.id === 'stance-on-personal-sphere')
			?.poles.find((p) => p.id === 'civil-libertarianism')?.display_name;

		// Stances follow taxonomy axis order regardless of payload order, and declined axes vanish.
		expect(pills.map((pill) => [pill.group, pill.label])).toEqual([
			['sentiment', sentimentName],
			['stance', changePole],
			['stance', borderPole],
			['stance', personalPole]
		]);
		expect(pills.some((pill) => pill.id === 'not-applicable')).toBe(false);
		expect(pills[0].definition).toBe(
			taxonomy.sentiments.find((s) => s.id === 'mixed')?.definition
		);
		expect(pills[1].groupLabel).toBe(changeAxis?.display_name);
		expect(pills[1].question).toBe(changeAxis?.question);
		expect(pills[1].definition).toBe(
			changeAxis?.poles.find((p) => p.id === 'progressivism')?.definition
		);
	});

	test('returns no pills for unclassified older items and retains unknown historical ids', () => {
		expect(classifierPills({})).toEqual([]);
		expect(classifierPills({ sentiment: null, stances: null })).toEqual([]);

		const pills = classifierPills({
			sentiment: 'legacy-tone',
			stances: [
				{ axis: 'legacy-axis', value: 'legacy-pole' },
				{ axis: 'legacy-declined', value: 'not-applicable' }
			]
		});
		expect(pills.map((pill) => [pill.group, pill.id, pill.label])).toEqual([
			['sentiment', 'legacy-tone', 'legacy-tone'],
			['stance', 'legacy-pole', 'legacy-pole']
		]);
	});

	test('maps contrasting classifier tones, non-colliding desk/lens tones, and deterministic source tones', () => {
		const counts = { stancePairs: 5, labelTones: 8, sourceSwatches: 12 };
		const pos = classifierTone({ group: 'sentiment', id: 'positive' }, counts);
		const neg = classifierTone({ group: 'sentiment', id: 'negative' }, counts);
		const neu = classifierTone({ group: 'sentiment', id: 'neutral' }, counts);
		const retired = classifierTone({ group: 'sentiment', id: 'mixed' }, counts);
		expect(new Set([pos.bg, neg.bg, neu.bg]).size).toBe(3);
		expect(retired).toEqual(neu);

		const stanceVars = new Set<string>();
		for (const axis of taxonomy.stance_axes) {
			const [first, second] = axis.poles;
			const toneA = classifierTone({ group: 'stance', axis: axis.id, id: first.id }, counts);
			const toneB = classifierTone({ group: 'stance', axis: axis.id, id: second.id }, counts);
			expect(toneA.bg).not.toBe(toneB.bg);
			expect(toneA.text).not.toBe(toneB.text);
			stanceVars.add(toneA.bg);
			stanceVars.add(toneB.bg);
		}
		expect(stanceVars.size).toBe(taxonomy.stance_axes.length * 2);

		const deskVars = new Set(taxonomy.verticals.map((v) => deskTone(v.id, counts).bg));
		expect(deskVars.size).toBe(taxonomy.verticals.length);
		const activeLenses = taxonomy.lenses.filter((l) => l.status !== 'retired');
		const lensVars = new Set(activeLenses.map((l) => lensTone(l.id, counts).bg));
		expect(lensVars.size).toBe(activeLenses.length);

		const firstSource = sourceTone('the-federal', counts);
		expect(sourceTone('the-federal', counts)).toEqual(firstSource);
		expect(firstSource.bg).toMatch(/^var\(--source-swatch-\d+\)$/);
		expect(firstSource.text).toMatch(/^var\(--source-swatch-\d+-text\)$/);
	});
});

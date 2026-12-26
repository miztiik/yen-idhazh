/** What share of each run's or day's articles did the model put in each class? */
import taxonomy from '../../../../../config/taxonomy.json' with { type: 'json' };
import type { Row } from '../../data/slice-shapes';
import { classifierTone } from '../../reader-tones';
import type { SlotRows } from '../machine/hardware-slots';
import { tally } from './article-mix';
import { shareHeadline, total, type MixCount, type SlotMix } from './slot-mix';

const meaning = (entry: { display_name: string; definition: string }) => `${entry.display_name}: ${entry.definition}`;

/** The key reads as the bars usually stack: the window's largest class first. */
const largestFirst = <T extends MixCount>(parts: readonly T[]) => parts.toSorted((a, b) => total(b.counts) - total(a.counts));

export function kindChart(slots: readonly SlotRows<Row>[], floor: number): SlotMix {
	const split = tally(slots, 'article_kind', taxonomy.article_kinds.map((kind, index) => ({
		id: kind.id, label: kind.display_name, fill: `var(--chart-segment-${index + 1})`
	})), [], 'Unclassified');
	const parts = largestFirst(split.parts);
	return {
		id: 'article-kinds', title: null, about: taxonomy.article_kinds.map(meaning),
		measure: 'share', barOf: 'with a kind', stackOrder: 'descending', ...split, parts,
		headline: shareHeadline(`${parts[0].label} share`, parts[0].counts, split.drawn, floor)
	};
}

/** Positive sits at the bottom and Negative on top; a retired label shows only where it was written. */
export function sentimentChart(slots: readonly SlotRows<Row>[], floor: number): SlotMix {
	const stacked = ['positive', 'mixed', 'negative'];
	const parts = stacked.flatMap((id) => {
		const entry = taxonomy.sentiments.find((sentiment) => sentiment.id === id)!;
		if (entry.status === 'retired' && !slots.some((slot) => slot.rows.some((row) => row.sentiment === id))) return [];
		return [{ id, label: entry.display_name, fill: classifierTone({ group: 'sentiment', id }).text }];
	});
	const split = tally(slots, 'sentiment', parts, taxonomy.sentiments
		.filter((sentiment) => !stacked.includes(sentiment.id))
		.map((sentiment) => ({ id: sentiment.id, label: sentiment.display_name })), 'Unclassified');
	return {
		id: 'article-sentiment', title: null,
		about: taxonomy.sentiments.filter((sentiment) => sentiment.status === 'active').map(meaning),
		measure: 'share', barOf: 'marked positive or negative', stackOrder: 'series', ...split,
		headline: shareHeadline('Positive share', split.parts[0].counts, split.drawn, floor)
	};
}

/** An axis is charted once some slot holds enough positions; the rest are only counted. */
export function stanceCharts(slots: readonly SlotRows<Row>[], floor: number) {
	const charts: SlotMix[] = [];
	const unplotted: { question: string; positions: number }[] = [];
	for (const axis of taxonomy.stance_axes.filter((entry) => entry.status === 'active')) {
		const split = tally(slots, axis.id.replaceAll('-', '_'), axis.poles.map((pole) => ({
			id: pole.id, label: pole.display_name, fill: classifierTone({ group: 'stance', axis: axis.id, id: pole.id }).text
		})), [{ id: axis.decline_id, label: 'Not applicable' }], 'Unclassified');
		if (!split.drawn.some((count) => count >= floor)) {
			unplotted.push({ question: axis.question, positions: total(split.drawn) });
			continue;
		}
		charts.push({
			id: `article-${axis.id}`, title: axis.question, measure: 'share', barOf: 'taking a position',
			stackOrder: 'descending', ...split, parts: largestFirst(split.parts),
			about: [...axis.poles.map((pole) => meaning(pole)), `Not applicable: ${axis.decline_definition}`],
			headline: shareHeadline('Took a position', split.drawn, split.totals, floor)
		});
	}
	return { charts, unplotted };
}

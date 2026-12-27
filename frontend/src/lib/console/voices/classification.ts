/** What share of each run's or day's articles did the model put in each class? */
import taxonomy from '../../../../../config/taxonomy.json' with { type: 'json' };
import type { Row } from '../../data/slice-shapes';
import { classifierTone } from '../../reader-tones';
import type { SlotRows } from '../machine/hardware-slots';
import { labelTally, tally } from './article-mix';
import { shareHeadline, total, type MixCount, type SlotMix } from './slot-mix';

const meaning = (entry: { display_name: string; definition: string }) => `${entry.display_name}: ${entry.definition}`;

const nameOf = (entries: readonly { readonly id: string; readonly display_name: string }[], id: string) =>
	entries.find((entry) => entry.id === id)?.display_name ?? id;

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

/** Bars split the articles filed under a section; the most used keep a colour and any others share a grey part. */
export function sectionCharts(slots: readonly SlotRows<Row>[], limit: number, floor: number): SlotMix[] {
	const sections = labelTally(slots, 'section_ids');
	if (sections.ranked.length === 0) return [];
	const parts = sections.ranked.slice(0, limit).map((id, index) => ({
		label: nameOf(taxonomy.sections, id), fill: `var(--chart-segment-${index + 1})`, counts: sections.marks([id])
	}));
	const others = sections.ranked.slice(limit);
	if (others.length > 0) {
		parts.push({ label: 'Other sections', fill: 'var(--color-text-tertiary)', counts: sections.marks(others) });
	}
	const filed = sections.totals.map((count, index) => count - sections.unlabelled[index]);
	return [{
		id: 'article-sections', title: null,
		about: taxonomy.sections.filter((entry) => entry.status === 'active').map(meaning),
		measure: 'share', barOf: 'filed under a section', stackOrder: 'descending', parts,
		aside: [{ label: 'Unclassified', counts: sections.unlabelled }],
		drawn: slots.map((_, index) => total(parts.map((part) => part.counts[index]))), totals: sections.totals,
		headline: shareHeadline('Filed under a section', filed, sections.totals, floor)
	}];
}

/** One bar timeline per tag, the most used first, all on one scale. */
export function tagCharts(slots: readonly SlotRows<Row>[], limit: number): SlotMix[] {
	const tags = labelTally(slots, 'tags');
	const top = tags.ranked.slice(0, limit).map((id) => ({ id, counts: tags.marks([id]) }));
	const ceiling = Math.max(...top.flatMap(({ counts }) => counts));
	return top.map(({ id, counts }) => {
		const entry = taxonomy.tags.find((tag) => tag.id === id);
		const label = nameOf(taxonomy.tags, id);
		return {
			id: `article-tag-${id}`, title: label, about: entry === undefined ? [] : [entry.definition],
			measure: 'count', ceiling, stackOrder: 'series', parts: [{ label, fill: 'var(--chart-segment-1)', counts }],
			aside: [{ label: 'No tag', counts: tags.unlabelled }], drawn: counts, totals: tags.totals,
			headline: {
				label: 'Stories tagged', unit: 'count',
				values: counts.map((count, index) => tags.totals[index] === 0 ? null : count)
			}
		};
	});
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

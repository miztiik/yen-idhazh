/** What share of each run's or day's articles did the model put in each class? */
import taxonomy from '../../../../../config/taxonomy.json' with { type: 'json' };
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ReadoutLine } from '../../charts/readout';
import type { Row } from '../../data/slice-shapes';
import { classifierTone } from '../../reader-tones';
import { hardwareSlots, type HardwareGrain, type SlotRows } from '../machine/hardware-slots';
import { compareRuns } from '../queries/shared';

export interface ClassCount {
	readonly label: string;
	/** Articles in each slot. */
	readonly counts: readonly number[];
}

export interface ClassChart {
	readonly id: string;
	/** The question the model was asked, where the panel title does not already say it. */
	readonly title: string | null;
	/** What each label means, as the model is told. */
	readonly about: readonly string[];
	readonly headline: { readonly label: string; readonly values: readonly (number | null)[] };
	readonly stackOrder: 'series' | 'descending';
	/** The classes the bars stack. */
	readonly parts: readonly (ClassCount & { readonly fill: string })[];
	/** Classes the bars leave out; the key still counts them. */
	readonly aside: readonly ClassCount[];
	/** What an article in a bar is, for the note on a bar too small to split. */
	readonly barOf: string;
	/** Articles in each slot's bar. */
	readonly drawn: readonly number[];
	/** Every article in each slot. */
	readonly totals: readonly number[];
}

interface Choice { readonly id: string; readonly label: string }

const meaning = (entry: { display_name: string; definition: string }) => `${entry.display_name}: ${entry.definition}`;

/** One row per article in each slot, so a UTC day counts a re-run article once, as its newest run filed it. */
export function classificationSlots(rows: readonly Row[], calendar: readonly string[], grain: HardwareGrain): SlotRows<Row>[] {
	return hardwareSlots(rows, calendar, grain, (row) => ({ date: row.date, runId: row.run_id }))
		.map((slot) => {
			const newest = new Map<Row[string], Row>();
			for (const row of slot.rows) {
				const held = newest.get(row.item_id);
				if (held === undefined || compareRuns(row.run_id, held.run_id) > 0) newest.set(row.item_id, row);
			}
			return { ...slot, rows: [...newest.values()] };
		});
}

/** A share of too few articles misleads, so below the floor there is none. */
export function shareOf(count: number, of: number, floor: number): number | null {
	return of >= floor ? (count / of) * 100 : null;
}

export function percent(value: number): string {
	return value > 0 && value < 1 ? '<1%' : `${Math.round(value)}%`;
}

const total = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);

/** The key reads as the bars usually stack: the window's largest class first. */
const largestFirst = <T extends ClassCount>(parts: readonly T[]) => parts.toSorted((a, b) => total(b.counts) - total(a.counts));

function headline(label: string, counts: readonly number[], of: readonly number[], floor: number): ClassChart['headline'] {
	return { label, values: counts.map((count, index) => shareOf(count, of[index], floor)) };
}

function tally(slots: readonly SlotRows<Row>[], column: string,
	drawn: readonly (Choice & { fill: string })[], aside: readonly Choice[]) {
	const counts = new Map([...drawn, ...aside].map(({ id }) => [id, slots.map(() => 0)]));
	const unclassified = slots.map(() => 0);
	slots.forEach((slot, index) => {
		for (const row of slot.rows) {
			const value = row[column];
			(typeof value === 'string' ? counts.get(value) ?? unclassified : unclassified)[index] += 1;
		}
	});
	const parts = drawn.map(({ id, label, fill }) => ({ label, fill, counts: counts.get(id)! }));
	return {
		parts,
		aside: [...aside.map(({ id, label }) => ({ label, counts: counts.get(id)! })),
			{ label: 'Unclassified', counts: unclassified }],
		drawn: slots.map((_, index) => total(parts.map((part) => part.counts[index]))),
		totals: slots.map((slot) => slot.rows.length)
	};
}

export function kindChart(slots: readonly SlotRows<Row>[], floor: number): ClassChart {
	const split = tally(slots, 'article_kind', taxonomy.article_kinds.map((kind, index) => ({
		id: kind.id, label: kind.display_name, fill: `var(--chart-article-kind-${index + 1})`
	})), []);
	const parts = largestFirst(split.parts);
	return {
		id: 'article-kinds', title: null, about: taxonomy.article_kinds.map(meaning),
		stackOrder: 'descending', barOf: 'with a kind', ...split, parts,
		headline: headline(`${parts[0].label} share`, parts[0].counts, split.drawn, floor)
	};
}

/** Positive sits at the bottom and Negative on top; a retired label shows only where it was written. */
export function sentimentChart(slots: readonly SlotRows<Row>[], floor: number): ClassChart {
	const stacked = ['positive', 'mixed', 'negative'];
	const parts = stacked.flatMap((id) => {
		const entry = taxonomy.sentiments.find((sentiment) => sentiment.id === id)!;
		if (entry.status === 'retired' && !slots.some((slot) => slot.rows.some((row) => row.sentiment === id))) return [];
		return [{ id, label: entry.display_name, fill: classifierTone({ group: 'sentiment', id }).text }];
	});
	const split = tally(slots, 'sentiment', parts, taxonomy.sentiments
		.filter((sentiment) => !stacked.includes(sentiment.id))
		.map((sentiment) => ({ id: sentiment.id, label: sentiment.display_name })));
	return {
		id: 'article-sentiment', title: null,
		about: taxonomy.sentiments.filter((sentiment) => sentiment.status === 'active').map(meaning),
		stackOrder: 'series', barOf: 'marked positive or negative', ...split,
		headline: headline('Positive share', split.parts[0].counts, split.drawn, floor)
	};
}

/** An axis is charted once some slot holds enough positions; the rest are only counted. */
export function stanceCharts(slots: readonly SlotRows<Row>[], floor: number) {
	const charts: ClassChart[] = [];
	const unplotted: { question: string; positions: number }[] = [];
	for (const axis of taxonomy.stance_axes.filter((entry) => entry.status === 'active')) {
		const split = tally(slots, axis.id.replaceAll('-', '_'), axis.poles.map((pole) => ({
			id: pole.id, label: pole.display_name, fill: classifierTone({ group: 'stance', axis: axis.id, id: pole.id }).text
		})), [{ id: axis.decline_id, label: 'Not applicable' }]);
		if (!split.drawn.some((count) => count >= floor)) {
			unplotted.push({ question: axis.question, positions: total(split.drawn) });
			continue;
		}
		charts.push({
			id: `article-${axis.id}`, title: axis.question, stackOrder: 'descending', barOf: 'taking a position', ...split,
			parts: largestFirst(split.parts),
			about: [...axis.poles.map((pole) => meaning(pole)), `Not applicable: ${axis.decline_definition}`],
			headline: headline('Took a position', split.drawn, split.totals, floor)
		});
	}
	return { charts, unplotted };
}

export function classSeries(chart: ClassChart, slots: readonly SlotRows<Row>[], floor: number,
	count: (value: number) => string): SeriesInput[] {
	return chart.parts.map((part) => ({
		// The fill paints the bars; the token is only the fallback the type asks for.
		label: part.label, token: '--chart-1', fill: part.fill, unit: '%',
		points: slots.map((slot, index) => {
			const value = shareOf(part.counts[index], chart.drawn[index], floor);
			return {
				date: slot.date, key: slot.key, value,
				...(value === null ? {} : { shown: `${percent(value)} (${count(part.counts[index])})` })
			};
		})
	}));
}

type KeyEntry = ReadoutLine & { readonly mark?: 'outline' };

/** The reading under a chart: every class of one slot, with what the bars leave out beside it. */
export function classKey(chart: ClassChart, index: number, floor: number, count: (value: number) => string):
	{ groups: KeyEntry[][]; note: string | undefined } {
	const all = chart.totals[index] ?? 0;
	if (all === 0) return { groups: [], note: 'Not recorded' };
	const drawn = chart.drawn[index];
	const stacked: KeyEntry[] = chart.parts.map((part) => {
		const share = shareOf(part.counts[index], drawn, floor);
		const tallied = count(part.counts[index]);
		return { label: part.label, swatch: part.fill, value: share === null ? tallied : `${tallied} (${percent(share)})` };
	});
	const aside: KeyEntry[] = chart.aside.map((entry) => ({
		label: entry.label, swatch: 'var(--color-text-tertiary)', mark: 'outline',
		value: `${count(entry.counts[index])} of ${count(all)}`
	}));
	return {
		groups: [stacked, aside],
		note: drawn >= floor ? undefined
			: `Too few to split: ${count(drawn)} ${drawn === 1 ? 'article' : 'articles'} ${chart.barOf}, and a share needs ${floor}.`
	};
}

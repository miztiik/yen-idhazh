/** Show the counts of published articles by classification as bounded Voices trend plots. */
import taxonomy from '../../../../../config/taxonomy.json' with { type: 'json' };
import { RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain } from '../project-run-day-series';
import type { SeriesInput } from '../../charts/d3/dateSeries';
import type { ChartToken, MovementPolarity } from '../../charts/theme';
import { windowFromDates } from '../../charts/viewport';
import { classifierTone } from '../../reader-tones';

/** What every trend plot needs to know about one drawn column. */
export interface TrendSlot {
	day: string;
	key: string;
	label: string;
	run: number | null;
	total: number;
}

export interface ClassificationBucket extends TrendSlot {
	categories: Readonly<Record<string, number>>;
	sentiment: Readonly<Record<string, number>>;
	sections: Readonly<Record<string, number>>;
	tags: Readonly<Record<string, number>>;
	publishers: Readonly<Record<string, number>>;
	stances: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface ClassificationLiveDay {
	date: string;
	day: ClassificationBucket;
	runs: readonly ClassificationBucket[];
}

export interface ClassificationLiveData {
	readonly days: readonly ClassificationLiveDay[];
	readonly through: string | null;
}

export interface TrendDefinition {
	id: string;
	label: string;
	note: string;
	mode: 'stacked' | 'bars';
	/** The largest share sits at the bottom of every bar; sentiment alone keeps its fixed order. */
	stackOrder: 'series' | 'descending';
	scale?: 'count';
	series: readonly SeriesInput[];
	/** What the bars leave out, named for the legend row. */
	excludedLabel?: string;
	excluded?: readonly { key: string; share: number; count: number }[];
	/** The share the bars do cover, named for the headline above the chart. */
	headLabel?: string;
	/** Whether more of that share is better; unset where no direction is agreed. */
	headPolarity?: MovementPolarity;
}

const TOKENS: readonly ChartToken[] = [
	'--chart-5', '--chart-2', '--chart-6', '--chart-published',
	'--chart-parked-wait', '--chart-1', '--chart-7'
];

/** How many sections and tags a chart names before the rest fold away; set by `config/console/voices.json`. */
export interface TrendLimits {
	sections: number;
	tags: number;
}

const DECLINE = 'not-applicable';

function labelMap(entries: readonly { id: string; display_name: string }[]): ReadonlyMap<string, string> {
	return new Map(entries.map((entry) => [entry.id, entry.display_name]));
}

const ARTICLE_KIND_LABELS = labelMap(taxonomy.article_kinds);
const SENTIMENT_LABELS = labelMap(taxonomy.sentiments);
const SECTION_LABELS = labelMap(taxonomy.sections);
const TAG_LABELS = labelMap(taxonomy.tags);
const STANCE_LABELS = new Map(
	taxonomy.stance_axes.map((axis) => [
		axis.id,
		new Map([
			...axis.poles.map((pole) => [pole.id, pole.display_name] as const),
			[DECLINE, 'Not applicable'] as const
		])
	])
);

function display(id: string, labels: ReadonlyMap<string, string>): string {
	return labels.get(id) ?? (id === 'unclassified' ? 'Unclassified' : id);
}

function stancePaint(axis: string, id: string): string {
	return classifierTone({ group: 'stance', axis, id }).text;
}

/** Smaller grain first and the default; published digests record runs, not shards. */
export const grainChoices = [{ value: 'run', label: 'By run' }, { value: 'day', label: 'By day' }] as const;
export const defaultGrain: RunDayGrain = 'run';

/** The grain a window can draw: a run chart is only readable below the collapse threshold. */
export function effectiveGrain(grain: RunDayGrain, windowDays: number): RunDayGrain {
	return windowDays >= RUN_GRAIN_COLLAPSE_DAYS ? 'day' : grain;
}

/** One UTC day as a single column, and the same day's runs as one column each. */
export interface SlotData<S extends TrendSlot> {
	readonly days: readonly { date: string; day: S; runs: readonly S[] }[];
}

/** The columns a window draws: one per run at the smaller grain, one per day at the bigger one. */
export function trendSlots<S extends TrendSlot>(
	data: SlotData<S>,
	grain: RunDayGrain,
	windowDays: number
): readonly S[] {
	const window = windowFromDates(data.days.map(({ date }) => date), windowDays);
	const drawn = effectiveGrain(grain, windowDays);
	return window === null ? [] : data.days
		.filter(({ date }) => date >= window.start)
		.flatMap((day) => drawn === 'day' ? [day.day] : day.runs);
}

export function classificationSlots(
	data: ClassificationLiveData,
	grain: RunDayGrain,
	windowDays: number
): readonly ClassificationBucket[] {
	return trendSlots(data, grain, windowDays);
}

export type BucketField = 'categories' | 'sentiment' | 'sections' | 'tags' | 'publishers' | 'stances';

const ALL_FIELDS: readonly BucketField[] = ['categories', 'sentiment', 'sections', 'tags', 'publishers', 'stances'];

function keepFields(bucket: ClassificationBucket, fields: readonly BucketField[]): ClassificationBucket {
	const kept: ClassificationBucket = { ...bucket };
	for (const field of ALL_FIELDS) if (!fields.includes(field)) kept[field] = {};
	return kept;
}

/** Keep run columns only inside the widest window that can still draw runs. */
export function keepDrawableRuns<S extends TrendSlot>(days: SlotData<S>['days']): SlotData<S>['days'] {
	const runWindow = windowFromDates(days.map(({ date }) => date), RUN_GRAIN_COLLAPSE_DAYS - 1);
	return days.map((entry) => runWindow !== null && entry.date >= runWindow.start ? entry : { ...entry, runs: [] });
}

/** Keep what one tab draws: its fields, and the runs a window can still draw. */
export function shapeClassificationData(data: ClassificationLiveData, fields: readonly BucketField[]): ClassificationLiveData {
	return {
		through: data.through,
		days: keepDrawableRuns<ClassificationBucket>(data.days).map(({ date, day, runs }) => ({
			date,
			day: keepFields(day, fields),
			runs: runs.map((run) => keepFields(run, fields))
		}))
	};
}

function totalsFor(
	slots: readonly ClassificationBucket[],
	field: 'categories' | 'sentiment' | 'sections' | 'tags' | 'publishers',
	top: number,
	exclude: readonly string[] = [],
	includeOther = true
): {
	ids: string[];
	omitted: string[];
	points: readonly { slot: ClassificationBucket; values: readonly number[] }[];
} {
	const totals = new Map<string, number>();
	for (const slot of slots) {
		for (const [id, count] of Object.entries(slot[field])) {
			if (!exclude.includes(id)) totals.set(id, (totals.get(id) ?? 0) + count);
		}
	}
	const ids = [...totals].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
	const kept = ids.slice(0, top).map(([id]) => id);
	const other = ids.slice(top).map(([id]) => id);
	const seriesIds = [...kept, ...(includeOther && other.length > 0 ? [`other:${other.length}`] : [])];
	return {
		ids: seriesIds,
		omitted: other,
		points: slots.map((slot) => ({
			slot,
			values: [
				...kept.map((id) => slot[field][id] ?? 0),
				...(includeOther && other.length > 0
					? [other.reduce((sum, id) => sum + (slot[field][id] ?? 0), 0)]
					: [])
			]
		}))
	};
}

function labelFor(id: string, labels: ReadonlyMap<string, string> | null): string {
	if (id.startsWith('other:')) return `Other (${id.slice(6)})`;
	return labels === null ? id : display(id, labels);
}

function rankedSeries(
	ids: readonly string[],
	points: readonly { slot: ClassificationBucket; values: readonly number[] }[],
	labels: ReadonlyMap<string, string> | null,
	normalizeBy: 'series' | 'slot' | 'count' = 'series',
	palette: 'categorical' | 'sentiment' | 'kind' = 'categorical'
): readonly SeriesInput[] {
	const taxonomyOrder = labels === null ? [] : [...labels.keys()];
	return ids.map((id, seriesIndex) => ({
		label: labelFor(id, labels),
		token: id === 'unclassified' ? '--color-text-tertiary'
			: TOKENS[(taxonomyOrder.includes(id) ? taxonomyOrder.indexOf(id) : seriesIndex) % TOKENS.length]!,
		...(palette === 'sentiment' && (id === 'positive' || id === 'negative')
			? { fill: `var(--pill-sentiment-${id}-text)` } : {}),
		...(palette === 'kind' && taxonomyOrder.includes(id) ? { fill: `var(--kind-${taxonomyOrder.indexOf(id)})` } : {}),
		unit: normalizeBy === 'count' ? undefined : '%',
		points: points.map(({ slot, values }) => {
			const denominator = normalizeBy === 'series' ? values.reduce((sum, value) => sum + value, 0) : slot.total;
			return {
				date: slot.day,
				...(slot.run === null ? {} : { key: slot.key }),
				value: denominator === 0 ? null : normalizeBy === 'count'
					? values[seriesIndex]! : (values[seriesIndex]! / denominator) * 100
			};
		})
	}));
}

function dimensionTrend(
	id: TrendDefinition['id'],
	label: string,
	note: string,
	field: 'categories' | 'sentiment' | 'sections' | 'tags' | 'publishers',
	labels: ReadonlyMap<string, string> | null,
	slots: readonly ClassificationBucket[],
	mode: TrendDefinition['mode'],
	top: number,
	exclude: readonly string[] = [],
	normalizeBy: 'series' | 'slot' | 'count' = 'series',
	includeOther = true,
	excludedLabel?: string
): TrendDefinition {
	const values = totalsFor(slots, field, top, exclude, includeOther);
	const series = rankedSeries(values.ids, values.points, labels, normalizeBy,
		field === 'sentiment' ? 'sentiment' : field === 'categories' ? 'kind' : 'categorical');
	const left = [...exclude, ...(!includeOther ? values.omitted : [])];
	return {
		id,
		label,
		note,
		mode,
		stackOrder: field === 'sentiment' ? 'series' : 'descending',
		series: field === 'sentiment' ? [...series].sort((a, b) =>
			Number(b.label === SENTIMENT_LABELS.get('positive')) - Number(a.label === SENTIMENT_LABELS.get('positive'))) : series,
		...(excludedLabel === undefined ? {} : { excludedLabel }),
		excluded: field === 'tags' || left.length === 0
			? undefined
			: slots.map((slot) => {
				const count = left.reduce((sum, id) => sum + (slot[field][id] ?? 0), 0);
				return { key: slot.key, count, share: slot.total === 0 ? 0 : count / slot.total };
			})
	};
}

export function classificationTrends(
	slots: readonly ClassificationBucket[],
	limits: TrendLimits,
	exampleTags = false
): readonly TrendDefinition[] {
	const tagSlots = exampleTags ? slots.map((slot, column) => ({
		...slot,
		tags: Object.fromEntries([...TAG_LABELS.keys()].slice(0, limits.tags).map((id, tag) => [
			id, Math.round(slot.total * (6 + tag * 3 + ((column + tag * 2) % 7)) / 100)
		]))
	})) : slots;
	return [
		{ ...dimensionTrend(
			'categories',
			'Categories',
			'One article kind per article, as a share of the articles the model classified. The largest share starts at the bottom of each bar. Articles with no kind are counted below the chart, not drawn.',
			'categories',
			ARTICLE_KIND_LABELS,
			slots,
			'stacked',
			ARTICLE_KIND_LABELS.size + 1,
			['unclassified'],
			'series',
			true,
			'Unclassified'
		), headLabel: 'Classified', headPolarity: 'higher-is-better' },
		{ ...dimensionTrend(
			'sentiment',
			'Sentiment',
			'Share among articles marked Positive or Negative. Neutral and other outcomes are counted below the chart, not drawn.',
			'sentiment',
			SENTIMENT_LABELS,
			slots,
			'stacked',
			SENTIMENT_LABELS.size + 1,
			[...new Set(slots.flatMap(({ sentiment }) => Object.keys(sentiment)))]
				.filter((id) => id !== 'positive' && id !== 'negative'),
			'series',
			true,
			'Neutral or unclassified'
		), headLabel: 'Positive or negative' },
		{ ...dimensionTrend(
			'sections',
			'Sections',
			`Top ${limits.sections} sections as a share of the articles that have one; the rest stay visible as Other. Articles with no section are counted below the chart, not drawn.`,
			'sections',
			SECTION_LABELS,
			slots,
			'stacked',
			limits.sections,
			['unclassified'],
			'series',
			true,
			'Unclassified'
		), headLabel: 'Placed in a section', headPolarity: 'higher-is-better' },
		dimensionTrend(
			'tags',
			'Tags',
			`Up to ${limits.tags} tags by article count in this window. Tags overlap, so each has its own bar timeline on the same scale.`,
			'tags',
			TAG_LABELS,
			tagSlots,
			'bars',
			limits.tags,
			[],
			'slot',
			false
		)
	];
}

export function stanceTrends(
	slots: readonly ClassificationBucket[],
	exampleAxis: string | null = null
): readonly TrendDefinition[] {
	return taxonomy.stance_axes
		.filter((axis) => axis.status === 'active')
		.map((axis) => {
			const ids = axis.poles.map((pole) => pole.id);
			const sampleCounts = (total: number, index: number) => {
				const positioned = Math.floor(total * (0.25 + (index % 4) * 0.05));
				const first = Math.round(positioned * (0.34 + (index % 5) * 0.09));
				return [first, positioned - first];
			};
			const points = slots.map((slot, index) => ({
				slot,
				values: exampleAxis === axis.id ? sampleCounts(slot.total, index) : ids.map((id) => slot.stances[axis.id]?.[id] ?? 0)
			}));
			return {
				id: axis.id,
				label: axis.question,
				note: `${axis.poles.map((pole) => `${pole.display_name}: ${pole.definition}`).join(' ')} ${axis.decline_definition}`,
				mode: 'stacked' as const,
				stackOrder: 'descending' as const,
				series: rankedSeries(ids, points, STANCE_LABELS.get(axis.id) ?? null)
					.map((series, index) => ({ ...series, fill: stancePaint(axis.id, ids[index]!) })),
				excludedLabel: 'Not applicable or unclassified',
				headLabel: 'Took a position',
				excluded: points.map(({ slot, values }) => {
					const count = slot.total - values.reduce((sum, value) => sum + value, 0);
					return { key: slot.key, count, share: slot.total === 0 ? 0 : count / slot.total };
				})
			};
		});
}

/** The voices that supplied the most articles, as counts stacked with the largest at the bottom. */
export function voicesTrend(slots: readonly ClassificationBucket[], top: number): TrendDefinition {
	const trend = dimensionTrend(
		'voices',
		`Top ${top} voices`,
		`Only the top ${top} voices by article count are plotted. All other voices remain in the reading below the chart.`,
		'publishers',
		null,
		slots,
		'stacked',
		top,
		[],
		'count',
		false,
		'All other voices'
	);
	return { ...trend, scale: 'count', headLabel: 'From the top voices' };
}

/** The share of each day's articles a chart's bars cover, for the headline and its change on the day before. */
export function coveredPerDay(
	days: readonly TrendSlot[],
	trend: TrendDefinition
): readonly { day: string; value: number | null }[] {
	const left = new Map((trend.excluded ?? []).map((entry) => [entry.key, entry.share]));
	return days.map((slot) => ({
		day: slot.day,
		value: slot.total === 0 || !left.has(slot.key) ? null : (1 - left.get(slot.key)!) * 100
	}));
}


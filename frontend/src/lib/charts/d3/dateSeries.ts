/** What is changing: named series over dated points, as lines or as stacked bars.
 *
 * Lines are for reading each series on its own; stacked bars are for the mix
 * of one total, one bar a day. Both shapes come out of this one call over the
 * same days and the same value axis, so switching between them re-draws the
 * same numbers and derives nothing new.
 *
 * **A missing date is a gap, never a zero.** A line breaks across it and a stack
 * draws no segment for it, because a zero says the reading was taken and came
 * back nothing - a claim about a date nobody measured.
 *
 * **The dates on the axis come from `dayTicks`**, the one rule this console has
 * for a date axis, and never from an axis generator.
 */
import { area, curveMonotoneX, curveStepAfter, line, stack, stackOrderDescending } from 'd3-shape';

import { dayTicks, type DayTick, type Frame } from '../frame';
import { measuredTrendPath, measuredTrendPoints } from '../measured-trend';
import type { ChartToken } from '../theme';
import { logValueAxis, valueAxis, type ValueAxis } from './axis';
import { bandScale } from './scale';
import { checkedRule, LEGACY_MODEL_RULE, ruleBoundaries, ruleEvents, type ModelRule, type RuleBoundary } from './model-rule';
import { spreadPaint } from './spread-paint';
import { readoutOf, type Readout, type ReadoutInput, type ReadoutInputSeries } from '../readout';
import { formatNumber, type NumberFormatConfig } from '../../number-format';

/** One reading: a calendar year (`YYYY`) or UTC date (`YYYY-MM-DD`), and its
 * value or null where none was recorded. */
export interface SeriesPoint {
	date: string;
	/** Optional unique slot key when multiple runs share one UTC date. Defaults to `date`. */
	key?: string;
	value: number | null;
	/** Observations within one date column, without a single aggregate value. */
	samples?: readonly { value: number; offset: number; paint?: string }[];
	paint?: string;
	/** The words the readout prints for this reading in place of its number. */
	shown?: string;
	/** The band drawn behind the line on this day, from `low` to `high`. The
	 * series must say in `spreadLabels` how the readout gives its edges. */
	spread?: { low: number; high: number };
}

/** What a band's two edges are called in the readout. */
export interface SpreadLabels {
	low: string;
	high: string;
}

type SeriesLineStyle = 'step' | 'step-guide' | 'dotted' | 'points';
type SeriesMarker = 'filled' | 'open' | 'none';

export interface SeriesInput {
	label: string;
	token: ChartToken;
	points: readonly SeriesPoint[];
	/** Held readings step; measured lines may be dotted to distinguish overlapping series. */
	lineStyle?: SeriesLineStyle;
	/** A stroke dash list of the series' own, so lines that share a paint stay apart. */
	dash?: string;
	/** Drawn at the axis width, for a companion line read against a main one. */
	thin?: boolean;
	/** Measured line points are filled unless the series calls for an outline. */
	marker?: SeriesMarker;
	/** A paint of the series' own in place of its token: a step of an ordered
	 * ramp, which is a mix of a token and not a token. */
	fill?: string;
	/** Drawn as the hatch for a known thing with no reading, in place of a fill. */
	hatched?: boolean;
	/** Draw bar marks as open-bottom hollow frames instead of solid fills. */
	outline?: boolean;
	/** On a line plot, set the axis and the readout but draw nothing, because
	 * other marks draw these readings. In a stack, list in the readout only:
	 * neither drawn nor added to the total. */
	tooltipOnly?: boolean;
	/** Printed after each of this series' readings in the readout, so a share
	 * reads `92%` and not `92`, and after each tick of the value axis when every
	 * series on that axis names the same unit. */
	unit?: string;
	/** Required wherever a point carries a spread, so a band is never drawn
	 * without the figures that bound it. Edge names give the readout one row per
	 * edge; `in-reading` gives none, and each banded point's `shown` states the
	 * range, for plots where two rows per series would bury the reading. */
	spreadLabels?: SpreadLabels | 'in-reading';
}

export interface DateSeriesOptions {
	frame: Frame;
	stacked?: boolean;
	/** Draw non-additive series from the same zero baseline instead of stacking. */
	overlaid?: boolean;
	/** Rank each day's parts independently; other charts retain their declared series order. */
	stackOrder?: 'series' | 'descending';
	/** Keep the declared series order when two ranked daily parts have equal size. */
	stackTies?: 'series';
	/** Explicitly mark observed baseline zeros. A nonempty stack never marks its zero-valued parts. */
	markBarZeros?: boolean;
	/** Draw the calendar when the caller has its own unmeasured-day marks. */
	allowEmptyColumns?: boolean;
	/** Keep whole-number count bounds and ticks on the value axis. */
	integerTicks?: boolean;
	/** Off for a line whose values sit far from zero, so the axis fits them with air. */
	zero?: boolean;
	/** `chart.tick_density` - the most dates the axis may carry. */
	density: number;
	/** Axis labels for columns that share a date, one per column in drawn order. */
	names?: readonly string[];
	/** How many ticks the value axis aims for. */
	valueTicks: number;
	/** Keep the scale above a guide even when no reading crosses it. */
	minimumCeiling?: number;
	/** Positive values of extra marks sharing a log word or duration axis. */
	logExtent?: readonly number[];
	/** Readings other plots draw on the same linear axis, so their scales match. */
	extent?: readonly number[];
	/** Draw an adaptive log line axis with recorded zeros marked separately. */
	logZeroLane?: boolean;
	/** End a log axis at the first 1, 2 or 5 step above the data, not the next decade. */
	logTightTop?: boolean;
	/** Fit a strictly positive log domain without extending past this upper bound. */
	logCeiling?: number;
	/** How the value axis writes a tick, for a caller whose ticks need more than
	 * the series' unit after them. It wins over that unit. Without it a tick
	 * carries the unit every series names, or else uses the shared number style. */
	valueFormat?: (value: number) => string;
	number_format: NumberFormatConfig;
	/** The share of each day's column left empty beside its bar, 0 to 1. */
	padding: number;
	rule: ModelRule;
	rules?: readonly { at: number; label: string }[];
	domain?: [number, number];
	/** Non-negative stage durations stay intact; overlap is deducted beside the stack. */
	reconciliation?: {
		work: SeriesInput;
		overlap: SeriesInput;
		/** Independent trends share the value axis but never enter the stack. */
		companions?: readonly SeriesInput[];
	};
}

/** Old callers keep their drawing; new chart options require a declared rule. */
export type LegacyDateSeriesOptions = Omit<DateSeriesOptions, 'rule' | 'rules' | 'domain' | 'reconciliation' | 'valueFormat' | 'overlaid' | 'integerTicks' | 'zero' | 'names'> & {
	rule?: never; rules?: never; domain?: never; reconciliation?: never; valueFormat?: never; overlaid?: never; integerTicks?: never; zero?: never; names?: never;
};

export interface PlacedPoint {
	date: string;
	slotKey?: string;
	value: number;
	x: number;
	y: number;
	paint?: string;
	/** No reading on either side of it, so a line cannot draw it and the
	 * component puts a dot there. */
	alone: boolean;
}

export interface SeriesLine {
	label: string;
	token: ChartToken;
	path: string;
	points: PlacedPoint[];
	spread: string;
	dotted?: boolean;
	guide?: boolean;
	dash?: string;
	thin?: boolean;
	marker?: SeriesMarker;
	strokeStops?: readonly { x: number; paint: string }[];
}

export interface SeriesBar {
	date: string;
	slotKey?: string;
	label: string;
	token: ChartToken;
	/** What the bar is filled with: the series' own paint, or its token. */
	fill: string;
	hatched: boolean;
	outline?: boolean;
	strokeWidth?: number;
	/** Part an outline top cap where a taller solid bar rises through it, or halo it on ultra-narrow columns. */
	capBreak?: { x: number; width: number; mode: 'knockout' | 'halo' };
	/** Split baseline zero wings when an outline series flanks an inset solid slot. */
	zeroSegments?: readonly { x1: number; x2: number }[];
	value: number;
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Where two stacked segments of one day meet. A line of the ground is drawn
 * over it, so two segments of one colour still read as two, and neither loses
 * height to it. */
export interface SeriesJoin {
	x: number;
	y: number;
	width: number;
}

export interface SeriesGeometry {
	frame: Frame;
	dates: string[];
	/** Unique slot keys when multiple runs share a UTC date; equals `dates` on daily series. */
	keys?: string[];
	/** Where each day's column is centred, in the chart's own pixels. */
	columns: number[];
	/** How wide one day's column is drawn, in the chart's own pixels. */
	bandwidth: number;
	/** Distance between adjacent column centres, in the chart's own pixels. */
	step: number;
	ticks: DayTick[];
	axis: ValueAxis;
	stacked: boolean;
	overlaid: boolean;
	logarithmic?: boolean;
	/** Stacked charts may also carry independent companion lines. */
	lines: SeriesLine[];
	/** Empty when lines. */
	bars: SeriesBar[];
	/** Empty when not stacked. */
	joins: SeriesJoin[];
	rule: ModelRule;
	boundaries: RuleBoundary[];
	events: NonNullable<ReadoutInput['events']>;
	readout: Readout;
	rules: { at: number; label: string; y: number }[];
	reconciliation?: {
		work: { label: string; token: ChartToken };
		overlap: { label: string; token: ChartToken };
		marks: {
			date: string;
			work: number;
			overlap: number;
			top: number;
			y: number;
			x: number;
			end: number;
			bracket: number;
		}[];
	};
}

const DATE_OR_YEAR = /^\d{4}(?:-\d{2}-\d{2})?$/;

function validDateOrYear(value: string): boolean {
	if (!DATE_OR_YEAR.test(value)) return false;
	if (value.length === 4) return true;
	const date = new Date(`${value}T00:00:00Z`);
	return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Each series' readings keyed by slot, refusing what cannot be one reading per slot. */
function bySlot(
	series: readonly SeriesInput[],
	bars = false,
	slotMeta?: { dateByKey: Map<string, string>; orderByKey: Map<string, number> }
): Map<string, number | null>[] {
	const labels = new Set<string>();
	const dateByKey = slotMeta?.dateByKey ?? new Map<string, string>();
	const orderByKey = slotMeta?.orderByKey ?? new Map<string, number>();
	return series.map((entry) => {
		if (labels.has(entry.label)) throw new Error(`Two series are both called "${entry.label}".`);
		labels.add(entry.label);
		const slots = new Map<string, number | null>();
		for (const point of entry.points) {
			if (!validDateOrYear(point.date)) {
				throw new Error(`"${point.date}" is not a UTC date written YYYY-MM-DD or a year written YYYY.`);
			}
			const slotKey = point.key ?? point.date;
			if (!slotKey.trim()) throw new Error(`"${entry.label}" has an empty slot key on ${point.date}.`);
			const existingDate = dateByKey.get(slotKey);
			if (existingDate !== undefined && existingDate !== point.date) {
				throw new Error(`Slot "${slotKey}" maps to both ${existingDate} and ${point.date}.`);
			}
			if (!dateByKey.has(slotKey)) {
				dateByKey.set(slotKey, point.date);
				orderByKey.set(slotKey, orderByKey.size);
			}
			if (slots.has(slotKey)) throw new Error(`"${entry.label}" has two readings for ${slotKey}.`);
			if (point.samples !== undefined && (bars || point.value !== null || point.spread !== undefined ||
				point.samples.length === 0 || point.samples.some(({ value, offset }, index, samples) =>
					!Number.isFinite(value) || !Number.isFinite(offset) || Math.abs(offset) > 0.5 ||
					(index > 0 && offset <= samples[index - 1].offset)))) {
				throw new Error(`"${entry.label}" needs ordered samples within its date column, without an aggregate.`);
			}
			slots.set(slotKey, point.value !== null && Number.isFinite(point.value) ? point.value : null);
		}
		return slots;
	});
}

/** A reading in the shared number style, then its unit. The readout and the
 * value axis both write a series' figures this way, so they cannot disagree
 * about the unit. */
function withUnit(numberFormat: NumberFormatConfig, unit: string | undefined): (value: number) => string {
	return (value) => `${formatNumber(value, numberFormat)}${unit ?? ''}`;
}

/** Half a tick of air either side, so a fitted line does not ride the frame. */
function withAir(values: readonly number[], ticks: number): number[] {
	const finite = values.filter(Number.isFinite);
	if (finite.length === 0) return [];
	const low = Math.min(...finite);
	const high = Math.max(...finite);
	const air = (high - low || Math.abs(high) || 1) / (2 * ticks);
	return [low >= 0 ? Math.max(0, low - air) : low - air, high + air];
}

/** The unit every series on one axis names, or undefined where they differ or
 * none names one: a suffix on the axis would be wrong for a series that
 * measures something else. */
function sharedUnit(series: readonly SeriesInput[]): string | undefined {
	const [first] = series;
	return first !== undefined && series.every((entry) => entry.unit === first.unit) ? first.unit : undefined;
}

/** The readout rows for a series' two spread edges, none where it draws no band. */
function spreadRows(
	entry: SeriesInput,
	slotKeys: readonly string[],
	format: (value: number) => string
): ReadoutInputSeries[] {
	const labels = entry.spreadLabels;
	if (labels === undefined || labels === 'in-reading') return [];
	const byKey = new Map(entry.points.map((point) => [point.key ?? point.date, point.spread]));
	return (['low', 'high'] as const).map((edge) => ({
		label: labels[edge],
		swatch: spreadPaint(entry.token),
		values: slotKeys.map((slotKey) => byKey.get(slotKey)?.[edge] ?? null),
		format
	}));
}

/** The series over their days, or null where not one day holds a reading. */
export function dateSeries(series: readonly SeriesInput[], opts: DateSeriesOptions): SeriesGeometry | null;
export function dateSeries(series: readonly SeriesInput[], opts: LegacyDateSeriesOptions): SeriesGeometry | null;
export function dateSeries(series: readonly SeriesInput[], opts: DateSeriesOptions | LegacyDateSeriesOptions): SeriesGeometry | null {
	const box = opts.frame;
	const rule = checkedRule(opts.rule ?? LEGACY_MODEL_RULE);
	const stacked = opts.stacked ?? false;
	const overlaid = opts.overlaid ?? false;
	if (stacked && overlaid) {
		throw new Error('A date series is either stacked or overlaid, never both.');
	}
	const barsMode = stacked || overlaid;
	const logZeroLane = opts.logZeroLane === true;
	const logCeiling = opts.logCeiling;
	const logarithmic = logZeroLane || opts.logExtent !== undefined || logCeiling !== undefined;
	const reconciliation = opts.reconciliation;
	if (reconciliation !== undefined && (!stacked || opts.padding <= 0 || opts.padding >= 1)) {
		throw new Error('Work reconciliation needs stacked durations with space between their bars.');
	}
	const slotMeta = { dateByKey: new Map<string, string>(), orderByKey: new Map<string, number>() };
	const readings = bySlot(series, barsMode, slotMeta);
	const companions = reconciliation?.companions ?? [];
	const extra = reconciliation === undefined ? [] : [reconciliation.work, reconciliation.overlap, ...companions];
	for (const entry of extra) {
		for (const point of entry.points) {
			if (point.value !== null && (!Number.isFinite(point.value) || point.value < 0)) {
				throw new Error(`"${entry.label}" needs a non-negative reading or null on ${point.date}.`);
			}
		}
	}
	const extraReadings = extra.length === 0 ? [] : bySlot([...series, ...extra], true, slotMeta).slice(series.length);
	const allReadings = [...readings, ...extraReadings];
	const slotKeys = [...slotMeta.dateByKey.keys()].sort((a, b) =>
		slotMeta.dateByKey.get(a)!.localeCompare(slotMeta.dateByKey.get(b)!) ||
		slotMeta.orderByKey.get(a)! - slotMeta.orderByKey.get(b)!
	);
	const dates = slotKeys.map((key) => slotMeta.dateByKey.get(key)!);
	const hasRunKeys = slotKeys.some((key, idx) => key !== dates[idx]);
	const values = readings.flatMap((days) => [...days.values()].filter((value): value is number => value !== null));
	for (const entry of series) {
		for (const point of entry.points) {
			for (const sample of point.samples ?? []) values.push(sample.value);
		}
	}
	const companionValues = extraReadings.slice(2).flatMap((days) =>
		[...days.values()].filter((value): value is number => value !== null));
	if (logarithmic && (barsMode || opts.domain !== undefined || (logZeroLane && logCeiling !== undefined)
		|| opts.logExtent?.some((value) => !Number.isFinite(value) || value <= 0))) {
		throw new Error('A log date axis needs positive extents, no bars or linear domain, and either a zero lane or a fitted ceiling.');
	}
	if (values.length === 0 && companionValues.length === 0 && !(opts.logExtent?.length) &&
		!(opts.allowEmptyColumns && slotKeys.length > 0)) return null;
	if (barsMode && values.some((value) => value < 0)) {
		throw new RangeError(stacked
			? 'A stacked bar adds its parts, and a negative part cannot be added to a total.'
			: 'An overlaid bar starts at zero, and a negative reading cannot draw above the baseline.');
	}

	const band = bandScale(slotKeys, box, 'x', opts.padding);
	const columns = slotKeys.map((slotKey) => (band(slotKey) ?? 0) + band.bandwidth() / 2);
	const rawTicks = dayTicks(dates, { density: opts.density, columns, bounds: [box.left, box.right], labels: box.labels, names: opts.names });
	const ticks = !hasRunKeys || opts.names !== undefined
		? rawTicks
		: (() => {
				const deduped = [...rawTicks];
				let carried = '';
				for (let at = deduped.length - 1; at >= 0; at -= 1) {
					if (deduped[at]!.text === '') continue;
					if (deduped[at]!.date === carried) deduped[at] = { ...deduped[at]!, text: '' };
					else carried = deduped[at]!.date;
				}
				return deduped;
			})();
	const rules = opts.rules ?? [];
	for (const named of rules) {
		if (!Number.isFinite(named.at) || !named.label.trim()) throw new Error('A date series rule needs at and a label.');
	}
	const spreads = series.flatMap((entry) => entry.points.flatMap((point) => {
		if (point.spread === undefined) return [];
		if (barsMode) throw new Error(`"${entry.label}" carries a spread, and a bar chart draws none.`);
		if (entry.spreadLabels === undefined) throw new Error(`"${entry.label}" draws a spread on ${point.date} and does not name its two edges.`);
		if (entry.spreadLabels === 'in-reading' && point.shown === undefined) throw new Error(`"${entry.label}" draws a spread on ${point.date} and its reading does not give the range.`);
		const { low, high } = point.spread;
		if (point.value === null || !Number.isFinite(low) || !Number.isFinite(high) || low > point.value || high < point.value) throw new Error(`"${entry.label}" has an invalid spread on ${point.date}.`);
		return [low, high];
	}));
	const boundaryDates = !hasRunKeys
		? dates
		: dates.map((date, idx) => (idx > 0 && dates[idx - 1] === date ? '' : date));
	const metadata = {
		rule,
		boundaries: ruleBoundaries(rule, boundaryDates, columns, box.left),
		events: ruleEvents(rule, boundaryDates),
		readout: readoutOf({
			type: 'dateSeries',
			columns: slotKeys,
			series: [...series, ...extra].flatMap((entry, index) => {
				const format = withUnit(opts.number_format, entry.unit);
				const worded = new Map(entry.points.flatMap((point) =>
					point.shown === undefined ? [] : [[point.key ?? point.date, point.shown] as const]));
				return [{
					label: entry.label,
					swatch: entry.fill ?? `var(${entry.token})`,
					...(entry.outline || entry.marker === 'open' ? { swatchStyle: 'outline' as const } : {}),
					values: slotKeys.map((slotKey) => {
						const value = allReadings[index].get(slotKey) ?? null;
						return value === null ? null : worded.get(slotKey) ?? value;
					}),
					format
				}, ...spreadRows(entry, slotKeys, format)];
			}),
			notMeasured: 'Not recorded.',
			resting: 'last'
		})
	};
	const unit = sharedUnit(series);
	const tickFormat = opts.valueFormat ?? (unit === undefined ? undefined : withUnit(opts.number_format, unit));
	function axisFor(readings: readonly number[]): ValueAxis {
		if (logarithmic) {
			if ([...spreads, ...rules.map(({ at }) => at)].some((value) => value <= 0)) {
				throw new Error('A log date axis cannot draw zero or negative guides or bands.');
			}
			return logValueAxis([...readings, ...spreads, ...(opts.logExtent ?? []), ...rules.map((named) => named.at)], box, {
				zeroLane: logZeroLane, tightTop: opts.logTightTop, format: tickFormat, number_format: opts.number_format,
				fit: logCeiling === undefined ? undefined : { ceiling: logCeiling, tickCount: opts.valueTicks }
			});
		}
		const bounds = [
			...readings, ...spreads, ...rules.map((named) => named.at), ...(opts.extent ?? []),
			...(opts.minimumCeiling === undefined ? [] : [opts.minimumCeiling])
		];
		const axis = valueAxis(opts.zero === false ? withAir(bounds, opts.valueTicks) : bounds, box, {
			along: 'y',
			ticks: opts.valueTicks,
			zero: opts.zero,
			format: tickFormat,
			integer: opts.integerTicks,
			number_format: opts.number_format
		});
		if (opts.domain === undefined) return axis;
		const [low, high] = opts.domain;
		// Adding shares can put a full stack a few floating-point steps over its ceiling.
		const slack = stacked ? Number.EPSILON * Math.max(1, Math.abs(high)) * series.length : 0;
		if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high ||
			readings.some((value) => value < low || value > high + slack) ||
			[...spreads, ...rules.map((named) => named.at)].some((value) => value < low || value > high)) {
			throw new Error('The date series domain must contain all readings, spreads and rules.');
		}
		const placed = valueAxis([low, high], box, {
			along: 'y',
			ticks: opts.valueTicks,
			zero: false,
			format: tickFormat,
			integer: opts.integerTicks,
			number_format: opts.number_format
		});
		const scale = (value: number) => box.bottom - (value - low) / (high - low) * box.innerHeight;
		return { ...placed, domain: [low, high], scale, ticks: placed.ticks.filter((tick) => tick.value >= low && tick.value <= high).map((tick) => ({ ...tick, at: scale(tick.value) })) };
	}

	function placeLines(entries: readonly SeriesInput[], cells: readonly Map<string, number | null>[], axis: ValueAxis): SeriesLine[] {
		return entries.flatMap((entry, index) => {
			if (entry.tooltipOnly) return [];
			const pointsOnly = entry.lineStyle === 'points';
			const stepped = entry.lineStyle === 'step' || entry.lineStyle === 'step-guide';
			// The band's edges take the trace's curve, so the two bend together between dates.
			const curve = stepped ? curveStepAfter : curveMonotoneX;
			const byKey = new Map(entry.points.map((point) => [point.key ?? point.date, point]));
			const slots = slotKeys.flatMap((slotKey, at) => {
				const date = dates[at]!;
				const point = byKey.get(slotKey);
				if (point?.samples !== undefined) return point.samples.map(({ value, offset, paint }) => ({
					date, ...(hasRunKeys ? { slotKey } : {}), value, x: columns[at] + offset * band.bandwidth(), y: axis.scale(value), paint
				}));
				const value = cells[index].get(slotKey) ?? null;
				return [value === null ? null : { date, ...(hasRunKeys ? { slotKey } : {}), value, x: columns[at], y: axis.scale(value), paint: point?.paint }];
			});
			const spread = area<string>().curve(curve).defined((slotKey) => byKey.get(slotKey)?.spread !== undefined)
				.x((_, at) => columns[at])
				.y0((slotKey) => axis.scale(byKey.get(slotKey)?.spread?.low ?? 0))
				.y1((slotKey) => axis.scale(byKey.get(slotKey)?.spread?.high ?? 0))(slotKeys) ?? '';
			const connected = logZeroLane ? slots.map((point) => point?.value === 0 ? null : point) : slots;
			const path = pointsOnly ? '' : stepped
				? line<(typeof slots)[number]>().curve(curve)
					.defined((point) => point !== null)
					.x((point) => point!.x).y((point) => point!.y)(connected) ?? ''
				: measuredTrendPath(connected);
			const positivePoints = measuredTrendPoints(connected);
			// Keep the real zero in sample order for readouts and inspected dots, never in the log path.
			const points = (logZeroLane
				? [...positivePoints, ...slots.flatMap((point) => point?.value === 0 ? [{ ...point, alone: true }] : [])].sort((a, b) => a.x - b.x)
				: positivePoints).map((point) => pointsOnly ? { ...point, alone: true } : point);
			return { label: entry.label, token: entry.token, path, points,
				spread, marker: entry.marker, dash: entry.dash, thin: entry.thin,
				...(entry.lineStyle === 'step-guide' ? { dotted: true, guide: true }
					: entry.lineStyle === 'dotted' ? { dotted: true } : {}) };
		});
	}

	if (!barsMode) {
		const axis = axisFor(values);
		const lines = placeLines(series, readings, axis);
		return { frame: box, dates, ...(hasRunKeys ? { keys: slotKeys } : {}), columns, bandwidth: band.bandwidth(), step: band.step(), ticks, axis, stacked: false, overlaid: false, ...(logarithmic ? { logarithmic } : {}), lines, bars: [], joins: [], ...metadata, rules: rules.map((named) => ({ ...named, y: axis.scale(named.at) })) };
	}

	if (overlaid) {
		const axis = axisFor([0, ...values]);
		const bandwidth = band.bandwidth();
		const strokeWidth = bandwidth >= 10 ? 1.5 : 1;
		const hasOutline = series.some((entry) => entry.outline);
		const hasSolid = series.some((entry) => !entry.outline);
		const mixed = hasOutline && hasSolid;
		const inset = !mixed ? 0
			: bandwidth >= 10 ? Math.min(Math.max(3.5, Math.round(bandwidth * 0.22)), (bandwidth - 4) / 2)
			: bandwidth >= 6 ? 2
			: 0;
		const innerWidth = bandwidth - 2 * inset;
		const maxSolidBySlot = new Map<string, number>();
		if (mixed) {
			for (let index = 0; index < series.length; index += 1) {
				if (series[index].outline) continue;
				for (const slotKey of slotKeys) {
					const reading = readings[index].get(slotKey);
					if (reading !== null && reading !== undefined) {
						maxSolidBySlot.set(slotKey, Math.max(maxSolidBySlot.get(slotKey) ?? -1, reading));
					}
				}
			}
		}
		const gapCut = inset > strokeWidth ? Math.min(1.5, Math.max(0.5, (inset - strokeWidth) * 0.5)) : 0;
		const bars: SeriesBar[] = series.flatMap((entry, index) => {
			const fill = entry.fill ?? `var(${entry.token})`;
			const outline = entry.outline ?? false;
			return slotKeys.flatMap((slotKey, slotAt) => {
				const date = dates[slotAt]!;
				const value = readings[index].get(slotKey) ?? null;
				if (value === null || (value === 0 && !opts.markBarZeros)) return [];
				const colX = band(slotKey) ?? 0;
				if (!outline) {
					const x = colX + inset;
					const height = value === 0 ? 0 : Math.max(1, box.bottom - axis.scale(value));
					return [{
						date, ...(hasRunKeys ? { slotKey } : {}), label: entry.label, token: entry.token, fill, hatched: entry.hatched ?? false,
						value, x, y: box.bottom - height, width: innerWidth, height
					}];
				}
				if (value === 0) {
					const zeroSegments = mixed && inset >= 2
						? [
							{ x1: colX, x2: Math.max(colX + 1, colX + inset - 1) },
							{ x1: Math.min(colX + bandwidth - 1, colX + bandwidth - inset + 1), x2: colX + bandwidth }
						]
						: undefined;
					return [{
						date, ...(hasRunKeys ? { slotKey } : {}), label: entry.label, token: entry.token, fill, hatched: false, outline: true,
						strokeWidth, ...(zeroSegments === undefined ? {} : { zeroSegments }),
						value: 0, x: colX, y: box.bottom, width: bandwidth, height: 0
					}];
				}
				const height = Math.max(strokeWidth + 1, box.bottom - axis.scale(value));
				const y = box.bottom - height;
				const solidHeight = maxSolidBySlot.get(slotKey) ?? -1;
				const capBreak: SeriesBar['capBreak'] = !mixed ? undefined
					: inset > 0 && solidHeight > value
						? { x: colX + inset - gapCut, width: innerWidth + 2 * gapCut, mode: 'knockout' }
					: inset === 0 && solidHeight >= value
						? { x: colX, width: bandwidth, mode: 'halo' }
					: undefined;
				return [{
					date, ...(hasRunKeys ? { slotKey } : {}), label: entry.label, token: entry.token, fill, hatched: false, outline: true,
					strokeWidth, ...(capBreak === undefined ? {} : { capBreak }),
					value, x: colX, y, width: bandwidth, height
				}];
			});
		});
		return {
			frame: box, dates, ...(hasRunKeys ? { keys: slotKeys } : {}), columns, bandwidth, step: band.step(), ticks, axis, stacked: false, overlaid: true,
			lines: [], bars, joins: [], ...metadata, rules: rules.map((named) => ({ ...named, y: axis.scale(named.at) }))
		};
	}

	// A stack draws and sums only its own series; a tooltip-only one is still listed in the readout.
	const drawn = series.flatMap((entry, index) => entry.tooltipOnly ? [] : [index]);
	const keys = drawn.map((index) => series[index]!.label);
	const table = slotKeys.map((slotKey) =>
		Object.fromEntries(drawn.map((index) => [series[index]!.label, readings[index]!.get(slotKey) ?? null]))
	);
	const layers = stack<Record<string, number | null>, string>()
		.keys(keys)
		.value((day, key) => day[key] ?? 0)(table);
	const rankedStack = stack<Record<string, number | null>, string>()
		.keys(opts.stackTies === 'series' ? [...keys].reverse() : [...keys].sort().reverse())
		.value((day, key) => day[key] ?? 0)
		.order(stackOrderDescending);
	const ranked = opts.stackOrder === 'descending'
		? table.map((day) => new Map(rankedStack([day]).map((layer) => [layer.key, layer[0]])))
		: null;
	const totals = layers.length === 0 ? [] : layers[layers.length - 1].map((span) => span[1]);
	const reconciled = reconciliation === undefined ? [] : slotKeys.flatMap((slotKey, index) => {
		const date = dates[index]!;
		const work = extraReadings[0].get(slotKey) ?? null;
		const overlap = extraReadings[1].get(slotKey) ?? null;
		if (work === null && overlap === null) return [];
		if (work === null || overlap === null || readings.some((days) => (days.get(slotKey) ?? null) === null)) {
			throw new Error(`Work reconciliation needs every stage, work and overlap reading on ${date}.`);
		}
		const total = totals[index] ?? 0;
		// Means can differ by the floating-point rounding of their separate sums.
		const tolerance = Number.EPSILON * Math.max(1, total, work, overlap) * (series.length + 2);
		if (Math.abs(total - overlap - work) > tolerance) {
			throw new Error(`Stacked durations minus overlap do not equal work on ${date}.`);
		}
		return [{ date, slotKey, total, work, overlap }];
	});
	const axis = axisFor([0, ...totals, ...reconciled.map((point) => point.work), ...companionValues]);
	const stackWidth = band.bandwidth();
	const bracketGap = (band.step() - band.bandwidth()) / 2;
	const strokeWidth = band.bandwidth() >= 10 ? 1.5 : 1;
	const markedZeros = new Set<number>();
	const bars = layers.flatMap((layer, index) =>
		layer.flatMap((span, at) => {
			const value = table[at][layer.key];
			if (value === null) return [];
			if (value === 0) {
				if (!opts.markBarZeros || totals[at] !== 0 || markedZeros.has(at)) return [];
				markedZeros.add(at);
			}
			const placed = ranked === null ? span : ranked[at].get(layer.key)!;
			const top = axis.scale(Math.min(placed[1], axis.domain[1]));
			const entry = series[drawn[index]!]!;
			const slotKey = slotKeys[at]!;
			return [
				{
					date: dates[at],
					...(hasRunKeys ? { slotKey } : {}),
					label: layer.key,
					token: entry.token,
					fill: entry.fill ?? `var(${entry.token})`,
					hatched: entry.hatched ?? false,
					...(entry.outline ? { outline: true, strokeWidth } : {}),
					value,
					x: band(slotKey) ?? 0,
					y: top,
					width: stackWidth,
					height: axis.scale(placed[0]) - top
				}
			];
		})
	);
	// Separators sit only between visible segments, never over a rounded cap.
	const segments = bars.filter((bar) => bar.height > 0);
	const highest = new Map<string, number>();
	for (const bar of segments) {
		const colKey = bar.slotKey ?? bar.date;
		highest.set(colKey, Math.min(highest.get(colKey) ?? Infinity, bar.y));
	}
	const joins = segments
		.filter((bar) => bar.y > (highest.get(bar.slotKey ?? bar.date) ?? bar.y))
		.map((bar) => ({ x: bar.x, y: bar.y, width: bar.width }));
	return {
		frame: box, dates, ...(hasRunKeys ? { keys: slotKeys } : {}), columns, bandwidth: band.bandwidth(), step: band.step(), ticks, axis, stacked, overlaid: false,
		lines: placeLines(companions, extraReadings.slice(2), axis), bars, joins,
		...metadata, rules: rules.map((named) => ({ ...named, y: axis.scale(named.at) })),
		...(reconciliation === undefined ? {} : {
			reconciliation: {
				work: { label: reconciliation.work.label, token: reconciliation.work.token },
				overlap: { label: reconciliation.overlap.label, token: reconciliation.overlap.token },
				marks: reconciled.map((point) => {
					const x = band(point.slotKey) ?? box.left;
					const end = x + stackWidth;
					return {
						date: point.date, work: point.work, overlap: point.overlap,
						top: axis.scale(point.total), y: axis.scale(point.work), x, end,
						bracket: end + bracketGap
					};
				})
			}
		})
	};
}

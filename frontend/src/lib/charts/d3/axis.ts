/** The ticks, the words and the spacing of a value axis - never a date axis.
 *
 * A date axis on this console has one home, `dayTicks` in `frame.ts`. Its
 * label-thinning rule was measured after four console axes drew their dates on
 * top of each other, and a second date axis here would fork that rule. So this
 * module answers only for a value: which ticks, what each one says, and which
 * labels are drawn without two of them touching.
 *
 * The tick count is the caller's, from config. The domain is rounded out to
 * whole steps of it and anchored at zero unless the caller says the value has
 * no zero worth showing: a bar that does not start at zero is a lie, and an
 * axis of change centred on no change is not a bar.
 */
import { scaleLog } from 'd3-scale';
import { AXIS_LABEL_GAP_PX, DEFAULT_CHART_LABELS, logAxis, thinLabels, tickAnchor, type ChartLabels, type Frame } from '../frame';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { linearScale, type Along } from './scale';

/** One tick on a value axis. */
export interface ValueTick {
	value: number;
	/** Where the tick sits, in the chart's own pixels along the axis. */
	at: number;
	/** What the label says, or '' where the spacing rule dropped it. The tick
	 * mark is drawn either way, so the grid keeps its shape. */
	text: string;
}

export interface ValueAxis {
	domain: [number, number];
	along: Along;
	scale: (value: number) => number;
	ticks: ValueTick[];
}

export interface ValueAxisOptions {
	along: Along;
	/** How many ticks the axis aims for. d3 may land one either side of it,
	 * because it only ever steps by one, two or five times a power of ten. */
	ticks: number;
	/** Anchor the domain at zero. True unless the caller says otherwise. */
	zero?: boolean;
	/** Override the shared number style when the caller has a unit to print. */
	format?: (value: number) => string;
	/** Whole-number counts keep integer bounds and ticks, never fractional steps. */
	integer?: boolean;
	number_format: NumberFormatConfig;
}

/** A tick uses the page's declared locale, precision and SI prefix threshold. */
function tickText(value: number, numberFormat: NumberFormatConfig): string {
	return formatNumber(value, numberFormat, { si: true });
}

/** The labels an upright axis can carry with a line of air between each two.
 *
 * The lowest is always kept: it is the zero or the floor the whole axis is read
 * from. A dropped label keeps its tick.
 */
function spacedUpright(ticks: readonly ValueTick[], labels: ChartLabels): ValueTick[] {
	const room = labels.leading + AXIS_LABEL_GAP_PX;
	let last = Number.NaN;
	return ticks.map((tick) => {
		if (!Number.isNaN(last) && Math.abs(tick.at - last) < room) return { ...tick, text: '' };
		last = tick.at;
		return tick;
	});
}

/** The labels a level axis can carry, by the measured rule every console axis
 * uses (`thinLabels`). */
function spacedLevel(ticks: readonly ValueTick[], labels: ChartLabels): ValueTick[] {
	const kept = new Set(
		thinLabels(ticks.map((tick, index) => ({
			x: tick.at, text: tick.text,
			anchor: labels === DEFAULT_CHART_LABELS ? undefined : tickAnchor(index, ticks.length)
		})), labels).map((label) => label.x)
	);
	return ticks.map((tick) => (kept.has(tick.at) ? tick : { ...tick, text: '' }));
}

export function spaceValueTicks(ticks: readonly ValueTick[], box: Frame, along: Along): ValueTick[] {
	return along === 'y' ? spacedUpright(ticks, box.labels) : spacedLevel(ticks, box.labels);
}

/** Fit the observed spread with half a tick of padding. Keep at least the
 * 1-to-2 interval of a decimal log axis so near-identical readings do not
 * fill the plot. Only a measure's real upper bound may consume the padding. */
function fitLogAxis(values: readonly number[], box: Frame, { ceiling, tickCount }: { ceiling: number; tickCount: number }) {
	const low = Math.min(...values);
	const high = Math.max(...values);
	if (values.length === 0 || !Number.isFinite(ceiling) || high > ceiling) {
		throw new RangeError('A fitted log axis needs readings within its ceiling.');
	}
	const first = Math.log10(low);
	const last = Math.log10(high);
	const span = Math.max(Math.log10(2), last - first);
	const padding = span / (2 * tickCount);
	const end = Math.min(Math.log10(ceiling), (first + last + span) / 2 + padding);
	const domain: [number, number] = [
		Math.min(low, 10 ** (end - span - 2 * padding)),
		Math.min(ceiling, Math.max(high, 10 ** end))
	];
	const scale = scaleLog().domain(domain).range([box.bottom, box.top]);
	return { domain, scale, ticks: scale.ticks(tickCount) };
}

/** Positive readings use a log axis. A reported zero, when allowed, sits below it. */
export function logValueAxis(
	values: readonly number[], box: Frame,
	{ zeroLane = false, tightTop = false, fit, format, number_format }: Pick<ValueAxisOptions, 'format' | 'number_format'> & {
		zeroLane?: boolean;
		/** End the domain just above the largest reading rather than at the next decade. */
		tightTop?: boolean;
		fit?: { ceiling: number; tickCount: number };
	}
): ValueAxis {
	if (values.some((value) => !Number.isFinite(value) || value < 0 || (value === 0 && (!zeroLane || fit !== undefined)))) {
		throw new RangeError('A log value axis needs positive readings, or zero in a separate lane.');
	}
	const hasZero = values.includes(0);
	const gap = hasZero ? Math.min(2 * box.labels.leading, box.innerHeight / 3) : 0;
	const axis = fit === undefined
		? logAxis(values, [box.bottom - gap, box.top], { fitDecades: zeroLane, tightTop })
		: fitLogAxis(values, box, fit);
	const scale = (value: number) => value === 0 && hasZero ? box.bottom : axis.scale(value);
	// Standard decimal log ticks; keep the top label when the denser ticks get thinned.
	const positiveTicks = zeroLane && fit === undefined
		? axis.ticks.flatMap((decade) => [decade, 2 * decade, 5 * decade].filter((value) => value <= axis.domain[1]))
		: axis.ticks;
	const valuesToLabel = hasZero ? [0, ...(values.some((value) => value > 0) ? positiveTicks : [])] : positiveTicks;
	const raw = valuesToLabel.map((value) => ({ value, at: scale(value), text: format?.(value) ?? tickText(value, number_format) }));
	const ticks = zeroLane ? spaceValueTicks(raw.reverse(), box, 'y').reverse() : spaceValueTicks(raw, box, 'y');
	return { along: 'y', domain: axis.domain, scale, ticks };
}

/** A value axis over the values a chart will draw.
 *
 * An empty or non-finite set still returns a usable axis over nought to one.
 * The chart that asked for it has already decided whether there is anything
 * to draw.
 */
export function valueAxis(
	values: readonly number[],
	box: Frame,
	options: ValueAxisOptions
): ValueAxis {
	const { along, ticks: count, zero = true, integer = false } = options;
	let low = Number.POSITIVE_INFINITY;
	let high = Number.NEGATIVE_INFINITY;
	for (const value of values) {
		if (!Number.isFinite(value)) continue;
		low = Math.min(low, value);
		high = Math.max(high, value);
	}
	if (low > high) [low, high] = [0, 1];
	if (zero) [low, high] = [Math.min(0, low), Math.max(0, high)];
	if (integer) [low, high] = [Math.floor(low), Math.ceil(high)];
	if (low === high) high = low + 1;

	const tickCount = integer ? Math.max(1, Math.min(count, Math.round(high - low))) : count;
	const scale = linearScale([low, high], box, along).nice(tickCount);
	const domain = scale.domain() as [number, number];
	const format = options.format ?? ((value: number) => tickText(value, options.number_format));
	const stepValues = integer ? scale.ticks(tickCount).filter(Number.isInteger) : scale.ticks(tickCount);
	const ticked = integer && stepValues.length < 2 ? [Math.floor(domain[0]), Math.ceil(domain[1])] : stepValues;
	const raw = ticked.map((value) => ({ value, at: scale(value), text: format(value) }));
	return {
		domain,
		along,
		scale: (value: number) => scale(value),
		ticks: spaceValueTicks(raw, box, along)
	};
}

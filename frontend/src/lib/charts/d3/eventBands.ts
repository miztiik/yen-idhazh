/** Which shapes draw each topic and event over the view's days, and where does a merged one curve into its heir? */
import { area, curveMonotoneX } from 'd3-shape';

export type BandState = 'emerging' | 'active' | 'fading' | 'dormant';

export interface BandInput {
	key: string;
	kind: 'topic' | 'event';
	/** One value per day; null before the event began and after it ended. */
	activity: readonly (number | null)[];
	/** The day each state began, oldest first; topics have none. */
	states: readonly { from: string; state: BandState }[];
}

export interface BandChange {
	key: string;
	op: 'merge' | 'split';
	from: readonly string[];
	into: readonly string[];
	day: string;
}

export interface BandOptions {
	days: readonly string[];
	width: number;
	/** Room above each band for its name. */
	labelHeight: number;
	/** The thickness of the busiest day. */
	bandMax: number;
	rowGap: number;
	/** Room right of the last day for a state word. */
	endRoom: number;
}

export interface BandSegment {
	state: BandState;
	path: string;
	/** A dormant stretch is one line, whatever its activity. */
	hairline: boolean;
}

export interface BandShape {
	key: string;
	kind: 'topic' | 'event';
	top: number;
	height: number;
	centre: number;
	segments: BandSegment[];
	/** An open ring where an event that began inside the view was still emerging. */
	ring: { x: number; y: number } | null;
	/** Just past the band's last day, for its state word. */
	end: { x: number; y: number } | null;
}

export interface BandsGeometry {
	width: number;
	height: number;
	/** Each day's x, oldest first. */
	xs: number[];
	rows: BandShape[];
	curves: { key: string; op: 'merge' | 'split'; path: string }[];
}

/** The thinnest a band with any reading draws, so a quiet day stays visible. */
const HAIRLINE = 1;

export function eventBands(rows: readonly BandInput[], changes: readonly BandChange[], options: BandOptions): BandsGeometry {
	const { days, width, labelHeight, bandMax, rowGap, endRoom } = options;
	const pad = bandMax / 4;
	const step = days.length < 2 ? 0 : (width - pad - endRoom) / (days.length - 1);
	const xs = days.map((_, at) => pad + at * step);
	const largest = (kind: BandInput['kind']) => Math.max(0, ...rows.filter((row) => row.kind === kind)
		.flatMap((row) => row.activity.map((value) => value ?? 0)));
	const scale = { event: largest('event'), topic: largest('topic') };

	let top = 0;
	const shapes = rows.map((row): BandShape => {
		const centre = top + labelHeight + bandMax / 2;
		const height = labelHeight + bandMax + rowGap;
		const thick = (at: number) => {
			const value = row.activity[at] ?? 0;
			return scale[row.kind] === 0 ? HAIRLINE : Math.max(HAIRLINE, (value / scale[row.kind]) * bandMax);
		};
		const first = row.activity.findIndex((value) => value !== null);
		const last = row.activity.findLastIndex((value) => value !== null);
		const shape = {
			key: row.key, kind: row.kind, top, height, centre,
			segments: [] as BandSegment[], ring: null as BandShape['ring'], end: null as BandShape['end']
		};
		top += height;
		if (first < 0) return shape;

		// A topic's line sits on its row's floor, so its height reads like a small area chart.
		const floor = centre + bandMax / 2;
		const edges = (at: number) => row.kind === 'topic'
			? { high: floor - thick(at), low: floor }
			: { high: centre - thick(at) / 2, low: centre + thick(at) / 2 };
		const draw = (from: number, to: number): string => {
			const points = from === to
				? [{ x: xs[from]! - Math.max(2, step / 4), at: from }, { x: xs[from]! + Math.max(2, step / 4), at: from }]
				: Array.from({ length: to - from + 1 }, (_, offset) => ({ x: xs[from + offset]!, at: from + offset }));
			return area<{ x: number; at: number }>().x((point) => point.x)
				.y0((point) => edges(point.at).low).y1((point) => edges(point.at).high).curve(curveMonotoneX)(points) ?? '';
		};

		if (row.kind === 'topic') {
			shape.segments.push({ state: 'active', path: draw(first, last), hairline: false });
			return shape;
		}

		const starts = row.states.map((state) => ({ ...state, at: Math.max(first, days.findIndex((day) => day >= state.from)) }));
		starts.forEach((state, index) => {
			// Each stretch runs to the next one's first day, so the band has no gap between states.
			const to = Math.min(last, starts[index + 1]?.at ?? last);
			if (state.at > to || state.at < first) return;
			const hairline = state.state === 'dormant';
			shape.segments.push({
				state: state.state, hairline,
				path: hairline ? `M${xs[state.at]},${centre}L${xs[to]! + (state.at === to ? Math.max(4, step / 2) : 0)},${centre}` : draw(state.at, to)
			});
		});
		if (first > 0 && row.states[0]?.state === 'emerging') shape.ring = { x: xs[first]!, y: centre };
		shape.end = { x: xs[last]! + 6, y: centre };
		return shape;
	});

	const rowOf = new Map(shapes.map((shape) => [shape.key, shape]));
	const curves = changes.flatMap((change) => {
		const at = days.indexOf(change.day);
		if (at < 0) return [];
		return change.from.flatMap((from) => change.into.flatMap((into) => {
			const [source, heir] = [rowOf.get(from), rowOf.get(into)];
			if (source === undefined || heir === undefined || source === heir) return [];
			const x = xs[at]!;
			const bend = x + Math.min(24, Math.abs(heir.centre - source.centre) / 2);
			return [{
				key: `${change.key}:${from}:${into}`, op: change.op,
				path: `M${x},${source.centre}C${bend},${source.centre} ${bend},${heir.centre} ${x},${heir.centre}`
			}];
		}));
	});
	return { width, height: top, xs, rows: shapes, curves };
}

/** The day whose x is nearest the pointer's. */
export function dayAt(xs: readonly number[], x: number): number {
	let nearest = 0;
	for (let at = 1; at < xs.length; at += 1) {
		if (Math.abs(xs[at]! - x) < Math.abs(xs[nearest]! - x)) nearest = at;
	}
	return nearest;
}

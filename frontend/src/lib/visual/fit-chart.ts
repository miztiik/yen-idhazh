/** Size story plots from the card's width and the space their readings need. */
import type { ChartLabels } from '../charts/frame';
import type { VisualData } from '../payload/types';
import type { StoryChartGeometryConfig } from '../server/config';
import { roomIn } from './width';

export interface ChartRoom {
	width: number;
	labels: ChartLabels;
}

/** Axis guides need text clearance too; thinning guides never removes source marks. */
export function fitChartTicks(
	data: VisualData,
	geometry: StoryChartGeometryConfig,
	textHeight: number,
	maximum: number
): number {
	if (data.type !== 'line' && data.type !== 'scatter' && data.type !== 'bubble') return maximum;
	const span = data.type === 'scatter' || data.type === 'bubble'
		? geometry.scatter_height_px - geometry.scatter_margin_top_px - geometry.scatter_margin_bottom_px
		: geometry.line_min_height_px - geometry.line_axis_margin_top_px - geometry.axis_band_px;
	return Math.max(1, Math.min(maximum, Math.floor(span / (textHeight + geometry.value_gap_px))));
}

export function fitChartGeometry(
	data: VisualData,
	geometry: StoryChartGeometryConfig,
	room: ChartRoom,
	maximumTicks: number
): StoryChartGeometryConfig {
	const textHeight = room.labels.leading;
	const markDiameter = geometry.dot_radius_px * 2 + geometry.mark_outline_width_px;
	const clearance = Math.max(
		textHeight + geometry.value_gap_px,
		markDiameter
	);
	const held = new Map(data.marks.map((mark) => [mark.mark_id, mark]));
	const levels = new Set(data.encoding.quantity.map((id) => Number(held.get(id)!.value))).size;
	// Even a flat series needs room for both ends of its value scale.
	const axisSpan = clearance * Math.min(maximumTicks, Math.max(2, levels));
	const lineTop = Math.max(geometry.line_axis_margin_top_px, textHeight);
	const axisBand = Math.max(geometry.axis_band_px, geometry.axis_label_offset_px + textHeight / 2);
	const scatterTop = Math.max(geometry.scatter_margin_top_px, textHeight);
	const scatterBottom = Math.max(geometry.scatter_margin_bottom_px, axisBand);
	const scatterWidth = Math.max(0, room.width - geometry.scatter_margin_left_px - geometry.scatter_margin_right_px);
	const bubbleRoom = data.type === 'bubble'
		? Math.min(axisSpan, scatterWidth) * 2 * geometry.bubble_max_radius_share : 0;
	const slopeTop = Math.max(geometry.slope_header_band_px, textHeight + markDiameter);
	const slopeBottom = Math.max(geometry.slope_footer_band_px, textHeight + markDiameter);
	return {
		...geometry,
		row_height_px: Math.max(
			geometry.row_height_px,
			textHeight / ((1 - geometry.bar_height_share) * (1 - geometry.row_padding_share))
		),
		axis_band_px: axisBand,
		line_axis_margin_top_px: lineTop,
		line_min_height_px: Math.ceil(lineTop + axisBand + axisSpan),
		scatter_margin_top_px: scatterTop,
		scatter_margin_bottom_px: scatterBottom,
		scatter_height_px: Math.ceil(scatterTop + scatterBottom + axisSpan + bubbleRoom),
		slope_header_band_px: slopeTop,
		slope_footer_band_px: slopeBottom,
		slope_min_height_px: Math.ceil(slopeTop + slopeBottom + clearance * data.encoding.quantity.length / 2)
	};
}

type Measured = (room: ChartRoom) => void;
const figures = new Map<Element, Measured>();
let observer: ResizeObserver | null = null;
let pendingFrame: number | null = null;
let textContext: CanvasRenderingContext2D | null = null;

function chartLabels(style: CSSStyleDeclaration): ChartLabels {
	const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	textContext ??= document.createElement('canvas').getContext('2d');
	const context = textContext;
	return {
		fontSize: parseFloat(style.fontSize),
		leading: parseFloat(style.lineHeight),
		tracking: style.letterSpacing === 'normal' ? 0 : parseFloat(style.letterSpacing),
		measure: context ? (text) => {
			context.font = font;
			return context.measureText(text).width;
		} : undefined
	};
}

function measure(node: Element): ChartRoom {
	return { width: roomIn(node), labels: chartLabels(getComputedStyle(node)) };
}

function measureAll(): void {
	const readings = Array.from(figures, ([node, run]) => ({ node, run, room: measure(node) }));
	for (const { node, run, room } of readings) {
		if (figures.get(node) === run) run(room);
	}
}

function queueMeasurements(): void {
	if (figures.size === 0 || pendingFrame !== null) return;
	pendingFrame = window.requestAnimationFrame(() => {
		pendingFrame = null;
		measureAll();
	});
}

/** One observer serves every mounted story figure. */
export function whenChartFits(node: Element, run: Measured): () => void {
	if (figures.size === 0) {
		window.addEventListener('resize', queueMeasurements);
		document.fonts.addEventListener('loadingdone', queueMeasurements);
	}
	observer ??= new ResizeObserver(queueMeasurements);
	figures.set(node, run);
	observer.observe(node);
	run(measure(node));
	return () => {
		observer?.unobserve(node);
		figures.delete(node);
		if (figures.size === 0) {
			if (pendingFrame !== null) {
				window.cancelAnimationFrame(pendingFrame);
				pendingFrame = null;
			}
			observer?.disconnect();
			observer = null;
			window.removeEventListener('resize', queueMeasurements);
			document.fonts.removeEventListener('loadingdone', queueMeasurements);
		}
	};
}

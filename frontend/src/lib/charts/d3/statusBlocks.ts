/** Pack discrete daily runs into dense vertical status blocks on a shared UTC calendar axis.
 *
 * Every visible UTC day shares one sub-column count `cols`, box size `box`, and
 * gap `gap`, so vertical height compares daily run volume honestly while fitting
 * 24-52 runs inside compact console height across 1d-90d and 390px viewports.
 * Returns `null` when given no days so callers render an explicit empty state.
 */

import { daySlots, type DaySlots } from '../day-slots';
import type { ChartLabels } from '../frame';
import { axisLabels, type AxisLabel } from '../run-history';

export type BlockPattern = 'solid' | 'outline' | 'dot' | 'stripe-vertical' | 'stripe-diagonal';

export interface StatusBlockItem {
	readonly id: string;
	readonly tone: string;
	readonly fill: string;
	readonly pattern: BlockPattern;
	readonly label: string;
	readonly detail: string;
}

export interface StatusBlockDay {
	readonly date: string;
	readonly unavailable: boolean;
	readonly items: readonly StatusBlockItem[];
	/** A short figure over the stack, with a bar saying whether the day needs a look. */
	readonly header?: { readonly text: string; readonly fill: string };
	/** A short note under the stack. */
	readonly footer?: string;
	/** Sizes of consecutive item groups; each group stacks in its own sub-column when they fit. */
	readonly groups?: readonly number[];
}

export interface StatusBlocksOptions {
	readonly width: number;
	readonly boxMaxPx: number;
	readonly boxMinPx: number;
	readonly microBoxMinPx: number;
	readonly maxSubCols: number;
	readonly minBlockSlotPx: number;
	readonly maxPlotHeightPx: number;
	readonly minPlotHeightPx: number;
	readonly topPadPx: number;
	readonly axisBandPx: number;
	readonly sliderBelowSlotPx: number;
	readonly density: number;
	readonly labels?: ChartLabels;
}

export interface DrawnStatusBlock {
	readonly item: StatusBlockItem;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface DrawnStatusColumn {
	readonly index: number;
	readonly date: string;
	readonly slotLeft: number;
	readonly slotWidth: number;
	readonly centre: number;
	readonly unavailable: boolean;
	readonly overflow: number;
	readonly cap: { readonly x: number; readonly y: number; readonly width: number } | null;
	readonly blocks: readonly DrawnStatusBlock[];
	/** Null where the day names none or the slot is too narrow to print it. */
	readonly header: { readonly text: string | null; readonly fill: string; readonly width: number } | null;
	readonly footer: string | null;
}

export interface StatusBlocksGeometry {
	readonly mode: 'grid' | 'strip';
	/** True where every group of a grouped day has its own sub-column. */
	readonly grouped: boolean;
	readonly width: number;
	readonly height: number;
	readonly plotTop: number;
	readonly plotHeight: number;
	readonly baseline: number;
	readonly tickBaseline: number;
	readonly cols: number;
	readonly boxWidth: number;
	readonly boxHeight: number;
	readonly slots: DaySlots;
	readonly columns: readonly DrawnStatusColumn[];
	readonly ticks: readonly AxisLabel[];
	readonly compactSlider: boolean;
}

/** Room the header and footer lines add, and the widest character a slot check assumes. */
const HEADER_PX = 20;
const FOOTER_PX = 14;
const CHARACTER_PX = 6.5;

interface GridFit {
	readonly box: number;
	readonly gap: number;
	readonly cols: number;
	readonly maxRows: number;
}

function findGridFit(dayWidth: number, maxRuns: number, options: StatusBlocksOptions): GridFit | null {
	const { boxMaxPx, microBoxMinPx, maxSubCols, maxPlotHeightPx } = options;
	const targetRuns = Math.max(1, maxRuns);
	for (let box = boxMaxPx; box >= microBoxMinPx; box -= 1) {
		const gap = box >= boxMaxPx ? 2 : 1;
		const maxC = Math.floor((dayWidth + gap) / (box + gap));
		const maxR = Math.floor((maxPlotHeightPx + gap) / (box + gap));
		if (maxC < 1 || maxR < 1) continue;
		const minC = Math.ceil(targetRuns / maxR);
		if (minC <= maxC) {
			const cols = Math.min(targetRuns, Math.min(maxC, Math.max(minC, Math.min(maxSubCols, maxC))));
			return { box, gap, cols, maxRows: maxR };
		}
	}
	return null;
}

/** One sub-column per group, or null where they cannot fit and the day packs as one stack. */
function findGroupedFit(dayWidth: number, groups: number, rows: number, options: StatusBlocksOptions): GridFit | null {
	for (let box = options.boxMaxPx; box >= options.microBoxMinPx; box -= 1) {
		const gap = box >= options.boxMaxPx ? 2 : 1;
		if (groups * (box + gap) - gap <= dayWidth && rows * (box + gap) - gap <= options.maxPlotHeightPx) {
			return { box, gap, cols: Math.max(1, groups), maxRows: Math.max(1, rows) };
		}
	}
	return null;
}

/** Where each item of a day sits, as column and row, when its groups each take a sub-column. */
function groupedCells(sizes: readonly number[]): { col: number; row: number }[] {
	return sizes.flatMap((size, col) => Array.from({ length: size }, (_, row) => ({ col, row })));
}

/** Build deterministic status-block geometry, or `null` when there are no days to draw. */
export function statusBlocks(
	days: readonly StatusBlockDay[],
	options: StatusBlocksOptions
): StatusBlocksGeometry | null {
	if (days.length === 0) return null;
	const width = Math.max(1, Math.floor(options.width));
	const slots = daySlots(width, days.length, { left: 0, right: 0 });
	const ticks = axisLabels(days.map((day) => day.date), {
		density: options.density,
		pitch: slots.slot,
		labels: options.labels
	});
	const maxRuns = days.reduce((peak, day) => Math.max(peak, day.items.length), 0);
	const dayGap = slots.slot >= 20 ? 4 : slots.slot >= 9 ? 2 : 1;
	const dayWidth = Math.max(1, Math.floor(slots.slot - dayGap));
	const inGrid = slots.slot >= options.minBlockSlotPx;
	const maxGroups = Math.max(0, ...days.map((day) => day.groups?.length ?? 0));
	const grouped = inGrid && maxGroups > 0
		? findGroupedFit(dayWidth, maxGroups, Math.max(...days.flatMap((day) => day.groups ?? [day.items.length])), options)
		: null;
	const grid = grouped ?? (inGrid ? findGridFit(dayWidth, maxRuns, options) : null);
	const top = options.topPadPx + (days.some((day) => day.header !== undefined) ? HEADER_PX : 0);
	const footerPx = days.some((day) => day.footer !== undefined) ? FOOTER_PX : 0;
	const printable = (text: string) => text.length * CHARACTER_PX <= slots.slot;
	// Every day prints its figure or none does, so a lone short one never reads as the total.
	const headersFit = days.every((day) => day.header === undefined || printable(day.header.text));
	const footersFit = days.every((day) => day.footer === undefined || printable(day.footer));
	const notes = (day: StatusBlockDay, stackWidth: number) => ({
		header: day.header === undefined ? null : {
			text: headersFit ? day.header.text : null,
			fill: day.header.fill,
			width: Math.max(Math.min(8, slots.slot - 1), stackWidth)
		},
		footer: footersFit ? day.footer ?? null : null
	});

	if (grid !== null) {
		const rowsUsed = grouped !== null ? grouped.maxRows : maxRuns === 0 ? 1 : Math.ceil(maxRuns / grid.cols);
		const contentHeight = rowsUsed * grid.box + Math.max(0, rowsUsed - 1) * grid.gap + 4;
		const plotHeight = Math.max(options.minPlotHeightPx, Math.min(options.maxPlotHeightPx, contentHeight));
		const baseline = top + plotHeight;
		const stackWidth = grid.cols * grid.box + Math.max(0, grid.cols - 1) * grid.gap;
		const capacity = grid.cols * grid.maxRows;

		const columns: DrawnStatusColumn[] = days.map((day, index) => {
			const slotLeft = index * slots.slot;
			const startX = slotLeft + (slots.slot - stackWidth) / 2;
			const overflow = Math.max(0, day.items.length - capacity);
			const visible = overflow > 0 ? day.items.slice(overflow) : day.items;
			const cells = grouped !== null && overflow === 0 ? groupedCells(day.groups ?? [day.items.length]) : null;
			const blocks: DrawnStatusBlock[] = visible.map((item, position) => {
				const { col, row } = cells?.[position] ?? { col: position % grid.cols, row: Math.floor(position / grid.cols) };
				return {
					item,
					x: startX + col * (grid.box + grid.gap),
					y: baseline - (row + 1) * grid.box - row * grid.gap - 2,
					width: grid.box,
					height: grid.box
				};
			});
			const cap = overflow > 0
				? { x: startX, y: Math.max(top, (blocks.at(-1)?.y ?? baseline) - 4), width: stackWidth }
				: null;
			return {
				index,
				date: day.date,
				slotLeft,
				slotWidth: slots.slot,
				centre: slots.centres[index] ?? slotLeft + slots.slot / 2,
				unavailable: day.unavailable,
				overflow,
				cap,
				blocks,
				...notes(day, stackWidth)
			};
		});

		return {
			mode: 'grid',
			grouped: grouped !== null,
			width,
			height: baseline + footerPx + options.axisBandPx,
			plotTop: top,
			plotHeight,
			baseline,
			tickBaseline: baseline + footerPx + 16,
			cols: grid.cols,
			boxWidth: grid.box,
			boxHeight: grid.box,
			slots,
			columns,
			ticks,
			compactSlider: slots.slot < options.sliderBelowSlotPx && days.length > 1
		};
	}

	// Micro-strip fallback for narrow 90d viewports or runaway single-day bursts.
	const barW = Math.max(2, Math.floor(slots.slot - Math.max(1, Math.round(slots.slot * 0.35))));
	const rowH = maxRuns === 0 ? 4 : Math.max(1, Math.min(4, Math.floor(options.maxPlotHeightPx / maxRuns)));
	const capacity = Math.max(1, Math.floor(options.maxPlotHeightPx / rowH));
	const visiblePeak = Math.min(maxRuns, capacity);
	const plotHeight = Math.max(
		options.minPlotHeightPx,
		Math.min(options.maxPlotHeightPx, visiblePeak * rowH + 4)
	);
	const baseline = top + plotHeight;

	const columns: DrawnStatusColumn[] = days.map((day, index) => {
		const slotLeft = index * slots.slot;
		const x = slotLeft + (slots.slot - barW) / 2;
		const overflow = Math.max(0, day.items.length - capacity);
		const visible = overflow > 0 ? day.items.slice(overflow) : day.items;
		const blocks: DrawnStatusBlock[] = visible.map((item, position) => ({
			item,
			x,
			y: baseline - (position + 1) * rowH - 2,
			width: barW,
			height: rowH
		}));
		const cap = overflow > 0
			? { x, y: Math.max(top, (blocks.at(-1)?.y ?? baseline) - 3), width: barW }
			: null;
		return {
			index,
			date: day.date,
			slotLeft,
			slotWidth: slots.slot,
			centre: slots.centres[index] ?? slotLeft + slots.slot / 2,
			unavailable: day.unavailable,
			overflow,
			cap,
			blocks,
			...notes(day, barW)
		};
	});

	return {
		mode: 'strip',
		grouped: false,
		width,
		height: baseline + footerPx + options.axisBandPx,
		plotTop: top,
		plotHeight,
		baseline,
		tickBaseline: baseline + footerPx + 16,
		cols: 1,
		boxWidth: barW,
		boxHeight: rowH,
		slots,
		columns,
		ticks,
		compactSlider: slots.slot < options.sliderBelowSlotPx && days.length > 1
	};
}

/** Find the specific run block under SVG point `(x, y)` inside one day column, if any. */
export function blockAtPoint(
	geometry: StatusBlocksGeometry,
	columnIndex: number,
	x: number,
	y: number
): StatusBlockItem | null {
	const column = geometry.columns[columnIndex];
	if (column === undefined) return null;
	for (const block of column.blocks) {
		if (x >= block.x && x <= block.x + block.width && y >= block.y && y <= block.y + block.height) {
			return block.item;
		}
	}
	return null;
}

/** Validate Operations status-block geometry and non-violet colour ramp knobs from config. */

export interface OperationsBlockRules {
	readonly boxMaxPx: number;
	readonly boxMinPx: number;
	readonly microBoxMinPx: number;
	readonly maxSubCols: number;
	readonly minBlockSlotPx: number;
	readonly maxPlotHeightPx: number;
	readonly minPlotHeightPx: number;
	readonly sliderBelowSlotPx: number;
	readonly topPadPx: number;
	readonly axisBandPx: number;
	readonly liveColourStops: number;
	readonly liveColourFloorShare: number;
}

function positiveInt(knobs: Readonly<Record<string, number>>, key: string): number {
	const value = knobs[key];
	if (!Number.isSafeInteger(value) || value < 1) {
		throw new Error(`config/console/operations.json knobs.${key} must be a positive whole number`);
	}
	return value;
}

/** Extract validated Operations status-block layout and colour-ramp settings. */
export function operationsBlockRules(knobs: Readonly<Record<string, number>>): OperationsBlockRules {
	const boxMaxPx = positiveInt(knobs, 'status_blocks_box_max_px');
	const boxMinPx = positiveInt(knobs, 'status_blocks_box_min_px');
	const microBoxMinPx = positiveInt(knobs, 'status_blocks_micro_box_min_px');
	const maxSubCols = positiveInt(knobs, 'status_blocks_max_sub_cols');
	const minBlockSlotPx = positiveInt(knobs, 'status_blocks_min_block_slot_px');
	const maxPlotHeightPx = positiveInt(knobs, 'status_blocks_max_plot_height_px');
	const minPlotHeightPx = positiveInt(knobs, 'status_blocks_min_plot_height_px');
	const sliderBelowSlotPx = positiveInt(knobs, 'status_blocks_slider_below_slot_px');
	const topPadPx = positiveInt(knobs, 'status_blocks_top_pad_px');
	const axisBandPx = positiveInt(knobs, 'status_blocks_axis_band_px');
	const liveColourStops = positiveInt(knobs, 'live_colour_stops');
	const liveColourFloorShare = knobs.live_colour_floor_share;
	if (!(liveColourFloorShare > 0 && liveColourFloorShare < 1)) {
		throw new Error('config/console/operations.json knobs.live_colour_floor_share must be between 0 and 1');
	}
	if (microBoxMinPx > boxMinPx || boxMinPx > boxMaxPx) {
		throw new Error('config/console/operations.json status_blocks box sizes must ascend');
	}
	if (minPlotHeightPx > maxPlotHeightPx) {
		throw new Error('config/console/operations.json status_blocks_min_plot_height_px exceeds max');
	}
	return {
		boxMaxPx,
		boxMinPx,
		microBoxMinPx,
		maxSubCols,
		minBlockSlotPx,
		maxPlotHeightPx,
		minPlotHeightPx,
		sliderBelowSlotPx,
		topPadPx,
		axisBandPx,
		liveColourStops,
		liveColourFloorShare
	};
}

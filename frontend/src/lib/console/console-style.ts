/** Which console-only style values does the CSS producer consume? */

export const CONSOLE_FONT_FACES = ['inter', 'system-sans', 'system-mono', 'system-serif'] as const;
export const CONSOLE_LINECAPS = ['butt', 'round', 'square'] as const;
export type ConsoleFontFace = (typeof CONSOLE_FONT_FACES)[number];

export interface ConsoleColors {
	canvas: string;
	inset: string;
	surface: string;
	raised: string;
	text: string;
	text_secondary: string;
	text_tertiary: string;
	rule: string;
	rule_strong: string;
	accent: string;
	accent_hover: string;
	on_accent: string;
	focus: string;
	selected: string;
	chart_axis: string;
	chart_grid: string;
	chart_measure: string;
	chart_published: string;
	chart_type_proposed: string;
	chart_stage_extract: string;
	chart_failure_fetch: string;
	chart_failure_extract: string;
	chart_run_planned: string;
	chart_run_published: string;
	chart_run_failed: string;
	chart_run_share: string;
	chart_run_warning: string;
	chart_thermal_yellow: string;
	chart_thermal_violet: string;
	chart_thermal_blue: string;
	chart_thermal_ice: string;
	chart_input_cut_feeds: readonly [string, string, string, string, string];
	chart_parked_wait: string;
	chart_hardware_read: string;
	chart_hardware_written: string;
	chart_timing_faster: string;
	chart_timing_slower: string;
	chart_context_used: string;
	chart_context_room: string;
	chart_context_room_hot: string;
	chart_context_room_cool: string;
	chart_context_room_wide: string;
	chart_context_limit: string;
	judge_draw_lower: string;
	judge_draw_middle: string;
	judge_draw_upper: string;
	judge_baseline_brier: string;
	judge_psi_quiet: string;
	judge_psi_moderate: string;
	judge_psi_significant: string;
	judge_unclear: string;
	judge_split: string;
	chart_memory_low: string;
	chart_memory_high: string;
	operation_written: string;
	operation_deferred: string;
	operation_failed: string;
	/** Console category colours; the last slot is reserved for absence. */
	categorical: string[];
}

export interface ConsoleType {
	size_rem: number;
	leading_rem: number;
	weight: number;
	tracking_em: number;
}

export interface ConsoleShadow {
	y_px: number;
	blur_px: number;
	alpha: number;
}

export type ContextRoomStops = readonly [warm: number, cool: number, wide: number];

export interface ConsoleStyleConfig {
	colors: { light: ConsoleColors; dark: ConsoleColors };
	context_room_stops: ContextRoomStops;
	hardware_l3: Record<string, { light: string; dark: string }>;
	typography: {
		ui_face: ConsoleFontFace;
		heading_face: ConsoleFontFace;
		data_face: ConsoleFontFace;
		chart_title_face: ConsoleFontFace;
		chart_description_face: ConsoleFontFace;
		small: ConsoleType;
		body: ConsoleType;
		control: ConsoleType;
		panel_title: ConsoleType;
		page_title: ConsoleType;
		value: ConsoleType;
		chart_title: ConsoleType;
		chart_description: ConsoleType;
	};
	layout: {
		rail_width_rem: number;
		header_min_height_rem: number;
		rail_padding_rem: number;
		rail_gap_rem: number;
		content_gap_rem: number;
		control_min_height_rem: number;
		control_padding_inline_rem: number;
		control_padding_block_rem: number;
		control_gap_rem: number;
		panel_padding_rem: number;
		panel_gap_rem: number;
		group_gap_rem: number;
		columns_wide: number;
	};
	radii: { control_rem: number; panel_rem: number };
	elevation: {
		light: { panel: ConsoleShadow; floating: ConsoleShadow };
		dark: { panel: ConsoleShadow; floating: ConsoleShadow };
	};
	chart: {
		axis_width_px: number;
		grid_width_px: number;
		line_width_px: number;
		grid_opacity: number;
		grid_dash_px: number[] | null;
		linecap: (typeof CONSOLE_LINECAPS)[number];
	};
}

export type ConsoleStyleInput = {
	[K in keyof ConsoleStyleConfig]?: K extends 'colors'
		? { [M in 'light' | 'dark']?: Partial<ConsoleColors> }
		: K extends 'typography'
			? {
					[P in keyof ConsoleStyleConfig['typography']]?:
						ConsoleStyleConfig['typography'][P] extends ConsoleType
							? Partial<ConsoleType>
							: ConsoleStyleConfig['typography'][P];
				}
			: K extends 'hardware_l3' | 'context_room_stops'
				? ConsoleStyleConfig[K]
				: K extends 'elevation'
					? { [M in 'light' | 'dark']?: { panel?: Partial<ConsoleShadow>; floating?: Partial<ConsoleShadow> } }
					: Partial<ConsoleStyleConfig[K]>;
};

export const CONSOLE_STYLE_DEFAULTS: ConsoleStyleConfig = {
	colors: {
		light: {
			canvas: '#f2f1ed', inset: '#e9e7e1', surface: '#fffefa', raised: '#ffffff',
			text: '#25251f', text_secondary: '#625e55', text_tertiary: '#746f64',
			rule: '#dad6cb', rule_strong: '#b6afa0', accent: '#276419',
			accent_hover: '#1b4612', on_accent: '#ffffff', focus: '#8e0152',
			selected: '#e6f5d0', chart_axis: '#b6afa0', chart_grid: '#dad6cb',
			chart_measure: '#086bd1', chart_published: '#007a64', chart_type_proposed: '#24539c',
			chart_stage_extract: '#263967', chart_run_planned: '#258e64', chart_run_published: '#086bd1',
			chart_failure_fetch: '#00758f', chart_failure_extract: '#527b08',
			chart_run_failed: '#cd4b59', chart_run_share: '#193b66', chart_run_warning: '#c48349',
			chart_thermal_yellow: '#e1b830', chart_thermal_violet: '#7858c5', chart_thermal_blue: '#347ada', chart_thermal_ice: '#4093e2',
			chart_input_cut_feeds: ['#258eb4', '#086bd1', '#9f1853', '#c48349', '#cd4b59'],
			chart_parked_wait: '#a64f2a',
			chart_hardware_read: '#23804a', chart_hardware_written: '#9f1853',
			chart_timing_faster: '#25864e', chart_timing_slower: '#e0523a',
			chart_context_used: '#606f7a', chart_context_room: '#ad6d16', chart_context_limit: '#c33442',
			chart_context_room_hot: '#e0523a', chart_context_room_cool: '#25864e', chart_context_room_wide: '#246dc0',
			judge_draw_lower: '#267d75', judge_draw_middle: '#777fad', judge_draw_upper: '#c35088',
			judge_baseline_brier: '#a64f2a', judge_psi_quiet: '#faf8f4',
			judge_psi_moderate: '#f8f1e0', judge_psi_significant: '#fceee8',
			judge_unclear: '#e8ce24', judge_split: '#78cbee',
			chart_memory_low: '#a02b43', chart_memory_high: '#206e49',
			operation_written: '#258e64', operation_deferred: '#b8780d', operation_failed: '#d7485d',
			categorical: ['#126e81', '#1746a2', '#9f1853', '#343a3f', '#2773ad', '#8b538e', '#243d72', '#6a7078']
		},
		dark: {
			canvas: '#191917', inset: '#151513', surface: '#22221f', raised: '#2b2b27',
			text: '#f0ede5', text_secondary: '#c1bcb1', text_tertiary: '#a39c8f',
			rule: '#393932', rule_strong: '#565348', accent: '#b8e186',
			accent_hover: '#e6f5d0', on_accent: '#122722', focus: '#de77ae',
			selected: '#1b4612', chart_axis: '#565348', chart_grid: '#393932',
			chart_measure: '#6eaeff', chart_published: '#4dd8b2', chart_type_proposed: '#8bb8ff',
			chart_stage_extract: '#8097d9', chart_run_planned: '#48c99b', chart_run_published: '#6eaeff',
			chart_failure_fetch: '#48cae6', chart_failure_extract: '#b6de4f',
			chart_run_failed: '#e9697c', chart_run_share: '#daebff', chart_run_warning: '#e5b77f',
			chart_thermal_yellow: '#f8d659', chart_thermal_violet: '#b098f2', chart_thermal_blue: '#5599ed', chart_thermal_ice: '#8bcaff',
			chart_input_cut_feeds: ['#258eb4', '#086bd1', '#9f1853', '#c48349', '#cd4b59'],
			chart_parked_wait: '#f3a579',
			chart_hardware_read: '#54cf83', chart_hardware_written: '#ff7eb6',
			chart_timing_faster: '#64cc88', chart_timing_slower: '#e0523a',
			chart_context_used: '#bec9cf', chart_context_room: '#edb45a', chart_context_limit: '#fa6f7a',
			chart_context_room_hot: '#fb826d', chart_context_room_cool: '#58c789', chart_context_room_wide: '#77b5ff',
			judge_draw_lower: '#5cc3b3', judge_draw_middle: '#8b97c9', judge_draw_upper: '#e986b8',
			judge_baseline_brier: '#f3a579', judge_psi_quiet: '#262622',
			judge_psi_moderate: '#392f20', judge_psi_significant: '#392924',
			judge_unclear: '#ffe252', judge_split: '#78cbee',
			chart_memory_low: '#bb4e5a', chart_memory_high: '#64bb88',
			operation_written: '#48c99b', operation_deferred: '#f2b54b', operation_failed: '#ff677b',
			categorical: ['#6ac4d3', '#90a8ff', '#ff7eb6', '#dde1e6', '#74bce9', '#d397d9', '#aebfe5', '#a3aab4']
		}
	},
	context_room_stops: [0.18, 0.34, 0.55],
	hardware_l3: {
		'503316480': { light: '#cb95e9', dark: '#cb95e9' },
		'272629760': { light: '#3288bd', dark: '#3288bd' },
		'50331648': { light: '#d53e4f', dark: '#d53e4f' },
		'33554432': { light: '#14a485', dark: '#14a485' }
	},
	typography: {
		ui_face: 'inter', heading_face: 'inter', data_face: 'inter',
		chart_title_face: 'system-serif', chart_description_face: 'system-sans',
		small: { size_rem: 0.75, leading_rem: 1, weight: 400, tracking_em: 0 },
		body: { size_rem: 0.875, leading_rem: 1.25, weight: 400, tracking_em: 0 },
		control: { size_rem: 0.875, leading_rem: 1.25, weight: 500, tracking_em: 0 },
		panel_title: { size_rem: 1, leading_rem: 1.5, weight: 600, tracking_em: -0.01 },
		page_title: { size_rem: 1.5, leading_rem: 2, weight: 600, tracking_em: -0.02 },
		value: { size_rem: 1.75, leading_rem: 2, weight: 600, tracking_em: -0.02 },
		chart_title: { size_rem: 1.55, leading_rem: 1.8, weight: 700, tracking_em: -0.02 },
		chart_description: { size_rem: 1, leading_rem: 1.5, weight: 400, tracking_em: 0 }
	},
	layout: {
		rail_width_rem: 12, header_min_height_rem: 3.5,
		rail_padding_rem: 1, rail_gap_rem: 0.5, content_gap_rem: 1.5,
		control_min_height_rem: 2.75, control_padding_inline_rem: 0.75,
		control_padding_block_rem: 0.25, control_gap_rem: 0.5,
		panel_padding_rem: 1, panel_gap_rem: 1, group_gap_rem: 1.5, columns_wide: 2
	},
	radii: { control_rem: 0.25, panel_rem: 0.5 },
	elevation: {
		light: { panel: { y_px: 1, blur_px: 2, alpha: 0.06 }, floating: { y_px: 6, blur_px: 16, alpha: 0.12 } },
		dark: { panel: { y_px: 0, blur_px: 0, alpha: 0 }, floating: { y_px: 0, blur_px: 0, alpha: 0 } }
	},
	chart: { axis_width_px: 1, grid_width_px: 1, line_width_px: 2, grid_opacity: 1, grid_dash_px: null, linecap: 'round' }
};

/** Native validation owns legality; this copy preserves missing-leaf defaults. */
export function resolveConsoleStyle(input: ConsoleStyleInput = {}): ConsoleStyleConfig {
	const defaults = CONSOLE_STYLE_DEFAULTS;
	const type = input.typography;
	const depth = input.elevation;
	return {
		colors: {
			light: { ...defaults.colors.light, ...input.colors?.light },
			dark: { ...defaults.colors.dark, ...input.colors?.dark }
		},
		context_room_stops: input.context_room_stops ?? defaults.context_room_stops,
		hardware_l3: input.hardware_l3 ?? defaults.hardware_l3,
		typography: {
			...defaults.typography, ...type,
			small: { ...defaults.typography.small, ...type?.small },
			body: { ...defaults.typography.body, ...type?.body },
			control: { ...defaults.typography.control, ...type?.control },
			panel_title: { ...defaults.typography.panel_title, ...type?.panel_title },
			page_title: { ...defaults.typography.page_title, ...type?.page_title },
			value: { ...defaults.typography.value, ...type?.value },
			chart_title: { ...defaults.typography.chart_title, ...type?.chart_title },
			chart_description: { ...defaults.typography.chart_description, ...type?.chart_description }
		},
		layout: { ...defaults.layout, ...input.layout },
		radii: { ...defaults.radii, ...input.radii },
		elevation: {
			light: {
				panel: { ...defaults.elevation.light.panel, ...depth?.light?.panel },
				floating: { ...defaults.elevation.light.floating, ...depth?.light?.floating }
			},
			dark: {
				panel: { ...defaults.elevation.dark.panel, ...depth?.dark?.panel },
				floating: { ...defaults.elevation.dark.floating, ...depth?.dark?.floating }
			}
		},
		chart: { ...defaults.chart, ...input.chart }
	};
}

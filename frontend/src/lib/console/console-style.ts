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
	chart_input_cut_feeds: readonly [string, string, string, string, string];
	chart_segment_fills: readonly [string, string, string, string, string];
	chart_parked_wait: string;
	chart_hardware_read: string;
	chart_hardware_written: string;
	chart_timing_faster: string;
	chart_timing_slower: string;
	chart_thermal_ice: string;
	chart_thermal_blue: string;
	chart_thermal_violet: string;
	chart_thermal_yellow: string;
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
	judge_entropy_low: string;
	judge_entropy_middle: string;
	judge_entropy_high: string;
	operation_written: string;
	operation_partial: string;
	operation_deferred: string;
	operation_limit: string;
	operation_failed: string;
	operation_no_run: string;
	chart_crosshair: string;
	headline_delta_good: string;
	headline_delta_bad: string;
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

export interface ConsoleStyleConfig {
	colors: { light: ConsoleColors; dark: ConsoleColors };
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
		subpanel_title: ConsoleType;
		panel_title: ConsoleType;
		group_title: ConsoleType;
		page_title: ConsoleType;
		value: ConsoleType;
		chart_title: ConsoleType;
		chart_description: ConsoleType;
	};
	layout: {
		rail_width_rem: number;
		rail_collapsed_width_rem: number;
		header_min_height_rem: number;
		rail_padding_rem: number;
		rail_gap_rem: number;
		content_gap_rem: number;
		control_min_height_rem: number;
		control_padding_inline_rem: number;
		control_padding_block_rem: number;
		control_gap_rem: number;
		panel_action_rem: number;
		panel_action_phone_rem: number;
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
			: K extends 'hardware_l3'
				? ConsoleStyleConfig[K]
				: K extends 'elevation'
					? { [M in 'light' | 'dark']?: { panel?: Partial<ConsoleShadow>; floating?: Partial<ConsoleShadow> } }
					: Partial<ConsoleStyleConfig[K]>;
};

export const CONSOLE_STYLE_DEFAULTS: ConsoleStyleConfig = {
	colors: {
		light: {
			canvas: '#eceae4', inset: '#e4e1d9', surface: '#fffefa', raised: '#ffffff',
			text: '#25251f', text_secondary: '#5d5950', text_tertiary: '#757065',
			rule: '#d6d1c5', rule_strong: '#aca595', accent: '#276419',
			accent_hover: '#1b4612', on_accent: '#ffffff', focus: '#8e0152',
			selected: '#e6f5d0', chart_axis: '#b6afa0', chart_grid: '#dad6cb',
			chart_measure: '#086bd1', chart_published: '#007a64', chart_type_proposed: '#24539c',
			chart_stage_extract: '#263967', chart_run_planned: '#258e64', chart_run_published: '#086bd1',
			chart_failure_fetch: '#00758f', chart_failure_extract: '#527b08',
			chart_run_failed: '#cd4b59', chart_run_share: '#193b66', chart_run_warning: '#c48349',
			chart_input_cut_feeds: ['#258eb4', '#086bd1', '#9f1853', '#c48349', '#cd4b59'],
			chart_segment_fills: ['#036bb9', '#794db6', '#018683', '#c78707', '#a0388f'],
			chart_parked_wait: '#a64f2a',
			chart_hardware_read: '#23804a', chart_hardware_written: '#9f1853',
			chart_timing_faster: '#25864e', chart_timing_slower: '#e0523a',
			chart_context_limit: '#c33442',
			chart_thermal_ice: '#4093e2', chart_thermal_blue: '#347ada', chart_thermal_violet: '#7858c5', chart_thermal_yellow: '#e1b830',
			judge_draw_lower: '#e0523a', judge_draw_middle: '#e8ce24', judge_draw_upper: '#2e9e63',
			judge_baseline_brier: '#a64f2a', judge_psi_quiet: '#faf8f4',
			judge_psi_moderate: '#f8f1e0', judge_psi_significant: '#fceee8',
			judge_unclear: '#e8ce24', judge_split: '#78cbee',
			judge_entropy_low: '#cfcbef', judge_entropy_middle: '#9561c9', judge_entropy_high: '#8b1b7b',
			operation_written: '#258e64', operation_partial: '#e2b019', operation_deferred: '#d97f14',
			operation_limit: '#3b769c', operation_failed: '#dc3626', operation_no_run: '#c9522b',
			chart_crosshair: '#1f6f4a',
			headline_delta_good: '#148329', headline_delta_bad: '#c81e1e',
			categorical: ['#126e81', '#1746a2', '#9f1853', '#343a3f', '#2773ad', '#8b538e', '#243d72', '#6a7078']
		},
		dark: {
			canvas: '#151513', inset: '#11110f', surface: '#21211e', raised: '#2b2b27',
			text: '#f0ede5', text_secondary: '#c1bcb1', text_tertiary: '#969084',
			rule: '#34342e', rule_strong: '#58554a', accent: '#b8e186',
			accent_hover: '#e6f5d0', on_accent: '#122722', focus: '#de77ae',
			selected: '#1b4612', chart_axis: '#565348', chart_grid: '#393932',
			chart_measure: '#6eaeff', chart_published: '#4dd8b2', chart_type_proposed: '#8bb8ff',
			chart_stage_extract: '#8097d9', chart_run_planned: '#48c99b', chart_run_published: '#6eaeff',
			chart_failure_fetch: '#48cae6', chart_failure_extract: '#b6de4f',
			chart_run_failed: '#e9697c', chart_run_share: '#daebff', chart_run_warning: '#e5b77f',
			chart_input_cut_feeds: ['#258eb4', '#086bd1', '#9f1853', '#c48349', '#cd4b59'],
			chart_segment_fills: ['#3093ec', '#a278e4', '#1abcb8', '#efa30f', '#d66ac1'],
			chart_parked_wait: '#f3a579',
			chart_hardware_read: '#54cf83', chart_hardware_written: '#ff7eb6',
			chart_timing_faster: '#64cc88', chart_timing_slower: '#e0523a',
			chart_context_limit: '#fa6f7a',
			chart_thermal_ice: '#8bcaff', chart_thermal_blue: '#5599ed', chart_thermal_violet: '#b098f2', chart_thermal_yellow: '#f8d659',
			judge_draw_lower: '#f0836c', judge_draw_middle: '#ffe252', judge_draw_upper: '#4bbd84',
			judge_baseline_brier: '#f3a579', judge_psi_quiet: '#262622',
			judge_psi_moderate: '#392f20', judge_psi_significant: '#392924',
			judge_unclear: '#ffe252', judge_split: '#78cbee',
			judge_entropy_low: '#3c3f8f', judge_entropy_middle: '#8a5cd6', judge_entropy_high: '#f285d0',
			operation_written: '#48c99b', operation_partial: '#f7ce46', operation_deferred: '#f2b54b',
			operation_limit: '#74b6de', operation_failed: '#ff5a52', operation_no_run: '#f0836c',
			chart_crosshair: '#48c99b',
			headline_delta_good: '#38d954', headline_delta_bad: '#ff5a52',
			categorical: ['#6ac4d3', '#90a8ff', '#ff7eb6', '#dde1e6', '#74bce9', '#d397d9', '#aebfe5', '#a3aab4']
		}
	},
	hardware_l3: {
		'503316480': { light: '#cb95e9', dark: '#cb95e9' },
		'272629760': { light: '#3288bd', dark: '#3288bd' },
		'50331648': { light: '#d53e4f', dark: '#d53e4f' },
		'33554432': { light: '#14a485', dark: '#14a485' }
	},
	typography: {
		ui_face: 'inter', heading_face: 'inter', data_face: 'inter',
		chart_title_face: 'inter', chart_description_face: 'inter',
		small: { size_rem: 0.75, leading_rem: 1, weight: 400, tracking_em: 0 },
		body: { size_rem: 0.875, leading_rem: 1.25, weight: 400, tracking_em: 0 },
		control: { size_rem: 0.875, leading_rem: 1.25, weight: 500, tracking_em: 0 },
		subpanel_title: { size_rem: 0.9375, leading_rem: 1.3, weight: 400, tracking_em: -0.005 },
		panel_title: { size_rem: 1.0625, leading_rem: 1.4, weight: 400, tracking_em: -0.01 },
		group_title: { size_rem: 1.25, leading_rem: 1.6, weight: 400, tracking_em: -0.015 },
		page_title: { size_rem: 1.75, leading_rem: 2.15, weight: 400, tracking_em: -0.02 },
		value: { size_rem: 1.75, leading_rem: 2, weight: 600, tracking_em: -0.02 },
		chart_title: { size_rem: 1.0625, leading_rem: 1.4, weight: 400, tracking_em: -0.01 },
		chart_description: { size_rem: 1, leading_rem: 1.5, weight: 400, tracking_em: 0 }
	},
	layout: {
		rail_width_rem: 13.25, rail_collapsed_width_rem: 3.35, header_min_height_rem: 3.25,
		rail_padding_rem: 1, rail_gap_rem: 0.5, content_gap_rem: 1,
		control_min_height_rem: 2.75, control_padding_inline_rem: 0.75,
		control_padding_block_rem: 0.25, control_gap_rem: 0.5,
		panel_action_rem: 1.875, panel_action_phone_rem: 2,
		panel_padding_rem: 1, panel_gap_rem: 1, group_gap_rem: 1.5, columns_wide: 2
	},
	radii: { control_rem: 0.25, panel_rem: 0.5 },
	elevation: {
		light: { panel: { y_px: 1, blur_px: 4, alpha: 0.09 }, floating: { y_px: 8, blur_px: 20, alpha: 0.16 } },
		dark: { panel: { y_px: 2, blur_px: 8, alpha: 0.42 }, floating: { y_px: 10, blur_px: 26, alpha: 0.54 } }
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
		hardware_l3: input.hardware_l3 ?? defaults.hardware_l3,
		typography: {
			...defaults.typography, ...type,
			small: { ...defaults.typography.small, ...type?.small },
			body: { ...defaults.typography.body, ...type?.body },
			control: { ...defaults.typography.control, ...type?.control },
			subpanel_title: { ...defaults.typography.subpanel_title, ...type?.subpanel_title },
			panel_title: { ...defaults.typography.panel_title, ...type?.panel_title },
			group_title: { ...defaults.typography.group_title, ...type?.group_title },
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

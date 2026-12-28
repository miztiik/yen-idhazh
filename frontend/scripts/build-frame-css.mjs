/** Emit configured frame and chart tokens before the first paint. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONSOLE_PAINT_SLOTS, l3CapacityToken } from '../src/lib/console/paint-slots.ts';
import { resolveConsoleStyle } from '../src/lib/console/console-style.ts';
import { COMPARISON_COLORS, DEFAULT_COMPARISON_COLORS } from '../src/lib/visual/comparison-colors.ts';
import { frameCssInputSchema, validateResolvedFrameCss } from './validate-frame-css.ts';
import {
	readerPaletteCounts,
	readerPaletteDeclarations,
	resolveReaderPalette
} from './reader-palette.ts';

/**
 * @typedef {import('../src/lib/console/console-style.ts').ConsoleStyleConfig} ConsoleStyleConfig
 * @typedef {import('../src/lib/console/console-style.ts').ConsoleStyleInput} ConsoleStyleInput
 * @typedef {import('../src/lib/console/console-style.ts').ConsoleFontFace} ConsoleFontFace
 * @typedef {import('../src/lib/console/console-style.ts').ConsoleShadow} ConsoleShadow
 * @typedef {import('../src/lib/server/config.ts').FrameConfig} FrameConfig
 * @typedef {import('../src/lib/server/config.ts').ThemeConfig} ThemeConfig
 * @typedef {import('../src/lib/server/config.ts').MotionConfig} MotionConfig
 * @typedef {import('../src/lib/server/config.ts').ChartConfig} ChartConfig
 * @typedef {import('../src/lib/visual/comparison-colors.ts').StoryComparisonColors} StoryComparisonColors
 * @typedef {import('./reader-palette.ts').ReaderPaletteInput} ReaderPaletteInput
 * @typedef {Record<string, string | number>} CssTokens
 */

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(FRONTEND, '..');
const OUT = join(FRONTEND, 'src', 'styles', 'frame.generated.css');
/** A full child path: a descendant `:has()` re-searches the page after every DOM change. */
export const CONSOLE_SCOPE = ":root:has(> body > div > .frame > .frame-content > [data-surface='operator'])";
const SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FACES = { inter: `'InterVariable', ${SANS}`, 'system-sans': SANS, 'system-mono': MONO, 'system-serif': "Georgia, 'Times New Roman', serif" };
export const DEFAULTS = {
	reading_max_px: 1280, console_max_px: null, measure_ch: 68,
	gutter_min_px: 16, gutter_max_px: 32, zone_mark_rem: 1.75, zone_rail_rem: 14, zone_aside_rem: 18,
	duration_fast_ms: 120, duration_base_ms: 200, display_face_enabled: true, elevation_enabled: true, gradient_enabled: true,
	surface_tint_alpha: 0.07,
	movement_good_light: '#2f6f5e', movement_bad_light: '#96453a',
	movement_good_dark: '#7fc9ae', movement_bad_dark: '#e3a396'
};

/** @param {CssTokens} values */
function declarations(values) {
	return Object.entries(values).map(([key, value]) => `\t--${key}: ${value};`).join('\n');
}

/** @param {StoryComparisonColors['light'] | undefined} colors */
function comparisonDeclarations(colors) {
	if (colors === undefined) return '';
	const roles = /** @type {(keyof typeof COMPARISON_COLORS)[]} */ (Object.keys(COMPARISON_COLORS));
	return roles.map((role) => `\n\t${COMPARISON_COLORS[role]}: ${colors[role]};`).join('');
}

/** @param {ConsoleShadow} value @param {boolean} enabled */
function shadow(value, enabled) {
	return enabled && value.alpha > 0
		? `0 ${value.y_px}px ${value.blur_px}px rgba(0, 0, 0, ${value.alpha})`
		: 'none';
}

/** @param {ConsoleShadow} value @param {'light' | 'dark'} mode @param {boolean} enabled */
function panelShadow(value, mode, enabled) {
	if (!enabled || value.alpha <= 0) return 'none';
	if (mode === 'dark') {
		const ambient = Number((value.alpha * 0.75).toFixed(3));
		return `0 ${value.y_px}px ${value.blur_px}px rgba(0, 0, 0, ${value.alpha}), 0 1px 2px rgba(0, 0, 0, ${ambient}), inset 0 1px 0 rgba(255, 255, 255, 0.06)`;
	}
	const spread = Number((value.alpha * 0.85).toFixed(3));
	return `0 ${value.y_px}px ${value.blur_px}px rgba(0, 0, 0, ${value.alpha}), 0 ${Math.max(4, value.y_px * 4)}px ${Math.max(12, value.blur_px * 3)}px -4px rgba(0, 0, 0, ${spread})`;
}

/** @param {ConsoleShadow} value @param {'light' | 'dark'} mode @param {boolean} enabled */
function panelHoverShadow(value, mode, enabled) {
	if (!enabled || value.alpha <= 0) return 'none';
	const lift = Number(Math.min(0.65, value.alpha * 1.25).toFixed(3));
	if (mode === 'dark') {
		return `0 ${value.y_px + 2}px ${value.blur_px + 6}px rgba(0, 0, 0, ${lift}), inset 0 1px 0 rgba(255, 255, 255, 0.09)`;
	}
	return `0 ${value.y_px + 1}px ${value.blur_px + 2}px rgba(0, 0, 0, ${lift}), 0 ${Math.max(8, value.y_px * 8)}px ${Math.max(18, value.blur_px * 4)}px -6px rgba(0, 0, 0, ${value.alpha})`;
}

/** @param {ConsoleShadow} value @param {boolean} enabled */
function topbarShadow(value, enabled) {
	return enabled && value.alpha > 0
		? `0 ${Math.max(2, value.y_px + 1)}px ${Math.max(8, value.blur_px + 2)}px rgba(0, 0, 0, ${value.alpha})`
		: 'none';
}

/**
 * @param {ConsoleStyleConfig} style
 * @param {'light' | 'dark'} mode
 * @param {Pick<ThemeConfig, 'elevation_enabled' | 'surface_tint_alpha' | 'gradient_enabled'>} theme
 * @param {ChartConfig['palette']} choice
 */
async function consoleColors(style, mode, theme, choice) {
	const colors = style.colors[mode];
	/** @type {readonly string[]} */
	let palette = colors.categorical;
	if (choice !== 'categorical') {
		// Native categorical bindings need no frontend colour-tool installation.
		const { consolePalette } = await import('./console-palette.ts');
		palette = consolePalette(colors, mode, choice);
	}
	const depth = style.elevation[mode];
	/** @type {CssTokens} */
	const values = {
		'color-bg': colors.canvas, 'color-surface-sunken': colors.inset,
		'color-surface': colors.surface, 'color-surface-raised': colors.raised,
		'color-text': colors.text, 'color-text-secondary': colors.text_secondary,
		'color-text-tertiary': colors.text_tertiary, 'color-rule': colors.rule,
		'color-rule-strong': colors.rule_strong, 'color-accent': colors.accent,
		'color-accent-strong': colors.accent_hover, 'color-on-accent': colors.on_accent,
		'color-focus': colors.focus, 'color-mark': colors.selected, 'console-selected': colors.selected,
		'chart-axis': colors.chart_axis, 'chart-grid': colors.chart_grid, 'chart-label': colors.text_secondary,
		'chart-measure': colors.chart_measure,
		'chart-published': colors.chart_published,
		'chart-type-proposed': colors.chart_type_proposed,
		'chart-stage-extract': colors.chart_stage_extract,
		'chart-failure-fetch': colors.chart_failure_fetch, 'chart-failure-extract': colors.chart_failure_extract,
		'chart-run-planned': colors.chart_run_planned, 'chart-run-published': colors.chart_run_published,
		'chart-run-failed': colors.chart_run_failed, 'chart-run-share': colors.chart_run_share,
		'chart-run-warning': colors.chart_run_warning,
		'chart-parked-wait': colors.chart_parked_wait,
		'chart-hardware-read': colors.chart_hardware_read, 'chart-hardware-written': colors.chart_hardware_written,
		'chart-timing-faster': colors.chart_timing_faster, 'chart-timing-slower': colors.chart_timing_slower,
		'chart-context-limit': colors.chart_context_limit,
		'chart-thermal-ice': colors.chart_thermal_ice, 'chart-thermal-blue': colors.chart_thermal_blue,
		'chart-thermal-violet': colors.chart_thermal_violet, 'chart-thermal-yellow': colors.chart_thermal_yellow,
		'judge-draw-lower': colors.judge_draw_lower, 'judge-draw-middle': colors.judge_draw_middle,
		'judge-draw-upper': colors.judge_draw_upper,
		'judge-draw-tail-bg': `color-mix(in srgb, ${colors.judge_draw_lower} ${theme.surface_tint_alpha * 100}%, ${colors.surface})`,
		'judge-baseline-brier': colors.judge_baseline_brier,
		'judge-psi-quiet': colors.judge_psi_quiet, 'judge-psi-moderate': colors.judge_psi_moderate,
		'judge-psi-significant': colors.judge_psi_significant,
		'judge-unclear': colors.judge_unclear, 'judge-split': colors.judge_split,
		'judge-entropy-low': colors.judge_entropy_low, 'judge-entropy-middle': colors.judge_entropy_middle,
		'judge-entropy-high': colors.judge_entropy_high,
		'operation-written': colors.operation_written, 'operation-partial': colors.operation_partial,
		'operation-deferred': colors.operation_deferred, 'operation-limit': colors.operation_limit,
		'operation-failed': colors.operation_failed, 'operation-no-run': colors.operation_no_run,
		'chart-crosshair': colors.chart_crosshair,
		'pin-band-color': colors.chart_crosshair,
		'pin-band-fill': `color-mix(in srgb, var(--pin-band-color) ${mode === 'dark' ? 14 : 11}%, transparent)`,
		'pin-band-hover-fill': `color-mix(in srgb, var(--pin-band-color) ${mode === 'dark' ? 7 : 6}%, transparent)`,
		'pin-band-side': `color-mix(in srgb, var(--pin-band-color) ${mode === 'dark' ? 54 : 52}%, transparent)`,
		'headline-delta-good': colors.headline_delta_good,
		'headline-delta-good-bg': mode === 'dark'
			? (colors.headline_delta_good === '#38d954' ? 'rgba(34, 197, 68, 0.17)' : `color-mix(in srgb, ${colors.headline_delta_good} 17%, transparent)`)
			: (colors.headline_delta_good === '#148329' ? 'rgba(26, 168, 52, 0.13)' : `color-mix(in srgb, ${colors.headline_delta_good} 13%, transparent)`),
		'headline-delta-good-border': mode === 'dark'
			? (colors.headline_delta_good === '#38d954' ? 'rgba(56, 217, 84, 0.42)' : `color-mix(in srgb, ${colors.headline_delta_good} 42%, transparent)`)
			: (colors.headline_delta_good === '#148329' ? 'rgba(26, 168, 52, 0.38)' : `color-mix(in srgb, ${colors.headline_delta_good} 38%, transparent)`),
		'headline-delta-bad': colors.headline_delta_bad,
		'headline-delta-bad-bg': mode === 'dark'
			? (colors.headline_delta_bad === '#ff5a52' ? 'rgba(239, 68, 60, 0.17)' : `color-mix(in srgb, ${colors.headline_delta_bad} 17%, transparent)`)
			: (colors.headline_delta_bad === '#c81e1e' ? 'rgba(220, 38, 38, 0.11)' : `color-mix(in srgb, ${colors.headline_delta_bad} 11%, transparent)`),
		'headline-delta-bad-border': mode === 'dark'
			? (colors.headline_delta_bad === '#ff5a52' ? 'rgba(255, 90, 82, 0.42)' : `color-mix(in srgb, ${colors.headline_delta_bad} 42%, transparent)`)
			: (colors.headline_delta_bad === '#c81e1e' ? 'rgba(220, 38, 38, 0.35)' : `color-mix(in srgb, ${colors.headline_delta_bad} 35%, transparent)`),
		'console-groove-bg': mode === 'dark' ? '#11110f' : '#e2dfd6',
		'console-groove-border': mode === 'dark' ? '#2c2c27' : '#d0cabe',
		'console-groove-ink': mode === 'dark' ? '#a8a296' : '#434038',
		'console-groove-shadow': !theme.elevation_enabled ? 'none'
			: mode === 'dark'
				? 'inset 0 2px 4px rgba(0, 0, 0, 0.65), inset 0 1px 1px rgba(0, 0, 0, 0.45)'
				: 'inset 0 1.5px 3px rgba(37, 37, 31, 0.14), inset 0 1px 1px rgba(37, 37, 31, 0.08)',
		'console-knob-bg': mode === 'dark'
			? 'linear-gradient(180deg, #32322d 0%, #282824 100%)'
			: 'linear-gradient(180deg, #ffffff 0%, #f9f7f2 100%)',
		'console-knob-ink': mode === 'dark' ? '#f5f2ea' : '#1c1c17',
		'console-knob-shadow': !theme.elevation_enabled ? 'none'
			: mode === 'dark'
				? '0 1px 3px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(240, 237, 229, 0.12), inset 0 1px 0 rgba(240, 237, 229, 0.14)'
				: '0 1px 2px rgba(37, 37, 31, 0.14), 0 0 0 1px rgba(37, 37, 31, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
		'chart-marker': colors.text_secondary, 'chart-readout-bg': colors.inset, 'chart-readout-text': colors.text,
		'item-edge': colors.rule,
		'shadow-sm': panelShadow(depth.panel, mode, theme.elevation_enabled),
		'shadow-panel': panelShadow(depth.panel, mode, theme.elevation_enabled),
		'console-panel-shadow-hover': panelHoverShadow(depth.panel, mode, theme.elevation_enabled),
		'console-topbar-shadow': topbarShadow(depth.panel, theme.elevation_enabled),
		'console-sub-active-bg': `color-mix(in srgb, ${colors.text} 8%, transparent)`,
		'console-selected-bg': `color-mix(in srgb, ${colors.accent} 12%, transparent)`,
		'shadow-md': shadow(depth.floating, theme.elevation_enabled),
		'shadow-lg': shadow(depth.floating, theme.elevation_enabled),
		'shadow-focus': `0 0 0 var(--console-chart-line-width) ${colors.focus}`,
		'tint-accent': colors.selected, 'color-tint-accent': colors.selected,
		'tint-neutral': colors.inset,
		'code-ground': colors.inset, 'code-text': colors.text,
		'code-keyword': colors.accent_hover, 'code-comment': colors.text_tertiary,
		'type-text': 'var(--code-string)', 'type-number': 'var(--code-number)',
		'gradient-panel': 'none', 'gradient-wash': 'none',
		'shimmer-band': `color-mix(in srgb, ${colors.text} ${theme.surface_tint_alpha * 100}%, transparent)`
	};
	for (const roles of Object.values(CONSOLE_PAINT_SLOTS)) {
		for (const [token, slot] of Object.entries(roles)) {
			values[token.slice(2)] = colors.categorical[slot - 1];
		}
		for (const [bytes, paints] of Object.entries(style.hardware_l3)) {
			values[l3CapacityToken(bytes).slice(2)] = paints[mode];
		}
	}
	palette.forEach((value, index) => { values[`chart-${index + 1}`] = value; });
	colors.chart_input_cut_feeds.forEach((value, index) => { values[`chart-input-cut-feed-${index + 1}`] = value; });
	colors.chart_segment_fills.forEach((value, index) => { values[`chart-segment-${index + 1}`] = value; });
	if (!theme.gradient_enabled) {
		values['gradient-wordmark'] = `linear-gradient(${colors.accent}, ${colors.accent})`;
	}
	for (let index = 1; index <= 4; index += 1) values[`series-${index}`] = `var(--chart-${index})`;
	for (const [name, band] of [['good', 'high'], ['warn', 'medium'], ['bad', 'low']]) {
		values[`tint-${name}`] = `color-mix(in srgb, var(--band-${band}) ${theme.surface_tint_alpha * 100}%, ${colors.surface})`;
	}
	values['tint-info'] = `color-mix(in srgb, var(--console-info) ${theme.surface_tint_alpha * 100}%, ${colors.surface})`;
	return declarations(values);
}

/**
 * Callers supply repository-authored, native-validated appearance values.
 * @param {{frame?: Partial<FrameConfig>, theme?: Partial<ThemeConfig>, motion?: Partial<MotionConfig>, chart?: Partial<ChartConfig>, console_style?: ConsoleStyleInput, story_comparison_colors?: {light?: Partial<StoryComparisonColors['light']>, dark?: Partial<StoryComparisonColors['dark']>}, reader_palette?: ReaderPaletteInput}} raw
 */
export async function renderFrameCss(raw = {}) {
	frameCssInputSchema.parse(raw);
	const frame = { ...DEFAULTS, ...raw.frame };
	const motion = { enabled: true, duration_fast_ms: DEFAULTS.duration_fast_ms, duration_base_ms: DEFAULTS.duration_base_ms, ...raw.motion };
	const theme = { ...DEFAULTS, ...raw.theme };
	const style = resolveConsoleStyle(raw.console_style);
	const readerPalette = resolveReaderPalette(raw.reader_palette);
	validateResolvedFrameCss(frame, theme, motion, style, readerPalette);
	const comparison = raw.story_comparison_colors && {
		light: { ...DEFAULT_COMPARISON_COLORS.light, ...raw.story_comparison_colors.light },
		dark: { ...DEFAULT_COMPARISON_COLORS.dark, ...raw.story_comparison_colors.dark }
	};
	if (comparison && Object.values(comparison).some((colors) => colors.above_zero === colors.below_zero)) {
		throw new Error('story comparison above_zero and below_zero must differ');
	}
	const fast = motion.enabled ? (motion.duration_fast_ms ?? DEFAULTS.duration_fast_ms) : 0;
	const base = motion.enabled ? (motion.duration_base_ms ?? DEFAULTS.duration_base_ms) : 0;
	/** @param {ConsoleFontFace} name */
	const face = (name) => name === 'inter' && !theme.display_face_enabled ? SANS : FACES[name];
	const { ui_face, heading_face, data_face, chart_title_face, chart_description_face, ...typeRoles } = style.typography;
	/** @type {CssTokens} */
	const tokens = {
		'font-reading': face(ui_face),
		'font-display': face(heading_face),
		'font-data': face(data_face),
		'console-chart-title-face': face(chart_title_face),
		'console-chart-description-face': face(chart_description_face),
		'console-code-face': MONO
	};
	for (const [name, type] of Object.entries(typeRoles)) {
		const key = `console-${name.replaceAll('_', '-')}`;
		tokens[`${key}-size`] = `${type.size_rem}rem`;
		tokens[`${key}-leading`] = `${type.leading_rem}rem`;
		tokens[`${key}-weight`] = type.weight;
		tokens[`${key}-tracking`] = `${type.tracking_em}em`;
	}
	for (const [name, value] of Object.entries(style.layout)) {
		tokens[`console-${name.replace(/_rem$/, '').replaceAll('_', '-')}`] =
			name.endsWith('_rem') ? `${value}rem` : value;
	}
	for (const [name, value] of Object.entries(style.radii)) tokens[`console-${name.replace('_rem', '')}-radius`] = `${value}rem`;
	for (const [name, value] of Object.entries(style.chart)) {
		tokens[`console-chart-${name.replace(/_px$/, '').replaceAll('_', '-')}`] =
			value === null ? 'none' : Array.isArray(value) ? value.join(' ')
				: name.endsWith('_px') ? `${value}px` : value;
	}
	for (const [size, role] of [['xs', 'small'], ['sm', 'body'], ['base', 'body'], ['lg', 'panel-title'], ['xl', 'page-title'], ['2xl', 'value'], ['3xl', 'value']]) {
		tokens[`text-${size}`] = `var(--console-${role}-size)`;
		tokens[`leading-${size}`] = `var(--console-${role}-leading)`;
	}
	Object.assign(tokens, {
		'radius-sm': 'var(--console-control-radius)', 'radius-md': 'var(--console-control-radius)',
		'radius-lg': 'var(--console-panel-radius)', 'radius-xl': 'var(--console-panel-radius)',
		'workbench-control': 'var(--console-control-min-height)',
		'workbench-field-text': 'var(--console-body-size)', 'workbench-field-leading': 'var(--console-body-leading)',
		'workbench-row': 'calc(var(--console-small-leading) + 2 * var(--console-control-padding-block))',
		'tracking-label': 'var(--console-small-tracking)'
	});

	return `/* Generated from config/appearance.json by scripts/build-frame-css.mjs. */
:root {
${declarations({
		'frame-reading': `${frame.reading_max_px}px`, 'frame-console': frame.console_max_px === null ? 'none' : `${frame.console_max_px}px`,
		measure: `${frame.measure_ch}ch`, 'gutter-min': `${frame.gutter_min_px}px`, 'gutter-max': `${frame.gutter_max_px}px`,
		'zone-mark': `${frame.zone_mark_rem}rem`, 'zone-rail': `${frame.zone_rail_rem}rem`, 'zone-aside': `${frame.zone_aside_rem}rem`,
		'dur-fast': `${fast}ms`, 'dur-base': `${base}ms`,
		'font-display': theme.display_face_enabled ? FACES.inter : 'var(--font-reading)',
		'font-wordmark': theme.display_face_enabled ? FACES.inter : 'var(--font-reading)',
		// The top stories and developing blocks' own face; the same switch turns it off.
		'font-story': theme.display_face_enabled ? `'ManropeVariable', ${SANS}` : 'var(--font-reading)',
		...readerPaletteCounts(readerPalette)
	})}
}

:root,
[data-theme='dark'] {
${declarations({ 'movement-good': theme.movement_good_dark, 'movement-bad': theme.movement_bad_dark, ...readerPaletteDeclarations(readerPalette, 'dark') })}${comparisonDeclarations(comparison?.dark)}
}

[data-theme='light'] {
${declarations({ 'movement-good': theme.movement_good_light, 'movement-bad': theme.movement_bad_light, ...readerPaletteDeclarations(readerPalette, 'light') })}${comparisonDeclarations(comparison?.light)}
}

/* The selector includes the outer canvas and header, never a reading route. */
${CONSOLE_SCOPE} {
${declarations(tokens)}
${await consoleColors(style, 'dark', theme, raw.chart?.palette ?? 'categorical')}
}

${CONSOLE_SCOPE}[data-theme='light'] {
${await consoleColors(style, 'light', theme, raw.chart?.palette ?? 'categorical')}
}
`;
}

async function build() {
	const path = join(REPO, 'config', 'appearance.json');
	const raw = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
	frameCssInputSchema.parse(raw);
	const css = await renderFrameCss({
		...raw, story_comparison_colors: raw.story_comparison_colors ?? {}
	});
	const previous = existsSync(OUT) ? readFileSync(OUT, 'utf8') : null;
	if (previous !== css) writeFileSync(OUT, css, { encoding: 'utf8' });
	console.log(previous === css ? 'frame css: unchanged' : 'frame css: wrote src/styles/frame.generated.css');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build();

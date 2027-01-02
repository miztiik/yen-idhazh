/** The published surface's knobs, read at build time.
 *
 * Nothing in a component is hardcoded that an operator might reasonably want
 * different (Guardrail #6).
 *
 * The split is along who edits each file and how often.
 * `config/appearance.json` owns everything the surface is DRAWN from - the
 * frame, the tokens, the charts, the icons, the digest and console knobs.
 * `config/idhazh.json` owns the pipeline, and this module still reads the two
 * blocks the console needs from it to say whether a run went well.
 * The named `config/console/` files own each route's panels and knobs.
 *
 * The appearance blocks moved on 2026-08-29 and the move is backwards
 * compatible: a reader prefers `appearance.json` and falls back to the legacy
 * `ui`, `console` and `assist` blocks in `idhazh.json`, so a checkout that has
 * not been migrated still resolves (CLAUDE.md section 10).
 *
 * Each reader mirrors one block and is named after it. A single reader
 * returning a mixture would hide which knob came from where, and the next
 * person to move a knob would have to read this file to find out.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { routeConsolesFrom, type RouteConsoles } from '../console/route-console';
import { consoleDestinationIds } from '../console/console-destinations';
import { REPO_ROOT } from './payload';
import type { NumberFormatConfig } from '../number-format';
import { resolveConsoleStyle, type ConsoleStyleInput } from '../console/console-style';
import type { StoryComparisonColors } from '../visual/comparison-colors';
import type { ReaderPaletteInput } from '../../../scripts/reader-palette';
import {
	BrowserSpeechConfigSchema,
	type BrowserSpeechConfig
} from '../../../../packages/common-contracts/src/schemas/config-files/browser-speech-config.schema';
import {
	ThinkleSettingsSchema,
	type ThinkleSettings
} from '../../../../packages/common-contracts/src/schemas/config-files/thinkle-settings.schema';
import { CORPUS_DATASET_ROOT_PATTERN, SQUASH_CHECKPOINT_NAME } from '../../../../packages/common-contracts/src/corpus-layout';
import { HistoryPolicySchema } from '../../../../packages/common-contracts/src/schemas/gardener-task.schema';
import { MainHistorySquashCheckpointSchema } from '../../../../packages/common-contracts/src/schemas/main-history-squash-checkpoint.schema';
export type { ConsoleStyleConfig, ConsoleType } from '../console/console-style';

export { routeConsolesFrom } from '../console/route-console';
export type { ConsoleDefine } from '../console/route-console';

const NUMBER_FORMAT_DEFAULTS: NumberFormatConfig = {
	locale: 'en-GB',
	si_prefix_from: 1000,
	significant_digits: 3
};

export interface StoryBoardConfig {
	/** A top story that first led within this many hours is marked as just in. */
	just_in_hours: number;
	/** A story a newsroom joined within this many hours is marked as still unfolding. */
	unfolding_hours: number;
	/** Growing means this many more newsrooms than on the last earlier day the story ran. */
	growing_newsrooms: number;
	/** How many hours back a newsroom's first report still counts as new. */
	fresh_hours: number;
	/** This many new newsrooms put a story in Developing and mark it growing. */
	fresh_newsrooms: number;
	/** The fewest newsrooms that keep a story that ran before in Developing. */
	developing_newsrooms: number;
	/** The most stories the Developing column lists. */
	developing_max: number;
	/** How many Developing stories show before the reader asks for more. */
	developing_folded_shown: number;
	/** How many hours one column of a card's newsroom chart covers. Divides 24. */
	chart_slot_hours: number;
	/** The most newsrooms one chart column stacks before it is cut short. */
	chart_column_max: number;
	/** How many rows of a card's timeline show before the reader opens the rest. */
	timeline_rows_first: number;
	/** The most earlier top stories the page lists. Zero lists none. */
	earlier_max: number;
}

export interface UiConfig {
	sections: string[];
	theme_default: 'light' | 'dark';
	/** Where a story's figure sits relative to its text. Nothing reads it yet;
	 * `trailing` is what `DigestItem.svelte` renders. Declared once, in
	 * `config/appearance.json` as `digest.visual_side`. */
	visual_side: 'above' | 'leading' | 'trailing';
	source_mark: boolean;
	/** Whether the page folds a group of the same story into one card. On, a story
	 * that names another as its story is not drawn as its own card and the anchor
	 * prints the other newsrooms by name. Off restores one card per story, which is
	 * the revert path. Nothing is unpublished either way. */
	draw_same_story: boolean;
	show_filter: boolean;
	/** How many characters a reader types before an in-place filter narrows a
	 * list. The day page and the archive share one panel, so they share this. */
	filter_min_chars: number;
	/** How long the count beside the field waits before it catches up with the
	 * list. Zero on the narrowing, a settle on the count: a list redrawing is the
	 * answer the reader asked for, and a count re-wrapping its own line on every
	 * letter moves the text under the hand that is typing. */
	filter_settle_ms: number;
	/** How many topic pills stay on the row before an auto-created one goes in a
	 * disclosure. A soft cap: a desk a person put in `config/taxonomy.json` is
	 * never folded away, so it bounds only the model-proposed desks beside them. */
	topic_pills_max: number;
	/** How many stories ahead a desk must be before it takes another desk's place
	 * on the topic row. The row is redrawn at every publish, so without a margin a
	 * one-story lead moves a control the reader is pointing at. */
	pill_move_min: number;
	/** The most stories a desk may publish and still be called thin. A thin desk
	 * prints one sentence saying what its sources offered and how much of it was
	 * too old; every other desk prints nothing. */
	desk_thin_max: number;
	/** How long a reader may wait for the rest of a day before the page says one
	 * sentence about it. The one knob in this block ONLY a browser reads, which
	 * is why it travels in the prerendered document and `shell_seed_items` does
	 * not. */
	payload_slow_ms: number;
	repo_url: string;
	site_title: string;
	tagline: string;
	read_mark_days: number;
	archive_page_size: number;
	/** The top-story cards, their newsroom chart and timeline, and the Developing column. */
	story_board: StoryBoardConfig;
	number_format: NumberFormatConfig;
	story_chart_geometry: StoryChartGeometryConfig;
}

export type ReaderUiConfig = UiConfig & {
	chart_tick_density: number;
	/** `config/curious-chat/settings.json` `browser.name`, or null when `browser.enabled` is off. */
	chat_name: string | null;
};

/** What the console needs to say whether a run went well. */
export interface RunConfig {
	success_floor_pct: number;
}

/** What the console needs to say how much room the site has left. */
export interface RetentionConfig {
	/** Where the build starts warning, below the platform's own ceiling.
	 * The built-site check (`tools/check-publication`) reads the same number. */
	site_budget_mb: number;
}

/** The rate the Machine route prices a run's tokens at, and what was recorded.
 *
 * Part of the pipeline's `observability` block, not the whole of it. The price
 * is here because Guardrail #6 forbids a literal in a component and CLAUDE.md Guardrail
 * #10's one carve-out requires the figure to say where its rate came from.
 *
 * The two switches and the rate are here for the opposite reason: a page whose
 * ledger is empty has to say **why** it is empty, and "the measurement is
 * switched off" and "nothing happened" are different facts an operator acts on
 * differently. Without them every off state reads as a broken pipeline.
 *
 * The cache margin is here for a third reason again: the probe sizes its buffer
 * by it and a machine card decides by it whether a committed copy rate can be
 * trusted, so a second copy of the number could let the page refuse a row the
 * probe wrote correctly.
 *
 * **Nothing bills us.** These are a hosted provider's prices, and the number the
 * page draws from them is a counterfactual - what the run would have cost
 * somewhere else - never an amount owed.
 */
export interface ObservabilityConfig {
	/** ISO 4217, so the page names the currency rather than assuming a symbol. */
	cost_currency: string;
	cost_input_per_million: number;
	cost_output_per_million: number;
	/** Whether the faithfulness scorer runs at all. */
	evaluation_enabled: boolean;
	/** Whether a job records what machine it drew. False is why three panels have
	 * nothing, and each says so in words that never name the setting. */
	host_fingerprint: boolean;
	/** Master host-instrument switch; false also disables CPU/load collection. */
	/** Whether operating-system memory and fault collection is enabled. CPU and
	 * lifecycle telemetry remain available when this is false. */
	memory_profiling_enabled: boolean;
	/** How many times a machine's cache the bandwidth probe's buffer has to be
	 * before its copy rate is a memory reading. The probe sizes its buffer by it
	 * and a machine card grades a committed row by it, so it has to be the same
	 * number in both languages. */
	host_fingerprint_bandwidth_cache_multiple: number;
	/** The share of runs the scorer is drawn for. 1.0 measures every run. */
	sample_rate: number;
}

/** What the console needs to say how close a feed is to being rested. */
export interface CollectConfig {
	availability_strikes_before_rest: number;
}

/** The two scores a published summary is banded on.
 *
 * Only the two the console draws a rule at. The block carries the scorer's own
 * settings beside them and none of those is a number a chart puts on screen.
 *
 * They are here rather than written into the chart because they decide what a
 * published item says about itself: a reader is told a story matches its source
 * at or above `band_high_min` and may not match below `band_medium_min`, so an
 * operator panel that drew its own line would be drawing a threshold no run
 * applied.
 */
export interface EvaluationConfig {
	band_high_min: number;
	band_medium_min: number;
}

/** The one visuals knob a console panel prints.
 *
 * How many separate figures of one unit an article has to state before a chart
 * could be drawn from it. The extraction panel names it, and the same value
 * decides the `chartable` class in
 * `backend/visuals/src/measure-digest-visual-extraction-health.ts`, so a reader
 * of the panel and the pass being reported cannot disagree about the floor.
 */
export interface VisualsConfig {
	min_chart_points: number;
	number_format: NumberFormatConfig;
}

export interface ConsoleConfig {
	default_window_days: number;
	/** The spans the window control offers, ascending. `default_window_days` is
	 * one of them - the contract refuses a config where it is not. */
	window_presets: number[];
	today_anchor: 'right' | 'centre';
	/** Whether console panels offer the DuckDB Query button; false leaves its code out of the build. */
	show_panel_query: boolean;
	/** Whole UTC days the record's day may trail the reader's before the
	 * sentence under the strip stops saying how complete the record is and says
	 * how many days are missing. It decides when the count is said, never what
	 * it counts. */
	completeness_grace_days: number;
	min_window_days: number;
	max_window_days: number;
	min_attempts_for_rate: number;
	/** The grain the faithfulness plot's value axis floor rounds down to, and the
	 * headroom it leaves under the lowest point drawn. A floor sitting exactly on
	 * the lowest point puts that day's mark on the axis line, where it reads as a
	 * missing day rather than as the worst one. */
	faithfulness_axis_step: number;
	/** The highest that floor may rise to. Without it a fortnight that never left
	 * the nineties fills the panel with a three-point wobble and teaches an
	 * operator that a normal day is an incident. The floor's LOWER bound is not a
	 * knob: it is the doubt threshold, because below that every summary carries
	 * the same band and there is nothing left to zoom into. */
	faithfulness_axis_floor_max: number;
	/** Stable chart height and seed coordinate width. Native charts measure
	 * their browser container. Declared once, in `config/appearance.json`. */
	chart_height: number;
	tile_min_px: number;
	chart_width: number;
	/** How long a reserved console block stays still before it shimmers, in
	 * milliseconds. A fetch that lands inside it never animates at all. 400 is a
	 * declared estimate and not a measurement - see `design-system.md`. */
	shimmer_after_ms: number;
	failure_list_max: number;
	/** How many sources the failure section ranks by articles lost, before the
	 * tail sentence. */
	source_rows: number;
	/** How many failing feeds the feed section lists, before the tail sentence. */
	feed_rows: number;
	/** How many items the run timeline draws as bars, in start order, before the
	 * tail sentence. A cap on the drawing and never on the arithmetic. */
	timeline_bars: number;
	/** The span the chart retirement rule is stated over. Under it the
	 * section prints the rule's own span and no median. */
	chart_rule_days: number;
	/** Router minutes per published chart that retires chart drawing. */
	chart_minutes_target: number;
	/** The share of a day's published items that must carry a chart, in whole percent. */
	chart_coverage_pct: number;
	/** The fewest readings a shape is drawn from: the Data explorer's Spread and
	 * Paired tiles and the article-age shape. A declared estimate - see `console.py`. */
	fleet_min_rows: number;
	/** Machine kinds that keep a row of their own on the fleet panel, the most
	 * placed first. The rest fold only with kinds on their own speed step, and a
	 * step holding one of them names it - see `console.py`. */
	fleet_top_kinds: number;
	/** The largest square the fleet panel draws for one job, in CSS pixels. */
	fleet_dot_max_px: number;
	/** Distinct subjects needed for the Data explorer's paired scatter. */
	bandwidth_min_kinds: number;
	/** Steps of the machine speed colour, slowest to fastest, cut from every
	 * kind's median prompt reading speed over the record the page holds. */
	machine_colour_stops: number;
	/** The share of the machine hue the slowest step carries; the rest is the
	 * panel's own ground, and the steps above it rise evenly to the full hue. */
	machine_colour_floor_share: number;
	/** The angle of the stripes that mark a known thing with no reading. */
	absent_hatch_degrees: number;
	/** The share of an interval the host gave to another tenant's machine at which
	 * that day is drawn as a filled tile. A declared estimate - see `console.py`. */
	processor_lost_pct_marked: number;
	/** The share at which the headline sentence names that day as its worst case.
	 * Anchored on a tenth of a work shard's timeout - see `console.py`. */
	processor_lost_pct_named: number;
	/** Times the model server went to disk for memory it expected to be resident,
	 * away from the first item of a shard, before that day's tile fills. */
	model_disk_reads_marked: number;
	/** The same count that puts the day in the headline sentence. Equal to the
	 * mark, because a signal whose expected value is zero has no spread to split. */
	model_disk_reads_named: number;
	/** Which percentile of an article's context use a run draws beside its largest. */
	context_high_percentile: number;
	/** The word the model server uses for a reply that ran out of room. */
	context_cut_off_reason: string;
}


export interface ExplorerExample {
	id: string;
	title: string;
	ledgers: string[];
	days: number;
	sql: string;
}

export type ConsoleChrome = 'console' | 'workbench';

export interface ExplorerConfig {
	chrome: ConsoleChrome;
	row_page: number;
	max_rows: number;
	max_fetch_bytes: number;
	max_files: number;
	query_max_chars: number;
	link_max_bytes: number;
	reach_days: number;
	chart_min_rows: number;
	rank_max: number;
	saved_max: number;
	history_max: number;
	save_name_max_chars: number;
	series_floor_share: number;
	readout_lines: [number, number, number, number];
	role_slots_per_line: [number, number, number, number];
	chart_note_lines: [number, number, number, number];
	notice_ms: number;
	editor_lines_shown: [number, number];
	strip_shown: [number, number];
	cell_max_ch: number;
	bar_spread_share: number;
	counter_from_share: number;
	examples: ExplorerExample[];
}

/** What on-device archive search reads, keeps and shows.
 *
 * **Four fields, and the `assist` block in `config/` holds more.** Whatever
 * `assistConfig()` returns is inlined into the prerendered `/archive/`
 * document, so a knob no component opens would ride to every reader who ever
 * loads that page. `max_tokens` and `min_readable_letter_share` belong to the
 * encoder, read by the digest when it asks the search encoder for vectors, and
 * the `model_` keys to the build.
 *
 * The browser needs its own token cap and holds one in `$lib/assist/loader.ts`,
 * hardcoded. That is a second copy of one number and it is a real defect, but
 * it is not this one: nothing on the page reads `assist.max_tokens`, so the
 * copy that ships in the document today is dead weight either way.
 *
 * `assistConfig()` keeps exactly the fields declared here and drops the rest.
 * A keep-list rather than a strip-list, because the two fail in opposite
 * directions: a strip-list has to be extended every time a backend knob lands
 * in the block, and when somebody forgets, the knob ships to every reader in
 * silence. A keep-list forgets the other way - a new browser knob added to
 * `config/appearance.json` and not declared here is dropped - and TypeScript
 * refuses the component that tries to read it. One failure is caught by the
 * compiler; the other is caught by nobody.
 *
 * The five `model_` keys added on 2026-09-10 are the case that keep-list was
 * written for. They are read at BUILD time by `vite.config.ts` and
 * `svelte.config.js`, and one of them is roughly 600 bytes of hex. Declared
 * here they would ride in the prerendered `/archive/` document and its
 * `__data.json` twin, twice, against a page-weight ceiling of 7,553 gzipped
 * bytes - for a value no component reads. Undeclared, they are dropped without
 * anybody having to remember to drop them.
 */
export interface AssistConfig {
	archive_search_months: number;
	similarity_floor: number;
	result_limit: number;
	search_months: number;
	search_min_days: number;
}

/** How wide the page is, and where the reading measure lives.
 *
 * The measure is a property of a text element and never of the shell. Putting
 * it on the shell is the defect behind the 2026-08-28 measurement: one
 * `max-w-2xl` on the root layout gave the whole application a paragraph's
 * width, and the page used 40.6 percent of a 1536px screen.
 */
export interface FrameConfig {
	reading_max_px: number;
	console_max_px: number | null;
	measure_ch: number;
	gutter_min_px: number;
	gutter_max_px: number;
	/** Exactly three, ascending. A breakpoint must earn a structural change. */
	breakpoints_px: [number, number, number];
	/** The three column zones the reading page draws beside its prose, in rem so
	 * every one of them grows with the reader's own font size. Read by
	 * `scripts/build-frame-css.mjs`, not by a component: a column width has to be
	 * right on the first painted frame. */
	zone_mark_rem: number;
	zone_rail_rem: number;
	zone_aside_rem: number;
}

/** What the surface is allowed to draw with. */
export interface ThemeConfig {
	gradient_enabled: boolean;
	elevation_enabled: boolean;
	display_face_enabled: boolean;
	surface_tint_alpha: number;
	/** `--movement-good` and `--movement-bad`, one value per theme. Read by
	 * `scripts/build-frame-css.mjs`, not by a component: a colour that has to be
	 * right on the first painted frame cannot be injected from a layout. */
	movement_good_light: string;
	movement_bad_light: string;
	movement_good_dark: string;
	movement_bad_dark: string;
}

/** How a chart is drawn, and what it does when a pointer reaches it. */
export interface ChartConfig {
	height_px: number;
	/** The width the SERVER draws at. The client re-measures once a script runs. */
	width_px: number;
	hover_readout: boolean;
	/** The widest the readout strip under a plot may be, as a share of that plot. */
	readout_max_share: number;
	palette: 'categorical' | 'sequential' | 'spectral' | 'piyg';
	tick_density: number;
	sparkline_height_px: number;
	number_format: NumberFormatConfig;
	/** Console-only fallback; mounted charts use computed CSS-pixel metrics. */
	label_style?: import('../console/console-style').ConsoleType;
}

/** Bounded geometry for browser-drawn story charts, separate from console sizing. */
export interface StoryChartGeometryConfig {
	row_height_px: number;
	row_padding_share: number;
	bar_height_share: number;
	axis_band_px: number;
	axis_line_width_px: number;
	axis_label_offset_px: number;
	mark_outline_width_px: number;
	value_gutter_share: number;
	value_gap_px: number;
	bar_corner_radius_px: number;
	dot_radius_px: number;
	dot_category_label_share: number;
	slope_header_band_px: number;
	slope_footer_band_px: number;
	slope_min_height_px: number;
	slope_column_share: number;
	slope_line_width_px: number;
	slope_highlight_line_width_px: number;
	line_min_height_px: number;
	line_axis_margin_left_px: number;
	line_axis_margin_top_px: number;
	line_width_px: number;
	scatter_height_px: number;
	scatter_margin_left_px: number;
	scatter_margin_right_px: number;
	scatter_margin_top_px: number;
	scatter_margin_bottom_px: number;
	bubble_max_radius_share: number;
	line_series_dash_arrays: readonly string[];
}

export interface IconsConfig {
	size_px: number;
	stroke_px: number;
	tint_mode: 'semantic' | 'mono';
	topic_icons_enabled: boolean;
}

export interface MotionConfig {
	enabled: boolean;
	duration_fast_ms: number;
	duration_base_ms: number;
}

const DEFAULTS: UiConfig = {
	sections: ['notice', 'topics', 'leads', 'items'],
	theme_default: 'dark',
	visual_side: 'trailing',
	source_mark: true,
	draw_same_story: true,
	show_filter: true,
	filter_min_chars: 2,
	filter_settle_ms: 120,
	topic_pills_max: 5,
	pill_move_min: 2,
	desk_thin_max: 12,
	payload_slow_ms: 1200,
	repo_url: 'https://github.com/miztiik/yen-idhazh',
	site_title: 'yen-idhazh',
	tagline: 'Daily news summaries, with links to their sources.',
	read_mark_days: 14,
	archive_page_size: 25,
	story_board: {
		just_in_hours: 3,
		unfolding_hours: 3,
		growing_newsrooms: 2,
		fresh_hours: 6,
		fresh_newsrooms: 3,
		developing_newsrooms: 3,
		developing_max: 10,
		developing_folded_shown: 3,
		chart_slot_hours: 3,
		chart_column_max: 8,
		timeline_rows_first: 3,
		earlier_max: 5
	},
	number_format: NUMBER_FORMAT_DEFAULTS,
	story_chart_geometry: {
		row_height_px: 44,
		row_padding_share: 0.16,
		bar_height_share: 0.42,
		axis_band_px: 26,
		axis_line_width_px: 1,
		axis_label_offset_px: 16,
		mark_outline_width_px: 1,
		value_gutter_share: 0.16,
		value_gap_px: 8,
		bar_corner_radius_px: 3,
		dot_radius_px: 4,
		dot_category_label_share: 0.22,
		slope_header_band_px: 32,
		slope_footer_band_px: 28,
		slope_min_height_px: 128,
		slope_column_share: 0.3,
		slope_line_width_px: 2,
		slope_highlight_line_width_px: 3,
		line_min_height_px: 176,
		line_axis_margin_left_px: 48,
		line_axis_margin_top_px: 24,
		line_width_px: 2,
		scatter_height_px: 220,
		scatter_margin_left_px: 56,
		scatter_margin_right_px: 24,
		scatter_margin_top_px: 32,
		scatter_margin_bottom_px: 48,
		bubble_max_radius_share: 0.25,
		line_series_dash_arrays: [
			'none',
			'8 4',
			'2 3',
			'8 2 2 2',
			'1 3',
			'12 3',
			'4 2 1 2',
			'3 1 1 1'
		]
	}
};

const RUN_DEFAULTS: RunConfig = {
	success_floor_pct: 70
};
const VISUALS_DEFAULTS: VisualsConfig = {
	min_chart_points: 3,
	number_format: NUMBER_FORMAT_DEFAULTS
};
// `Recipe.policy.floor_min`'s committed default, for a checkout with no config file.
const SAME_STORY_FLOOR = 0.85;
const RETENTION_DEFAULTS: RetentionConfig = { site_budget_mb: 800 };
// The same three values `ObservabilityConfig` declares in the contract, so a
// checkout with no config file prices a run at the documented starting rate
// rather than at nothing (section 1a).
const OBSERVABILITY_DEFAULTS: ObservabilityConfig = {
	cost_currency: 'USD',
	cost_input_per_million: 0.2,
	cost_output_per_million: 0.6,
	evaluation_enabled: true,
	host_fingerprint: true,
	host_fingerprint_bandwidth_cache_multiple: 2,
	memory_profiling_enabled: true,
	sample_rate: 1
};
export const COLLECT_DEFAULTS: CollectConfig = { availability_strikes_before_rest: 5 };
const EVALUATION_DEFAULTS: EvaluationConfig = { band_high_min: 0.8, band_medium_min: 0.5 };
export const CONSOLE_DEFAULTS: ConsoleConfig = {
	default_window_days: 14,
	window_presets: [1, 7, 14, 30, 90],
	today_anchor: 'right',
	show_panel_query: true,
	completeness_grace_days: 1,
	min_window_days: 1,
	max_window_days: 366,
	min_attempts_for_rate: 5,
	faithfulness_axis_step: 5,
	faithfulness_axis_floor_max: 75,
	chart_height: 220,
	tile_min_px: 6,
	chart_width: 760,
	shimmer_after_ms: 400,
	failure_list_max: 25,
	source_rows: 10,
	feed_rows: 10,
	timeline_bars: 120,
	chart_rule_days: 14,
	chart_minutes_target: 6,
	chart_coverage_pct: 5,
	fleet_min_rows: 160,
	fleet_top_kinds: 4,
	fleet_dot_max_px: 8,
	bandwidth_min_kinds: 3,
	machine_colour_stops: 5,
	machine_colour_floor_share: 0.4,
	absent_hatch_degrees: 45,
	processor_lost_pct_marked: 1.0,
	processor_lost_pct_named: 10.0,
	model_disk_reads_marked: 1,
	model_disk_reads_named: 1,
	context_high_percentile: 99.0,
	context_cut_off_reason: 'length'
};
const EXPLORER_DEFAULTS: ExplorerConfig = {
	chrome: 'workbench',
	row_page: 50,
	max_rows: 1000,
	max_fetch_bytes: 67108864,
	max_files: 128,
	query_max_chars: 6855,
	link_max_bytes: 8192,
	reach_days: 365,
	chart_min_rows: 3,
	rank_max: 30,
	saved_max: 20,
	history_max: 10,
	save_name_max_chars: 40,
	series_floor_share: 0.05,
	readout_lines: [4, 3, 4, 3],
	role_slots_per_line: [1, 2, 3, 4],
	chart_note_lines: [2, 2, 1, 1],
	notice_ms: 6000,
	editor_lines_shown: [8, 4],
	strip_shown: [0, 6],
	cell_max_ch: 40,
	bar_spread_share: 0.5,
	counter_from_share: 0.9,
	examples: [
		{
			id: "throughput-by-machine",
			title: "Prompt throughput by machine kind",
			ledgers: ["host-fingerprint", "task-performance"],
			days: 14,
			sql: `WITH hosts AS (
  SELECT * FROM "host-fingerprint"
  UNION ALL BY NAME
  SELECT NULL::BIGINT AS server_prompt_tokens, NULL::DOUBLE AS server_prompt_seconds WHERE FALSE
), serving AS (
  SELECT host_unit_id, run_id, attempt, count(*) AS observations,
         max("llamacpp:prompt_tokens_total") AS tokens, max("llamacpp:prompt_seconds_total") AS seconds
  FROM "task-performance"
  WHERE pipeline_name = 'digest' AND task_name = 'serve-summarizer'
    AND task_kind = 'model-serving' AND host_unit_id IS NOT NULL
  GROUP BY host_unit_id, run_id, attempt
), paired AS (
  SELECT h.cpu_model,
    CASE WHEN s.observations = 1 THEN s.tokens
         WHEN s.observations IS NULL AND h.version >= '2026-09-19' THEN h.server_prompt_tokens END AS tokens,
    CASE WHEN s.observations = 1 THEN s.seconds
         WHEN s.observations IS NULL AND h.version >= '2026-09-19' THEN h.server_prompt_seconds END AS seconds
  FROM hosts h LEFT JOIN serving s
    ON h.unit_id = s.host_unit_id AND h.run_id = s.run_id AND h.attempt = s.attempt
)
SELECT cpu_model, sum(tokens) / sum(seconds) AS prompt_tokens_per_second, count(*) AS jobs
FROM paired WHERE tokens >= 0 AND isfinite(seconds) AND seconds > 0
GROUP BY cpu_model ORDER BY prompt_tokens_per_second DESC`
		},
		{
			id: "feeds-gone-quiet",
			title: "Feeds with no good fetch in the span",
			ledgers: ["feed-health"],
			days: 14,
			sql: "SELECT feed_id, count(*) AS checks, max(CAST(checked_at AS TIMESTAMP)) AS latest_recorded_lower_bound_utc FROM \"feed-health\" GROUP BY feed_id HAVING count(*) FILTER (WHERE outcome = 'ok') = 0 ORDER BY checks DESC"
		},
		{
			id: "why-items-failed",
			title: "What failed to summarize, and why",
			ledgers: ["item-health"],
			days: 14,
			sql: "SELECT stage, code, count(*) AS items FROM \"item-health\" WHERE outcome = 'failed' GROUP BY stage, code ORDER BY items DESC"
		},
		{
			id: "scored-per-day",
			title: "Summaries scored, day by day",
			ledgers: ["summary-quality-evals"],
			days: 14,
			sql: "SELECT date, count(*) AS scored FROM \"summary-quality-evals\" GROUP BY date ORDER BY date"
		}
	]
};

const ASSIST_DEFAULTS: AssistConfig = {
	archive_search_months: -1,
	similarity_floor: 0.35,
	result_limit: 10,
	search_months: 1,
	search_min_days: 7
};
const FRAME_DEFAULTS: FrameConfig = {
	reading_max_px: 1280,
	console_max_px: null,
	measure_ch: 68,
	gutter_min_px: 16,
	gutter_max_px: 32,
	breakpoints_px: [640, 1024, 1400],
	zone_mark_rem: 1.75,
	zone_rail_rem: 14,
	zone_aside_rem: 18
};
const THEME_DEFAULTS: ThemeConfig = {
	gradient_enabled: true,
	elevation_enabled: true,
	display_face_enabled: true,
	surface_tint_alpha: 0.07,
	movement_good_light: '#2f6f5e',
	movement_bad_light: '#96453a',
	movement_good_dark: '#7fc9ae',
	movement_bad_dark: '#e3a396'
};
const CHART_DEFAULTS: ChartConfig = {
	height_px: 220,
	width_px: 760,
	hover_readout: true,
	readout_max_share: 1,
	palette: 'categorical',
	tick_density: 6,
	sparkline_height_px: 36,
	number_format: NUMBER_FORMAT_DEFAULTS
};
const ICONS_DEFAULTS: IconsConfig = {
	size_px: 16,
	stroke_px: 1.5,
	tint_mode: 'semantic',
	topic_icons_enabled: true
};
const MOTION_DEFAULTS: MotionConfig = {
	enabled: true,
	duration_fast_ms: 120,
	duration_base_ms: 200
};

interface RawConfig {
	ui?: DigestBlock;
	run?: Partial<RunConfig>;
	retention?: Partial<RetentionConfig>;
	collect?: Partial<CollectConfig>;
	console?: ConsoleBlock;
	assist?: Partial<AssistConfig>;
	evaluation?: Partial<EvaluationConfig>;
	observability?: Partial<ObservabilityConfig>;
	visuals?: Partial<Omit<VisualsConfig, 'number_format'>> & {
		number_format?: Partial<NumberFormatConfig>;
	};
	/** The ledger settings the site reads. */
	ledger?: LedgerBlock;
}

/** Keys the `digest` block carries that no page reads.
 *
 * Whatever `uiConfig()` returns is inlined into every prerendered document, so
 * a number no component opens would ride to every reader on every page for
 * ever. `shell_seed_items` is read by the build alone, and so is
 * `archive_recent_days` - the archive's day list is decided in its `load` and
 * the page draws what it is handed. `archive_window_days` is the span the
 * archive's window control opens on, read the same way in the archive's `load`
 * so it never rides to a page that has no such control. The
 * leading-block
 * knobs are read by the pipeline, which decides the block at assemble and
 * publishes the answer on the day - the page draws what it is handed and
 * re-decides nothing. The `offline_` knobs are read by
 * `scripts/build-worker-switch.mjs`, which bakes them into the service worker
 * and into the file that retires it.
 * `items_per_topic` is retired and read by nothing at all.
 */
const BUILD_ONLY_KEYS = [
	'shell_seed_items',
	'archive_recent_days',
	'archive_window_days',
	'archive_top_viewports',
	'items_per_topic',
	'leading_stories',
	'leading_per_desk',
	'leading_min',
	'lead_cluster_floor',
	'lead_max_yesterday',
	'lead_reach_weight',
	'lead_today_weight',
	'lead_freshness_weight',
	'lead_article_weight',
	'lead_watched_weight',
	'lead_full_newsrooms',
	'lead_multi_outlet_floor',
	'lead_cluster_min_summary_words',
	'offline_version',
	'offline_retired_through',
	'offline_days_kept',
	'offline_bytes_kept',
	'offline_isolate_pages'
] as const;

/** The `digest` block: everything `UiConfig` holds, plus the knobs
 * `uiConfig()` deliberately leaves out of what it hands a browser. */
type DigestBlock = Partial<UiConfig> &
	Partial<Record<Exclude<(typeof BUILD_ONLY_KEYS)[number], 'offline_isolate_pages'>, number>> & {
		offline_isolate_pages?: boolean;
	};

/** Shared console and explorer knobs. `consoleConfig()` keeps only its declared fields. */
type ConsoleBlock = Partial<ConsoleConfig> & Partial<Record<`explorer_${string}`, any>>;
type LedgerBlock = {
	engine_extension_repository?: string;
	archive_base_url?: string;
	live_base_url?: string;
	live_max_tail_days?: number;
};

interface RawAppearance {
	digest?: DigestBlock;
	console?: ConsoleBlock;
	console_style?: ConsoleStyleInput;
	assist?: Partial<AssistConfig>;
	frame?: Partial<FrameConfig>;
	theme?: Partial<ThemeConfig>;
	chart?: Partial<ChartConfig> & {
		story_geometry?: Partial<StoryChartGeometryConfig>;
	};
	story_comparison_colors?: StoryComparisonColors;
	reader_palette?: ReaderPaletteInput;
	icons?: Partial<IconsConfig>;
	motion?: Partial<MotionConfig>;
}

function readJson<T>(...segments: string[]): T | null {
	const path = join(REPO_ROOT, ...segments);
	if (!existsSync(path)) return null;
	return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Freeze a parsed file whole, not just its top level.
 *
 * A block the merge hands out by reference - `frame.breakpoints_px`,
 * `digest.sections` - is now the same object on every call. A caller that
 * sorted or pushed in place would move a knob for every later reader on the
 * same build, and nothing on the page would look wrong. Freezing turns that
 * into a throw at the line that does it.
 */
function frozen<T>(value: T): T {
	if (value !== null && typeof value === 'object') {
		for (const held of Object.values(value as Record<string, unknown>)) frozen(held);
		Object.freeze(value);
	}
	return value;
}

/** Read, parse and freeze one config file the first time it is asked for.
 *
 * A build reads a file nothing rewrites while it runs, so parsing it again for
 * every accessor buys an answer already held: `config/idhazh.json` is opened by
 * ten accessors and every route's `load` asks one of them something.
 *
 * What that costs, stated rather than hidden: the parse is held for the life of
 * the process, so a config file edited part-way through a build is not seen by
 * the rest of it. That is the same rule the build already runs under - a source
 * edit during compilation cannot certify the output either.
 */
function once<T extends object>(...segments: string[]): () => T {
	let held: T | undefined;
	return () => {
		if (held === undefined) held = frozen(readJson<T>(...segments) ?? ({} as T));
		return held;
	};
}

/** The pipeline file, or nothing. A fresh clone runs on the defaults (section 1a). */
const raw = once<RawConfig>('config', 'idhazh.json');

/** The appearance file, or nothing.
 *
 * Absent on a checkout taken before 2026-08-29, which is exactly the case the
 * fallback below exists for.
 */
const appearance = once<RawAppearance>('config', 'appearance.json');

let browserSpeech: BrowserSpeechConfig | null | undefined;

/** The browser-only speech lab, or null when a checkout has not enabled it. */
export function browserSpeechConfig(): BrowserSpeechConfig | null {
	if (browserSpeech === undefined) {
		const rawConfig = readJson<unknown>('config', 'synthesize-speech', 'browser.json');
		browserSpeech = rawConfig === null
			? null
			: frozen(BrowserSpeechConfigSchema.parse(rawConfig));
	}
	return browserSpeech;
}

/** Three layers, most specific last: defaults, the legacy block, the new file.
 *
 * The legacy block sits in the middle rather than being ignored, so a knob a
 * migrated file does not mention still resolves to whatever `idhazh.json` said
 * rather than snapping back to a default nobody chose. That is the whole of the
 * read-side migration (CLAUDE.md section 10), and it is exported so a test can
 * drive it in both directions without touching the disk.
 */
export function mergeLayers<T extends object>(
	defaults: T,
	legacy: Partial<T> | undefined,
	current: Partial<T> | undefined
): T {
	return { ...defaults, ...(legacy ?? {}), ...(current ?? {}) };
}

export function numberFormatConfig(): NumberFormatConfig {
	return { ...NUMBER_FORMAT_DEFAULTS, ...(raw().visuals?.number_format ?? {}) };
}

export function uiConfig(): ReaderUiConfig {
	const ui = mergeLayers(DEFAULTS, raw().ui, appearance().digest) as DigestBlock;
	// These share the block and must not ride along - see BUILD_ONLY_KEYS.
	for (const key of BUILD_ONLY_KEYS) delete ui[key];
	const chat = readJson<{ browser?: { enabled?: boolean; name?: string } }>('config', 'curious-chat', 'settings.json')?.browser;
	return {
		...ui as UiConfig,
		// Merged key by key, so a block naming one knob keeps the defaults of the rest.
		story_board: mergeLayers(DEFAULTS.story_board, raw().ui?.story_board, appearance().digest?.story_board),
		number_format: numberFormatConfig(),
		story_chart_geometry: storyChartGeometryConfig(),
		chart_tick_density: chartConfig().tick_density,
		chat_name: (chat?.enabled === true && chat.name) || null
	};
}

export function storyChartGeometryConfig(): StoryChartGeometryConfig {
	return {
		...DEFAULTS.story_chart_geometry,
		...(appearance().chart?.story_geometry ?? {})
	};
}

/** How many of a day's stories a prerendered document carries.
 *
 * Read on its own rather than through `uiConfig()`, because it is the one knob
 * in the `digest` block no browser reads: whatever `uiConfig()` returns is
 * inlined into every prerendered document, so a build-only number put there
 * would ride to every reader on every page for ever.
 *
 * The fallback applies when neither config file names a seed size.
 */
const SHELL_SEED_ITEMS = 15;

export function shellSeedItems(): number {
	if (process.env.CANARY_BUILD === '1') {
		const value = readJson<{ shell_seed_items?: unknown }>('config', 'canary.json')?.shell_seed_items;
		if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
			throw new Error('config/canary.json shell_seed_items must be a positive integer.');
		}
		return value;
	}
	return appearance().digest?.shell_seed_items ?? raw().ui?.shell_seed_items ?? SHELL_SEED_ITEMS;
}

/** How many stories the day's leading block draws.
 *
 * Read on its own for the same reason `shell_seed_items` is: the pipeline
 * decides the block and publishes the answer on the day. The Summaries console
 * reads it so its Top stories target line reads config instead of a literal.
 *
 * The fallback is the same number the config rules assume for an absent
 * `leading_stories`, and `frontend/tests/contract-copies.spec.ts` fails if the
 * two copies drift.
 */
const LEADING_STORIES = 5;

export function leadingStories(): number {
	return appearance().digest?.leading_stories ?? raw().ui?.leading_stories ?? LEADING_STORIES;
}

/** The fewest leads worth drawing the Top stories block for.
 *
 * The fallback matches what the config rules assume for an absent `leading_min`,
 * held in step by `frontend/tests/contract-copies.spec.ts`. Passed to the
 * Summaries console so the Top stories threshold line reads config instead of a
 * literal.
 */
const LEADING_MIN = 3;

export function leadingMin(): number {
	return appearance().digest?.leading_min ?? raw().ui?.leading_min ?? LEADING_MIN;
}

/** How many days back the archive's browse list opens on.
 *
 * The initial story list, not the submitted semantic search scope. Only the
 * archive's load reads it; other routes do not carry the value.
 *
 * The fallback is the same number `UiConfig.archive_window_days` defaults to,
 * and the contract refuses a value that is not one of `console.window_presets`.
 */
const ARCHIVE_WINDOW_DAYS = 30;

export function archiveWindowDays(): number {
	return (
		appearance().digest?.archive_window_days ??
		raw().ui?.archive_window_days ??
		ARCHIVE_WINDOW_DAYS
	);
}

/** Viewport heights scrolled before the archive offers its Top control. */
const ARCHIVE_TOP_VIEWPORTS = 1;

export function archiveTopViewports(): number {
	return (
		appearance().digest?.archive_top_viewports ??
		raw().ui?.archive_top_viewports ??
		ARCHIVE_TOP_VIEWPORTS
	);
}

export function runConfig(): RunConfig {
	return { ...RUN_DEFAULTS, ...(raw().run ?? {}) };
}

interface RawClusterSettings {
	recipe_file?: string;
}

interface RawClusterRecipe {
	policy?: {
		floor_min?: number;
	};
}

const clusterSettings = once<RawClusterSettings>('config', 'cluster-stories', 'settings.json');

/** The current clustering merge floor from the selected cluster recipe, shown beside Judge references. */
export function committedFloor(): number {
	const recipeFile = clusterSettings().recipe_file;
	if (typeof recipeFile !== 'string' || !recipeFile.startsWith('config/')) {
		return SAME_STORY_FLOOR;
	}
	const segments = recipeFile.split('/');
	if (
		segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\\'))
	) {
		throw new Error('config/cluster-stories/settings.json recipe_file contains an invalid path.');
	}
	const floor = readJson<RawClusterRecipe>(...segments)?.policy?.floor_min;
	if (floor === undefined) return SAME_STORY_FLOOR;
	if (typeof floor !== 'number' || !Number.isFinite(floor) || floor < 0 || floor > 1) {
		throw new Error(`${recipeFile} policy.floor_min must be a number from 0 to 1.`);
	}
	return floor;
}

/** The visual planner's floor, and only that.
 *
 * One knob rather than the whole `visuals` block, because whatever this returns
 * is inlined into the prerendered console: `min_chart_points` is the only
 * visuals value a panel prints, and it prints it because a threshold stated in
 * prose and set in config drifts apart the first time the config moves.
 */
export function visualsConfig(): VisualsConfig {
	return {
		min_chart_points: raw().visuals?.min_chart_points ?? VISUALS_DEFAULTS.min_chart_points,
		number_format: numberFormatConfig()
	};
}

/** Where the query engine downloads its add-ons; `''` leaves the engine's built-in address.
 *  The page's `connect-src` reads the same key in `asset-base.js`, so one edit moves both. */
export function engineExtensionRepository(): string {
	const value = raw().ledger?.engine_extension_repository;
	return typeof value === 'string' ? value : '';
}

/** Where Data explorer reads packed ledgers older than this site carries; empty means site only. */
export function ledgerArchiveBaseUrl(): string {
	const value = raw().ledger?.archive_base_url;
	return typeof value === 'string' ? value : '';
}

/** Where Data explorer reads uncompacted live telemetry snapshots; empty disables live reads. */
export function ledgerLiveBaseUrl(): string {
	const value = raw().ledger?.live_base_url;
	return typeof value === 'string' ? value : '';
}

/** Existing LedgerConfig default and bounds, applied to the browser's archive bridge. */
export function ledgerLiveMaxTailDays(): number {
	const configured = raw().ledger?.live_max_tail_days;
	const days = configured === undefined ? 7 : configured;
	if (!Number.isSafeInteger(days) || days < 1 || days > 31) {
		throw new Error('ledger.live_max_tail_days must be a whole number from 1 to 31.');
	}
	return days;
}

export function retentionConfig(): RetentionConfig {
	return { ...RETENTION_DEFAULTS, ...(raw().retention ?? {}) };
}

export function observabilityConfig(): ObservabilityConfig {
	return { ...OBSERVABILITY_DEFAULTS, ...(raw().observability ?? {}) };
}

export function collectConfig(): CollectConfig {
	return { ...COLLECT_DEFAULTS, ...(raw().collect ?? {}) };
}

/** The two band thresholds, and only those.
 *
 * One knob pair rather than the whole `evaluation` block, for the reason
 * `visualsConfig()` takes one knob: whatever this returns is inlined into the
 * prerendered console, and these two are the only values in the block a panel
 * draws.
 */
export function evaluationConfig(): EvaluationConfig {
	return { ...EVALUATION_DEFAULTS, ...(raw().evaluation ?? {}) };
}

export function consoleConfig(): ConsoleConfig {
	const merged = mergeLayers(CONSOLE_DEFAULTS, raw().console, appearance().console);
	// Whatever this returns is inlined into all five prerendered console
	// documents, so it keeps the declared interface and nothing else.
	// `CONSOLE_DEFAULTS` names every field of the interface, so there is no
	// second list here to forget to update.
	const kept = {} as Record<keyof ConsoleConfig, unknown>;
	for (const key of Object.keys(CONSOLE_DEFAULTS) as (keyof ConsoleConfig)[]) {
		kept[key] = merged[key];
	}
	return kept as ConsoleConfig;
}

export function explorerConfig(): ExplorerConfig {
	const consoleBlock = mergeLayers(CONSOLE_DEFAULTS, raw().console, appearance().console) as ConsoleBlock;
	return {
		...EXPLORER_DEFAULTS,
		row_page: consoleBlock.explorer_row_page ?? EXPLORER_DEFAULTS.row_page,
		max_rows: consoleBlock.explorer_max_rows ?? EXPLORER_DEFAULTS.max_rows,
		max_fetch_bytes: consoleBlock.explorer_max_fetch_bytes ?? EXPLORER_DEFAULTS.max_fetch_bytes,
		max_files: consoleBlock.explorer_max_files ?? EXPLORER_DEFAULTS.max_files,
		query_max_chars: consoleBlock.explorer_query_max_chars ?? EXPLORER_DEFAULTS.query_max_chars,
		link_max_bytes: consoleBlock.explorer_link_max_bytes ?? EXPLORER_DEFAULTS.link_max_bytes,
		reach_days: consoleBlock.explorer_reach_days ?? EXPLORER_DEFAULTS.reach_days,
		chart_min_rows: consoleBlock.explorer_chart_min_rows ?? EXPLORER_DEFAULTS.chart_min_rows,
		rank_max: consoleBlock.explorer_rank_max ?? EXPLORER_DEFAULTS.rank_max,
		saved_max: consoleBlock.explorer_saved_max ?? EXPLORER_DEFAULTS.saved_max,
		history_max: consoleBlock.explorer_history_max ?? EXPLORER_DEFAULTS.history_max,
		save_name_max_chars: consoleBlock.explorer_save_name_max_chars ?? EXPLORER_DEFAULTS.save_name_max_chars,
		series_floor_share: consoleBlock.explorer_series_floor_share ?? EXPLORER_DEFAULTS.series_floor_share,
		chrome: consoleBlock.explorer_chrome === 'console' ? 'console' : EXPLORER_DEFAULTS.chrome,
		readout_lines: (consoleBlock.explorer_readout_lines ?? EXPLORER_DEFAULTS.readout_lines) as [number, number, number, number],
		role_slots_per_line: (consoleBlock.explorer_role_slots_per_line ?? EXPLORER_DEFAULTS.role_slots_per_line) as [number, number, number, number],
		chart_note_lines: (consoleBlock.explorer_chart_note_lines ?? EXPLORER_DEFAULTS.chart_note_lines) as [number, number, number, number],
		notice_ms: consoleBlock.explorer_notice_ms ?? EXPLORER_DEFAULTS.notice_ms,
		editor_lines_shown: (consoleBlock.explorer_editor_lines_shown ?? EXPLORER_DEFAULTS.editor_lines_shown) as [number, number],
		strip_shown: (consoleBlock.explorer_strip_shown ?? EXPLORER_DEFAULTS.strip_shown) as [number, number],
		cell_max_ch: consoleBlock.explorer_cell_max_ch ?? EXPLORER_DEFAULTS.cell_max_ch,
		bar_spread_share: consoleBlock.explorer_bar_spread_share ?? EXPLORER_DEFAULTS.bar_spread_share,
		counter_from_share: consoleBlock.explorer_counter_from_share ?? EXPLORER_DEFAULTS.counter_from_share,
		examples: consoleBlock.explorer_examples ?? EXPLORER_DEFAULTS.examples
	};
}

/** Thinkle's committed settings, checked as the producer checks them. */
export function thinkleSettings(): ThinkleSettings {
	return ThinkleSettingsSchema.parse(readJson('config', 'thinkle', 'settings.json'));
}

/** The named console files, validated before Vite defines the browser value. */
export function routeConsoles(): RouteConsoles {
	const files: Record<string, unknown> = {};
	for (const route of consoleDestinationIds) {
		const file = `config/console/${route}.json`;
		try {
			files[route] = JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'console', `${route}.json`), 'utf-8'));
		} catch (error) {
			throw new Error(`${file} is missing or invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return routeConsolesFrom(files);
}

export function assistConfig(): AssistConfig {
	const merged = mergeLayers(ASSIST_DEFAULTS, raw().assist, appearance().assist);
	// The declared interface IS the list - see the note on AssistConfig for why
	// this keeps rather than strips. `ASSIST_DEFAULTS` names every field of it,
	// so there is no second list here to forget to update.
	const kept = {} as AssistConfig;
	for (const key of Object.keys(ASSIST_DEFAULTS) as (keyof AssistConfig)[]) {
		kept[key] = merged[key];
	}
	return kept;
}

export function frameConfig(): FrameConfig {
	return { ...FRAME_DEFAULTS, ...(appearance().frame ?? {}) };
}

export function themeConfig(): ThemeConfig {
	return { ...THEME_DEFAULTS, ...(appearance().theme ?? {}) };
}

export function consoleStyleConfig() {
	return resolveConsoleStyle(appearance().console_style);
}

export function chartConfig(): ChartConfig {
	const chart = { ...(appearance().chart ?? {}) };
	delete chart.story_geometry;
	return {
		...CHART_DEFAULTS, ...chart, number_format: numberFormatConfig(),
		label_style: consoleStyleConfig().typography.small
	};
}

export function iconsConfig(): IconsConfig {
	return { ...ICONS_DEFAULTS, ...(appearance().icons ?? {}) };
}

export function motionConfig(): MotionConfig {
	return { ...MOTION_DEFAULTS, ...(appearance().motion ?? {}) };
}

export function storyComparisonColorsConfig(): StoryComparisonColors | undefined {
	return appearance().story_comparison_colors;
}

export function readerPaletteConfig(): ReaderPaletteInput | undefined {
	return appearance().reader_palette;
}

/** The feeds whose publisher runs more than one, so two of them count as one newsroom. */
export function feedNewsrooms(): Record<string, string> {
	type Feed = { id: string; publisher_id?: string | null };
	const catalog = readJson<{ feeds?: Feed[]; retired?: Feed[] }>('config', 'sources.json');
	const feeds = [...(catalog?.feeds ?? []), ...(catalog?.retired ?? [])];
	const count = new Map<string, number>();
	for (const feed of feeds) {
		if (feed.publisher_id) count.set(feed.publisher_id, (count.get(feed.publisher_id) ?? 0) + 1);
	}
	return Object.fromEntries(
		feeds.flatMap((feed) =>
			feed.publisher_id && count.get(feed.publisher_id)! > 1 ? [[feed.id, feed.publisher_id]] : []
		)
	);
}

/** Each curated publisher's display name by its stable ID. */
export function publisherNames(): Record<string, string> {
	const catalog = readJson<{ publishers?: { id: string; display_name: string }[] }>('config', 'sources.json');
	return Object.fromEntries((catalog?.publishers ?? []).map(({ id, display_name }) => [id, display_name]));
}

export interface ReaderPaletteCounts {
	stancePairs: number;
	labelTones: number;
	sourceSwatches: number;
}

const READER_PALETTE_COUNT_DEFAULTS: ReaderPaletteCounts = {
	stancePairs: 5,
	labelTones: 8,
	sourceSwatches: 12
};

export function readerPaletteCounts(): ReaderPaletteCounts {
	const dark = appearance().reader_palette?.dark;
	return {
		stancePairs: dark?.stance_pairs?.length ?? READER_PALETTE_COUNT_DEFAULTS.stancePairs,
		labelTones: dark?.label_ramp?.count ?? READER_PALETTE_COUNT_DEFAULTS.labelTones,
		sourceSwatches: dark?.source_ramp?.count ?? READER_PALETTE_COUNT_DEFAULTS.sourceSwatches
	};
}

export interface OperationsCorpusConfig {
	readonly capacity_rows: number;
	readonly residence_days: number | null;
	/** Places old articles may leave empty; 0 means only a replacement removes one. */
	readonly headroom_rows: number;
	readonly schedule_slots_utc_min: readonly number[];
}

/** Parse daily UTC cron slots (`MM HH * * *`) from the Content refresh workflow. */
export function parseDailyCronMinutes(workflowText: string): number[] {
	const slots = new Set<number>();
	const pattern = /^\s*-\s*cron:\s*['"](\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*['"]/gm;
	for (const match of workflowText.matchAll(pattern)) {
		const minute = Number(match[1]);
		const hour = Number(match[2]);
		if (Number.isInteger(minute) && minute >= 0 && minute < 60 && Number.isInteger(hour) && hour >= 0 && hour < 24) {
			slots.add(hour * 60 + minute);
		}
	}
	return [...slots].sort((a, b) => a - b);
}

/** Configured corpus capacity, rolling residence target, headroom and scheduled UTC harvest slots. */
export function operationsCorpusConfig(): OperationsCorpusConfig {
	const policy = readJson<{ capacity_rows?: unknown; rotation?: { residence_days?: unknown; headroom_rows?: unknown } }>(
		'config', 'corpus-harvester', 'harvest-corpus.json'
	);
	const capacity = typeof policy?.capacity_rows === 'number' && Number.isSafeInteger(policy.capacity_rows) && policy.capacity_rows > 0
		? policy.capacity_rows : 5000;
	const residence = policy?.rotation?.residence_days;
	const residenceDays = typeof residence === 'number' && Number.isFinite(residence) && residence > 0 ? residence : null;
	const headroom = policy?.rotation?.headroom_rows;
	const headroomRows = typeof headroom === 'number' && Number.isSafeInteger(headroom) && headroom > 0 ? headroom : 0;
	const workflowPath = join(REPO_ROOT, '.github', 'workflows', 'digest.yml');
	const slots = existsSync(workflowPath) ? parseDailyCronMinutes(readFileSync(workflowPath, 'utf8')) : [];
	return { capacity_rows: capacity, residence_days: residenceDays, headroom_rows: headroomRows, schedule_slots_utc_min: slots };
}

export interface OperationsGardenerConfig {
	readonly shards: number;
	readonly schedule_slots_utc_min: readonly number[];
	/** The squash of main's history: days between runs and the UTC day it last pushed; null where undeclared. */
	readonly squash: { readonly every_days: number; readonly last_run: string | null } | null;
}

function historySquash(): OperationsGardenerConfig['squash'] {
	const declared = readJson('config', 'gardener', 'squash-main-history.json');
	if (declared === null) return null;
	const { every_days } = HistoryPolicySchema.parse(declared);
	const root = readJson<{ dataset_root?: unknown }>('config', 'corpus-harvester', 'harvest-corpus.json')?.dataset_root;
	const stamp = typeof root === 'string' && CORPUS_DATASET_ROOT_PATTERN.test(root)
		? readJson(root, SQUASH_CHECKPOINT_NAME) : null;
	return { every_days, last_run: stamp === null ? null : MainHistorySquashCheckpointSchema.parse(stamp).last_run };
}

/** Configured Gardener shard count, scheduled daily UTC wake slots and the history squash. */
export function operationsGardenerConfig(): OperationsGardenerConfig {
	const policy = readJson<{ shards?: unknown }>('config', 'gardener', 'config', 'idhazh_gardener.json');
	const shards = typeof policy?.shards === 'number' && Number.isSafeInteger(policy.shards) && policy.shards > 0
		? policy.shards : 5;
	const workflowPath = join(REPO_ROOT, '.github', 'workflows', 'idhazh-gardener.yml');
	const slots = existsSync(workflowPath) ? parseDailyCronMinutes(readFileSync(workflowPath, 'utf8')) : [];
	return { shards, schedule_slots_utc_min: slots, squash: historySquash() };
}

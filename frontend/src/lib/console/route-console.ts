import { consoleDestinationIds, type ConsoleDestinationId } from './console-destinations';
import type { ConsoleConfig } from '../server/config';
import type { MovementPolarity } from '../charts/theme';
import { deviationRulesHold } from '../charts/flag-deviations/find-deviations';
import { checkedTokenDeviationRules, type TokenDeviationRules } from '../data/token-deviation-query';

// Each configured bin adds a row per outcome heatmap, across the visible dates.
const MAX_JUDGE_HEATMAP_BINS = 200;
const DIRECTIONS: readonly string[] = ['lower-is-better', 'higher-is-better', 'no-agreed-direction'] satisfies MovementPolarity[];

export interface ConsolePanelGroup {
	readonly id: string;
	readonly title: string;
	readonly panels: readonly string[];
}

export interface RouteConsole {
	readonly panel_groups: readonly ConsolePanelGroup[];
	readonly judged: readonly string[];
	readonly knobs: Readonly<Record<string, number>>;
	/** Which way is good for each measure a route compares day over day. */
	readonly polarity?: Readonly<Record<string, MovementPolarity>>;
}

export type RouteConsoles = Readonly<Record<ConsoleDestinationId, RouteConsole>>;

export interface ConsoleDefine {
	readonly shared: ConsoleConfig;
	readonly routes: RouteConsoles;
	readonly hover_readout: boolean;
}

export function tokenDeviationRules(knobs: Readonly<Record<string, number>>): TokenDeviationRules {
	return checkedTokenDeviationRules({
		historyRuns: knobs.read_write_history_runs,
		minimumRuns: knobs.read_write_min_prior_runs,
		multiplier: knobs.read_write_stddev_multiplier
	});
}

export function judgeObservationRules(knobs: Readonly<Record<string, number>>) {
	const low = knobs.psi_moderate_min;
	const high = knobs.psi_significant_above;
	const thin = knobs.judge_thin_sample_pairs;
	const at = 'config/console/judgement.json knobs';
	if (!Number.isFinite(low) || !Number.isFinite(high) || !(0 < low && low < high)) {
		throw new Error(`${at} require 0 < psi_moderate_min < psi_significant_above`);
	}
	if (!Number.isSafeInteger(thin) || thin < 1) {
		throw new Error(`${at}.judge_thin_sample_pairs must be a positive whole number`);
	}
	const enabled = knobs.judge_visual_trial_enabled ?? 0;
	const bins = knobs.judge_visual_trial_score_bins;
	const context = knobs.judge_visual_trial_context_share ?? null;
	const drawTailShare = knobs.judge_draw_tail_share ?? null;
	if (enabled !== 0 && enabled !== 1) throw new Error(`${at}.judge_visual_trial_enabled must be 0 or 1`);
	if ((enabled === 1 || bins !== undefined) && (!Number.isSafeInteger(bins) || bins < 1 || bins > MAX_JUDGE_HEATMAP_BINS)) {
		throw new Error(`${at}.judge_visual_trial_score_bins must be a whole number from 1 to ${MAX_JUDGE_HEATMAP_BINS}`);
	}
	if (context !== null && !(context > 0 && context < 1)) {
		throw new Error(`${at}.judge_visual_trial_context_share must be between 0 and 1`);
	}
	if (drawTailShare !== null && !(drawTailShare > 0 && drawTailShare < 1)) {
		throw new Error(`${at}.judge_draw_tail_share must be between 0 and 1`);
	}
	return { low, high, thin, drawTailShare, trialBins: enabled === 1 ? bins : null, trialContextShare: context };
}

function object(value: unknown, path: string): Record<string, unknown> {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`${path} must be an object`);
	}
	return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, expected: readonly string[], path: string,
	optional: readonly string[] = []): void {
	for (const key of expected) {
		if (!Object.hasOwn(value, key)) throw new Error(`${path} names no ${key}`);
	}
	for (const key of Object.keys(value)) {
		if (!expected.includes(key) && !optional.includes(key)) throw new Error(`${path} names unknown ${key}`);
	}
}

function directions(value: unknown, path: string): Record<string, MovementPolarity> {
	const result: Record<string, MovementPolarity> = {};
	for (const [key, direction] of Object.entries(object(value, path))) {
		if (typeof direction !== 'string' || !DIRECTIONS.includes(direction)) {
			throw new Error(`${path}.${key} must be one of ${DIRECTIONS.join(', ')}`);
		}
		Object.defineProperty(result, key, { value: direction, enumerable: true });
	}
	return result;
}

function strings(value: unknown, path: string): string[] {
	if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry.trim())) {
		throw new Error(`${path} must be an array of nonempty panel ids`);
	}
	return [...value];
}

/** Parse authored route files without reading disk or the build-time define. */
export function routeConsolesFrom(files: Readonly<Record<string, unknown>>): RouteConsoles {
	const routes = consoleDestinationIds;
	keys(object(files, 'config/console'), routes, 'config/console');
	const result = {} as Record<ConsoleDestinationId, RouteConsole>;
	const allPanels = new Set<string>();
	for (const route of routes) {
		const path = `config/console/${route}.json`;
		const value = object(files[route], path);
		keys(value, ['panel_groups', 'judged', 'knobs'], path, ['polarity']);
		if (!Array.isArray(value.panel_groups)) throw new Error(`${path} panel_groups must be an array`);
		const groupIds = new Set<string>();
		const panels = new Set<string>();
		const groups: ConsolePanelGroup[] = value.panel_groups.map((entry, index) => {
			const at = `${path} panel_groups[${index}]`;
			const group = object(entry, at);
			keys(group, ['id', 'title', 'panels'], at);
			if (typeof group.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(group.id)) {
				throw new Error(`${at}.id must be a lower-case group id`);
			}
			if (groupIds.has(group.id)) throw new Error(`${at}.id repeats ${group.id}`);
			groupIds.add(group.id);
			if (typeof group.title !== 'string') throw new Error(`${at}.title must be a string`);
			const drawn = strings(group.panels, `${at}.panels`);
			if (!drawn.length) throw new Error(`${at}.panels must name at least one panel`);
			for (const panel of drawn) {
				if (panels.has(panel) || allPanels.has(panel)) {
					throw new Error(`${at}.panels repeats ${panel}`);
				}
				panels.add(panel);
				allPanels.add(panel);
			}
			return { id: group.id, title: group.title, panels: drawn };
		});
		if (groups.some((group) => group.title === '') && groups.some((group) => group.title !== '')) {
			throw new Error(`${path} panel_groups titles only some groups`);
		}
		const judged = strings(value.judged, `${path} judged`);
		const seenJudged = new Set<string>();
		for (const panel of judged) {
			if (!panels.has(panel)) throw new Error(`${path} judged names undrawn ${panel}`);
			if (seenJudged.has(panel)) throw new Error(`${path} judged repeats ${panel}`);
			seenJudged.add(panel);
		}
		const knobs = object(value.knobs, `${path} knobs`);
		const finite: Record<string, number> = {};
		for (const [key, knob] of Object.entries(knobs)) {
			if (typeof knob !== 'number' || !Number.isFinite(knob)) {
				throw new Error(`${path} knobs.${key} must be a finite number`);
			}
			Object.defineProperty(finite, key, { value: knob, enumerable: true });
		}
		if (route === 'machine' && Object.hasOwn(finite, 'memory_plot_limit_gib') &&
			(!Number.isSafeInteger(finite.memory_plot_limit_gib) || finite.memory_plot_limit_gib <= 0)) {
			throw new Error(`${path} knobs.memory_plot_limit_gib must be a positive whole number`);
		}
		if (route === 'machine') {
			for (const [name, limit] of [['serving_processor_limit', 4], ['memory_tightest_shards', 3]] as const) {
				if (Object.hasOwn(finite, name) && (!Number.isSafeInteger(finite[name]) || finite[name] < 1 || finite[name] > limit)) {
					throw new Error(`${path} knobs.${name} must be a whole number from 1 to ${limit}`);
				}
			}
			if (Object.hasOwn(finite, 'memory_room_guide_gib') && finite.memory_room_guide_gib <= 0) {
				throw new Error(`${path} knobs.memory_room_guide_gib must be positive`);
			}
			for (const name of ['panels_per_row', 'line_plot_height_px', 'line_plot_height_phone_px', 'memory_small_process_mib',
				'processor_limit_cores', 'candle_min_slot_px']) {
				if (Object.hasOwn(finite, name) && (!Number.isSafeInteger(finite[name]) || finite[name] < 1)) {
					throw new Error(`${path} knobs.${name} must be a positive whole number`);
				}
			}
		}
		if (route === 'machine' && ['read_write_history_runs', 'read_write_min_prior_runs', 'read_write_stddev_multiplier']
			.some((key) => Object.hasOwn(finite, key))) tokenDeviationRules(finite);
		if (route === 'judgement' && ['judge-coverage', 'judge-cutoff-trend', 'judge-calibration-trend', 'judge-score-ranges', 'pair-score-drift']
			.some((id) => panels.has(id))) judgeObservationRules(finite);
		if (route === 'judgement' && [...panels].some((id) => id.startsWith('topic-'))) {
			for (const name of ['topic_trials_shown', 'topic_table_days', 'topic_trend_height_px', 'topic_band_max_px',
				'topic_thread_height_px', 'topic_square_px']) {
				if (!Number.isSafeInteger(finite[name]) || finite[name] < 1) {
					throw new Error(`${path} knobs.${name} must be a positive whole number`);
				}
			}
		}
		if (route === 'voices' && Object.hasOwn(finite, 'feed_preview_rows') &&
			(!Number.isSafeInteger(finite.feed_preview_rows) || finite.feed_preview_rows < 1)) {
			throw new Error(`${path} knobs.feed_preview_rows must be a positive whole number`);
		}
		// The ledger charts colour each ledger from a five-colour set, so neither list may pass five.
		if (route === 'operations' && [...panels].some((id) => id.startsWith('ledger-') || id === 'gardener-activity')) {
			for (const [name, limit] of [['ledger_behind_after_days', 31], ['ledger_growth_min_bytes', Number.MAX_SAFE_INTEGER],
				['ledger_top_shown', 5], ['ledger_stack_series', 5], ['ledger_deviation_min_changes', 31]] as const) {
				if (!Number.isSafeInteger(finite[name]) || finite[name] < 1 || finite[name] > limit) {
					throw new Error(`${path} knobs.${name} must be a whole number from 1 to ${limit}`);
				}
			}
			if (finite.ledger_deviation_min_changes < 2 || !(finite.ledger_deviation_sd > 0)) {
				throw new Error(`${path} knobs.ledger_deviation_sd must be above 0 and ledger_deviation_min_changes at least 2`);
			}
		}
		// One segment fill per named publisher or section; there are five.
		for (const [panel, knob] of [['top-publishers', 'top_voices'], ['article-sections', 'top_sections']] as const) {
			if (route === 'voices' && panels.has(panel) &&
				(!Number.isSafeInteger(finite[knob]) || finite[knob] < 1 || finite[knob] > 5)) {
				throw new Error(`${path} knobs.${knob} must be a whole number from 1 to 5`);
			}
		}
		if (route === 'voices' && (panels.has('top-publishers') || panels.has('publisher-breadth')) &&
			!(finite.publisher_identified_min_pct > 0 && finite.publisher_identified_min_pct <= 100)) {
			throw new Error(`${path} knobs.publisher_identified_min_pct must be above 0 and at most 100`);
		}
		if (route === 'voices' && panels.has('publisher-breadth') && !deviationRulesHold(
			finite.breadth_history_days, finite.breadth_min_prior_days, finite.breadth_stddev_multiplier)) {
			throw new Error(`${path} knobs need 2 <= breadth_min_prior_days <= breadth_history_days and a positive breadth_stddev_multiplier`);
		}
		if (route === 'voices' && panels.has('article-tags') && (!Number.isSafeInteger(finite.top_tags) || finite.top_tags < 1)) {
			throw new Error(`${path} knobs.top_tags must be a positive whole number`);
		}
		if (route === 'model' && panels.has('summary-input') &&
			(!Number.isSafeInteger(finite.input_cut_example_limit) || finite.input_cut_example_limit < 1 ||
				finite.input_cut_example_limit > 5)) {
			throw new Error(`${path} knobs.input_cut_example_limit must be a whole number from 1 to 5`);
		}
		result[route] = { panel_groups: groups, judged, knobs: finite,
			...(value.polarity === undefined ? {} : { polarity: directions(value.polarity, `${path} polarity`) }) };
	}
	return result;
}

export function routeConsole(route: ConsoleDestinationId): RouteConsole {
	return __CONSOLE__.routes[route];
}

export function consoleKnobs(): ConsoleConfig {
	return __CONSOLE__.shared;
}

export function consoleHoverReadout(): boolean {
	return __CONSOLE__.hover_readout;
}

function named<K extends string, V>(route: ConsoleDestinationId, section: string,
	table: Readonly<Record<string, V>>, wanted: readonly K[]): Readonly<Record<K, V>> {
	const result = {} as Record<K, V>;
	for (const key of wanted) {
		if (!Object.hasOwn(table, key)) throw new Error(`config/console/${route}.json names no ${section}.${key}`);
		Object.defineProperty(result, key, { value: table[key], enumerable: true });
	}
	return result;
}

export function routeKnobs<K extends string>(route: ConsoleDestinationId, wanted: readonly K[]): Readonly<Record<K, number>> {
	return named(route, 'knobs', routeConsole(route).knobs, wanted);
}

export function routePolarity<K extends string>(route: ConsoleDestinationId,
	wanted: readonly K[]): Readonly<Record<K, MovementPolarity>> {
	return named(route, 'polarity', routeConsole(route).polarity ?? {}, wanted);
}

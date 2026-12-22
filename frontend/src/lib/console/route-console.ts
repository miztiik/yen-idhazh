import { consoleDestinationIds, type ConsoleDestinationId } from './console-destinations';
import type { ConsoleConfig } from '../server/config';
import { checkedTokenDeviationRules, type TokenDeviationRules } from '../data/token-deviation-query';

// Each configured bin adds a row per outcome heatmap, across the visible dates.
const MAX_JUDGE_HEATMAP_BINS = 200;

export interface ConsolePanelGroup {
	readonly id: string;
	readonly title: string;
	readonly panels: readonly string[];
}

export interface RouteConsole {
	readonly panel_groups: readonly ConsolePanelGroup[];
	readonly judged: readonly string[];
	readonly knobs: Readonly<Record<string, number>>;
}

export type RouteConsoles = Readonly<Record<ConsoleDestinationId, RouteConsole>>;

export interface ConsoleDefine {
	readonly shared: ConsoleConfig;
	readonly routes: RouteConsoles;
	readonly hover_readout: boolean;
}

export type ReadWriteMetric = 'total' | 'median';

/** Project the existing numeric route knob onto the token chart's named modes. */
export function readWriteMetricDefault(value: number): ReadWriteMetric {
	if (value === 0) return 'total';
	if (value === 1) return 'median';
	throw new Error('config/console/machine.json knobs.read_write_default_metric must be 0 (Run total) or 1 (Median per article)');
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

function keys(value: Record<string, unknown>, expected: readonly string[], path: string): void {
	for (const key of expected) {
		if (!Object.hasOwn(value, key)) throw new Error(`${path} names no ${key}`);
	}
	for (const key of Object.keys(value)) {
		if (!expected.includes(key)) throw new Error(`${path} names unknown ${key}`);
	}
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
		keys(value, ['panel_groups', 'judged', 'knobs'], path);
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
		if (route === 'machine' && Object.hasOwn(finite, 'read_write_default_metric')) {
			readWriteMetricDefault(finite.read_write_default_metric);
		}
		if (route === 'machine' && Object.hasOwn(finite, 'memory_plot_limit_gib') &&
			(!Number.isSafeInteger(finite.memory_plot_limit_gib) || finite.memory_plot_limit_gib <= 0)) {
			throw new Error(`${path} knobs.memory_plot_limit_gib must be a positive whole number`);
		}
		if (route === 'machine' && Object.hasOwn(finite, 'memory_bar_gap_share') &&
			(finite.memory_bar_gap_share < 0 || finite.memory_bar_gap_share >= 1)) {
			throw new Error(`${path} knobs.memory_bar_gap_share must be a share below one`);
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
		}
		if (route === 'machine' && ['read_write_history_runs', 'read_write_min_prior_runs', 'read_write_stddev_multiplier']
			.some((key) => Object.hasOwn(finite, key))) tokenDeviationRules(finite);
		if (route === 'judgement' && ['judge-coverage', 'judge-cutoff-trend', 'judge-calibration-trend', 'judge-score-ranges', 'pair-score-drift']
			.some((id) => panels.has(id))) judgeObservationRules(finite);
		if (route === 'voices' && Object.hasOwn(finite, 'feed_preview_rows') &&
			(!Number.isSafeInteger(finite.feed_preview_rows) || finite.feed_preview_rows < 1)) {
			throw new Error(`${path} knobs.feed_preview_rows must be a positive whole number`);
		}
		if (route === 'model' && panels.has('summary-input') &&
			(!Number.isSafeInteger(finite.input_cut_example_limit) || finite.input_cut_example_limit < 1 ||
				finite.input_cut_example_limit > 5)) {
			throw new Error(`${path} knobs.input_cut_example_limit must be a whole number from 1 to 5`);
		}
		result[route] = { panel_groups: groups, judged, knobs: finite };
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

export function routeKnobs<K extends string>(route: ConsoleDestinationId, wanted: readonly K[]): Readonly<Record<K, number>> {
	const knobs = routeConsole(route).knobs;
	const result = {} as Record<K, number>;
	for (const key of wanted) {
		if (!Object.hasOwn(knobs, key)) throw new Error(`config/console/${route}.json names no knobs.${key}`);
		Object.defineProperty(result, key, { value: knobs[key], enumerable: true });
	}
	return result;
}

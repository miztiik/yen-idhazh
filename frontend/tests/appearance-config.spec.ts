/** The appearance config's read-side migration, driven in both directions.
 *
 * `config/appearance.json` was split off `config/idhazh.json` on 2026-08-29.
 * The move is only safe if a checkout that has not been migrated resolves to
 * exactly what it resolved to before, so that is what this file proves. The
 * fixtures set every field to a NON-DEFAULT value: a merge that always
 * returned the defaults would pass a fixture built from them and fail here.
 */

import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
	assistConfig, chartConfig, COLLECT_DEFAULTS, CONSOLE_DEFAULTS, consoleConfig, consoleStyleConfig, explorerConfig,
	frameConfig, mergeLayers, motionConfig, readerPaletteConfig, routeConsoles, routeConsolesFrom,
	storyComparisonColorsConfig, themeConfig
} from '../src/lib/server/config';
import ts from 'typescript';
import { runInNewContext } from 'node:vm';
import type { RouteId } from '../src/lib/console/band';
import { consoleDestinationIds } from '../src/lib/console/console-destinations';
import { resolveConsoleStyle, type ConsoleStyleConfig } from '../src/lib/console/console-style';
import { SERIES_TOKENS } from '../src/lib/console/series-tokens';
import { CONSOLE_SCOPE, renderFrameCss } from '../scripts/build-frame-css.mjs';
import { consolePalette } from '../scripts/console-palette';
import { frameCssInputSchema } from '../scripts/validate-frame-css';
import { READER_PALETTE_DEFAULTS } from '../scripts/reader-palette';
import { z } from 'zod';
import { AppearanceConfigSchema } from '../../packages/common-contracts/src/schemas/config-files/appearance-config.schema';
import { ConsoleStyleSchema } from '../../packages/common-contracts/src/schemas/config-files/console-style.schema';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The comment `renderFrameCss` writes between the reader tokens and the console tokens. */
const OPERATOR = '/* The selector includes the outer canvas';

function overlay(base: unknown, change: unknown): unknown {
	const plain = (value: unknown): value is Record<string, unknown> =>
		typeof value === 'object' && value !== null && !Array.isArray(value);
	if (!plain(base) || !plain(change)) return change;
	return { ...base, ...Object.fromEntries(Object.entries(change).map(([key, value]) => [key, overlay(base[key], value)])) };
}

test('the explorer receives the configured positive file limit', () => {
	const appearance = JSON.parse(readFileSync(join(REPO, 'config', 'appearance.json'), 'utf8'));
	expect(explorerConfig().max_files).toBe(appearance.console.explorer_max_files);
});

function routeFiles(): Record<string, { panel_groups: { id: string; title: string; panels: string[] }[]; judged: string[]; knobs: Record<string, number> }> {
	return Object.fromEntries(consoleDestinationIds.map((id) => [id, {
		panel_groups: [{ id, title: '', panels: [`${id}-panel`] }],
		judged: [`${id}-panel`],
		knobs: { floor: 2 }
	}]));
}

test.describe('route-owned console configuration', () => {
	test('preserves the committed route groups and their judged panels', () => {
		const routes = routeConsoles();
		expect(Object.keys(routes).sort()).toEqual([...consoleDestinationIds].sort());
		expect(routes.machine.judged).toEqual([
			'platform-mix', 'serving-throughput', 'task-cpu', 'shard-elapsed', 'processor-use', 'article-cost',
			'shard-memory', 'context-headroom', 'prompt-length-extremes', 'prompt-reuse', 'read-against-written'
		]);
		expect(routes.pipelines.judged).toContain('slowest-articles');
		expect(routes['data-explorer'].judged).toEqual(['data-explorer-rows', 'data-explorer-shape']);
		const observations = [
			'judge-coverage', 'judge-cutoff-trend', 'judge-calibration-trend', 'judge-score-ranges', 'pair-score-drift'
		];
		const guardrails = [
			'canary-runs', 'canary-judge', 'canary-article', 'canary-web', 'canary-filter', 'canary-problems'
		];
		const topics = ['topic-health', 'topic-quality', 'topic-trials', 'topic-lineage', 'topic-clusters'];
		expect(routes.judgement.panel_groups).toEqual([
			{ id: 'judge-observations', title: 'Judge: Content Similarity', panels: observations },
			{ id: 'judge-guardrails', title: 'Judge: Guardrails', panels: guardrails },
			{ id: 'judge-topics', title: 'Judge: Topic tree', panels: topics }
		]);
		expect(routes.judgement.judged).toEqual([...observations, ...guardrails, ...topics]);
		expect(routes.operations.judged).toEqual(['pages-publication', 'live-telemetry', 'corpus-harvester', 'council-runs',
			'gardener-activity', 'ledger-storage', 'ledger-ranking', 'thinkle']);
		expect(routes.thinkle.judged).toEqual(routes.thinkle.panel_groups.flatMap((group) => group.panels));
		const modelPanels = [
			'model-cards', 'model-throughput', 'item-cost', 'call-ending',
			'faithfulness',
			'score-cost', 'summary-length', 'summary-input', 'merged-stories',
			'top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts'
		];
		expect(routes.model.panel_groups).toEqual([
			{ id: 'what-the-model-spent', title: 'What the model spent', panels: modelPanels.slice(0, 3) },
			{ id: 'how-the-summaries-held-up', title: 'How the summaries held up', panels: modelPanels.slice(3, 7) },
			{ id: 'article-input-and-compression', title: 'Article input and compression', panels: ['summary-input'] },
			{ id: 'digest-grouping', title: 'Digest grouping', panels: ['merged-stories'] },
			{ id: 'top-stories', title: 'Top stories', panels: ['top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts'] }
		]);
		expect(routes.model.panel_groups.flatMap((group) => group.panels)).toEqual(modelPanels);
		expect(routes.model.judged).toEqual(modelPanels);
		expect(routes.pipelines.panel_groups.map(({ id, title }) => ({ id, title }))).toEqual([
			{ id: 'how-publishing-went', title: 'How publishing went' },
			{ id: 'where-the-time-went', title: 'Where the time went' },
			{ id: 'what-reached-the-digest', title: 'What reached the digest' }
		]);
		expect(routes.pipelines.panel_groups.flatMap((group) => group.panels)).toEqual([
			'at-a-glance', 'run-health', 'site-cost-per-item', 'failure-mix',
			'item-time-split', 'stage-timings', 'write-cost', 'tail-trend', 'queue-wait', 'run-timeline', 'slowest-articles',
			'chart-drawing', 'visual-refusals', 'article-age'
		]);
		const supplied = ['top-publishers', 'publisher-breadth'];
		const standing = ['feed-health', 'feeds-failed', 'feed-recovery', 'feed-recovery-failures'];
		const ranking = ['selection-scores', 'why-chosen', 'article-requests', 'publisher-request-failures', 'article-publication', 'article-failure-reasons', 'article-loss-publishers', 'zero-publications'];
		const classified = ['article-kinds', 'article-sentiment', 'article-stances', 'article-sections', 'article-tags'];
		expect(routes.voices.panel_groups).toEqual([
			{ id: 'what-the-sources-supplied', title: '', panels: supplied },
			{ id: 'where-the-sources-stand', title: '', panels: standing },
			{ id: 'what-the-ranking-did', title: '', panels: ranking },
			{ id: 'what-the-classifier-said', title: '', panels: classified }
		]);
		expect(routes.voices.judged).toEqual([...supplied, ...standing, ...ranking, ...classified]);
		expect(consoleConfig()).not.toHaveProperty('panel_groups');
		expect(consoleConfig()).not.toHaveProperty('judged_panel_ids');
	});

	test('parses independently supplied files without changing their values', () => {
		const files = routeFiles();
		expect(routeConsolesFrom(files)).toEqual(files);
	});

	test('requires increasing PSI guides and a whole thin-sample limit for observations', () => {
		const files = routeFiles();
		files.judgement.panel_groups[0].panels.push('pair-score-drift');
		files.judgement.knobs = { psi_significant_above: 0.4, judge_thin_sample_pairs: 12 };
		expect(() => routeConsolesFrom(files)).toThrow(/0 < psi_moderate_min < psi_significant_above/);
		files.judgement.knobs.psi_moderate_min = 0.4;
		expect(() => routeConsolesFrom(files)).toThrow(/0 < psi_moderate_min < psi_significant_above/);
		files.judgement.knobs.psi_moderate_min = 0.15;
		files.judgement.knobs.judge_thin_sample_pairs = 0.5;
		expect(() => routeConsolesFrom(files)).toThrow(/judge_thin_sample_pairs must be a positive whole number/);
		files.judgement.knobs.judge_thin_sample_pairs = 12;
		expect(routeConsolesFrom(files).judgement.knobs).toEqual(files.judgement.knobs);
	});

	test('refuses a missing route file', () => {
		const files = routeFiles();
		delete files.model;
		expect(() => routeConsolesFrom(files)).toThrow(/config\/console.*model/);
	});

	test('refuses an unknown route file', () => {
		expect(() => routeConsolesFrom({ ...routeFiles(), unknown: {} })).toThrow(/config\/console.*unknown/);
	});

	test('refuses more named voices or sections than the chart has segment fills, and no tags', () => {
		for (const [panel, knob, value, message] of [
			['top-publishers', 'top_voices', 6, 'top_voices must be a whole number from 1 to 5'],
			['article-sections', 'top_sections', 6, 'top_sections must be a whole number from 1 to 5'],
			['article-tags', 'top_tags', 0, 'top_tags must be a positive whole number']
		] as const) {
			const files = routeFiles();
			files.voices.panel_groups[0].panels.push(panel);
			files.voices.knobs = { [knob]: value };
			expect(() => routeConsolesFrom(files)).toThrow(message);
		}
	});

	test('refuses a breadth history shorter than its minimum', () => {
		const files = routeFiles();
		files.voices.panel_groups[0].panels.push('publisher-breadth');
		files.voices.knobs = { publisher_identified_min_pct: 90, breadth_history_days: 5,
			breadth_min_prior_days: 6, breadth_stddev_multiplier: 1 };
		expect(() => routeConsolesFrom(files)).toThrow('breadth_min_prior_days <= breadth_history_days');
	});

	for (const key of ['panel_groups', 'judged', 'knobs'] as const) {
		test(`refuses missing ${key}`, () => {
			const files: Record<string, unknown> = routeFiles();
			const route = { ...files.machine as Record<string, unknown> };
			delete route[key];
			files.machine = route;
			expect(() => routeConsolesFrom(files)).toThrow(`config/console/machine.json names no ${key}`);
		});
	}

	test('keeps authored directions and refuses an unknown one', () => {
		const files: Record<string, unknown> = routeFiles();
		const machine = files.machine as Record<string, unknown>;
		files.machine = { ...machine, polarity: { floor: 'lower-is-better' } };
		expect(routeConsolesFrom(files).machine.polarity).toEqual({ floor: 'lower-is-better' });
		files.machine = { ...machine, polarity: { floor: 'sideways' } };
		expect(() => routeConsolesFrom(files)).toThrow('config/console/machine.json polarity.floor must be one of');
	});

	test('refuses an unknown route key', () => {
		const files = routeFiles();
		expect(() => routeConsolesFrom({ ...files, machine: { ...files.machine, surprise: 1 } }))
			.toThrow('config/console/machine.json names unknown surprise');
	});

	test('refuses partly titled groups', () => {
		const files = routeFiles();
		files.machine.panel_groups.push({ id: 'second', title: 'Second', panels: ['second-panel'] });
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*panel_groups.*titles/);
	});

	test('refuses duplicate group ids', () => {
		const files = routeFiles();
		files.machine.panel_groups.push({ id: 'machine', title: '', panels: ['second-panel'] });
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*id.*repeats machine/);
	});

	test('refuses a panel repeated on one route', () => {
		const files = routeFiles();
		files.machine.panel_groups[0].panels.push('machine-panel');
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*panels.*repeats machine-panel/);
	});

	test('refuses a panel repeated across routes', () => {
		const files = routeFiles();
		files.machine.panel_groups[0].panels.push('pipelines-panel');
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*panels.*repeats pipelines-panel/);
	});

	test('refuses an undrawn judged id', () => {
		const files = routeFiles();
		files.machine.judged.push('absent');
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*judged.*undrawn absent/);
	});

	test('refuses a repeated judged id', () => {
		const files = routeFiles();
		files.machine.judged.push('machine-panel');
		expect(() => routeConsolesFrom(files)).toThrow(/machine.json.*judged.*repeats machine-panel/);
	});

	for (const value of [NaN, Infinity, -Infinity, '2', null]) {
		test(`refuses nonfinite or nonnumeric knob ${String(value)}`, () => {
			const files = routeFiles();
			files.machine.knobs.floor = value as number;
			expect(() => routeConsolesFrom(files)).toThrow('config/console/machine.json knobs.floor must be a finite number');
		});
	}

	test('accessors name a missing knob without a source default', () => {
		const source = readFileSync(join(REPO, 'frontend', 'src', 'lib', 'console', 'route-console.ts'), 'utf8');
		const compiled = ts.transpileModule(source, {
			compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
		}).outputText;
		const exports: Record<string, unknown> = {};
		const defined = { shared: consoleConfig(), routes: routeConsolesFrom(routeFiles()) };
		runInNewContext(compiled, {
			exports,
			require: () => ({ consoleDestinationIds }),
			['__' + 'CONSOLE__']: defined
		});
		const access = exports.routeKnobs as (route: RouteId, keys: readonly string[]) => Record<string, number>;
		expect(access('machine', ['floor'])).toEqual({ floor: 2 });
		expect(() => access('machine', ['missing'])).toThrow('config/console/machine.json names no knobs.missing');
		expect((exports.consoleKnobs as () => unknown)()).toBe(defined.shared);
		expect((exports.routeConsole as (route: RouteId) => unknown)('machine')).toBe(defined.routes.machine);
	});
});

interface Knobs {
	sections: string[];
	archive_page_size: number;
	show_filter: boolean;
	tagline: string;
}

const DEFAULTS: Knobs = {
	sections: ['notice', 'topics', 'leads', 'items'],
	archive_page_size: 25,
	show_filter: true,
	tagline: 'Daily news summaries, with links to their sources.'
};

/** Nothing here equals a default. That is what stops a stub from passing. */
const CHOSEN: Knobs = {
	sections: ['items', 'topics'],
	archive_page_size: 9,
	show_filter: false,
	tagline: 'Chosen, not defaulted.'
};

test.describe('the appearance config migration', () => {
	test('an unmigrated checkout resolves to what the new file resolves to', () => {
		// Before the split: every knob in the legacy block, no appearance file.
		const before = mergeLayers(DEFAULTS, CHOSEN, undefined);
		// After the split: every knob in the new file, legacy block deleted.
		const after = mergeLayers(DEFAULTS, undefined, CHOSEN);

		expect(before).toEqual(after);
		expect(before).toEqual(CHOSEN);
		// And neither is the default, so the assertion above has teeth.
		expect(before).not.toEqual(DEFAULTS);
	});

	test('the new file wins a field the legacy block also sets', () => {
		const resolved = mergeLayers(DEFAULTS, { archive_page_size: 4 }, { archive_page_size: 7 });
		expect(resolved.archive_page_size).toBe(7);
	});

	test('a legacy value survives a new file that does not mention it', () => {
		// The reason the legacy block is a middle layer and not a discarded one:
		// a partly migrated file must not snap a knob back to a default nobody
		// chose.
		const resolved = mergeLayers(DEFAULTS, CHOSEN, { archive_page_size: 7 });
		expect(resolved.tagline).toBe(CHOSEN.tagline);
		expect(resolved.show_filter).toBe(false);
		expect(resolved.archive_page_size).toBe(7);
	});

	test('a fresh clone with neither file runs on the defaults', () => {
		expect(mergeLayers(DEFAULTS, undefined, undefined)).toEqual(DEFAULTS);
	});
});

test.describe('the committed appearance file', () => {
	test('agrees with the fallbacks a checkout with no config/ draws the console with', () => {
		const committed = (file: string) => JSON.parse(readFileSync(join(REPO, 'config', file), 'utf8'));
		const drawn = committed('appearance.json').console;
		// The console is prerendered at these numbers, so a fallback that differs draws another picture.
		for (const knob of [
			'chart_width', 'chart_height', 'window_presets', 'completeness_grace_days', 'machine_colour_stops',
			'machine_colour_floor_share', 'absent_hatch_degrees', 'fleet_dot_max_px', 'processor_lost_pct_marked',
			'processor_lost_pct_named', 'model_disk_reads_marked', 'model_disk_reads_named'
		] as const) {
			expect(drawn[knob], `console.${knob}`).toEqual(CONSOLE_DEFAULTS[knob]);
		}
		expect(committed('idhazh.json').collect.availability_strikes_before_rest)
			.toBe(COLLECT_DEFAULTS.availability_strikes_before_rest);
	});
	test('refuses invalid supplied and resolved CSS inputs before rendering', async () => {
		expect(() => frameCssInputSchema.parse({ frame: null })).toThrow();
		expect(() => frameCssInputSchema.parse({ console_style: { layout: { rail_width_rem: null } } })).toThrow();
		await expect(renderFrameCss({ frame: { reading_max_px: 1500, console_max_px: 1200 } })).rejects.toThrow();
		await expect(renderFrameCss({ motion: { duration_fast_ms: 250 } })).rejects.toThrow();
		await expect(renderFrameCss({ console_style: { typography: { body: { size_rem: 2 } } } })).rejects.toThrow();
		await expect(renderFrameCss({
			reader_palette: { light: { label_ramp: { ...READER_PALETTE_DEFAULTS.light.label_ramp, bg_lightness: 0.36 } } }
		})).rejects.toThrow();
	});

	test('the CSS producer accepts exactly the changes the appearance contract accepts', async () => {
		const committed: unknown = JSON.parse(readFileSync(join(REPO, 'config', 'appearance.json'), 'utf8'));
		const cases: unknown[] = [
			{},
			{ story_comparison_colors: {} },
			{ story_comparison_colors: { light: { measure: '#000000' } } },
			{ frame: { reading_max_px: 1500, console_max_px: 1200 } },
			{ frame: { gutter_min_px: 32, gutter_max_px: 16 } },
			{ frame: { zone_rail_rem: 24, zone_aside_rem: 12 } },
			{ frame: null },
			{ theme: { surface_tint_alpha: 0.16 } },
			{ theme: { movement_good_light: '#96453a' } },
			{ motion: { duration_fast_ms: 250 } },
			{ chart: { palette: 'unknown' } },
			{ console_style: { layout: { rail_width_rem: 7 } } },
			{ console_style: { layout: { rail_width_rem: null } } },
			{ console_style: { typography: { ui_face: 'unknown' } } },
			{ console_style: { typography: { body: { size_rem: 2 } } } },
			{ console_style: { colors: { light: { categorical: Array(8).fill('#000000') } } } },
			{ reader_palette: { light: { sentiment: { positive: { bg: '#1a7f4b', text: '#000000', border: '#ffffff' } } } } },
			{ reader_palette: { light: { label_ramp: { count: 5 } } } },
			{ reader_palette: { light: { label_ramp: { bg_lightness: 0.36 } } } },
			{ story_comparison_colors: { light: { above_zero: '#a02b43' } } }
		];
		for (const change of cases) {
			const rendered = await Promise.resolve().then(() => {
				frameCssInputSchema.parse(change);
				return renderFrameCss(change as Parameters<typeof renderFrameCss>[0]);
			}).then(() => true, () => false);
			expect(rendered, JSON.stringify(change))
				.toBe(AppearanceConfigSchema.safeParse(overlay(committed, change)).success);
		}
	});

	test('the CSS producer bounds each value it reads as the appearance contract does', () => {
		const limits = ['type', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems',
			'pattern', 'enum'] as const;
		type Node = { [key: string]: unknown; anyOf?: Node[]; properties?: Record<string, Node>; items?: Node };
		const same = (read: Node, owned: Node, path: string): void => {
			if (read.anyOf) {
				expect(owned.anyOf, path).toHaveLength(read.anyOf.length);
				read.anyOf.forEach((branch, at) => same(branch, owned.anyOf![at]!, path));
				return;
			}
			for (const limit of limits) expect(read[limit], `${path} ${limit}`).toEqual(owned[limit]);
			for (const [name, child] of Object.entries(read.properties ?? {})) {
				expect(owned.properties, `${path}.${name}`).toHaveProperty(name);
				same(child, owned.properties![name]!, `${path}.${name}`);
			}
			if (read.items && owned.items) same(read.items, owned.items, `${path}[]`);
		};
		same(z.toJSONSchema(frameCssInputSchema, { io: 'input' }) as Node,
			z.toJSONSchema(AppearanceConfigSchema, { io: 'input' }) as Node, 'appearance');
	});

	test('a story comparison override repaints only the reader fill it names', async () => {
		const committed = storyComparisonColorsConfig()!;
		const changed = { ...committed, dark: { ...committed.dark, below_zero: '#984955' } };
		const [before, beforeOperator] = (await renderFrameCss({ story_comparison_colors: committed })).split(OPERATOR);
		const [after, afterOperator] = (await renderFrameCss({ story_comparison_colors: changed })).split(OPERATOR);
		expect(after).toContain('--story-chart-below-zero: #984955;');
		expect(after).toBe(before!.replaceAll(committed.dark.below_zero, '#984955'));
		expect(afterOperator).toBe(beforeOperator);
	});

	test('a reader palette override repaints reader tokens and leaves the console alone', async () => {
		const committed = READER_PALETTE_DEFAULTS;
		const changed = structuredClone(committed);
		changed.dark.sentiment.positive.text = '#77f2c4';
		changed.dark.label_ramp.count = 6;
		changed.light.label_ramp.count = 6;
		const [, beforeOperator] = (await renderFrameCss({ reader_palette: committed })).split(OPERATOR);
		const [reader, operator] = (await renderFrameCss({ reader_palette: changed })).split(OPERATOR);
		expect(reader).toContain('--reader-label-tone-count: 6;');
		expect(reader).toContain('--pill-sentiment-positive-text: #77f2c4;');
		expect(operator).not.toContain('--pill-sentiment-');
		expect(operator).toBe(beforeOperator);
	});
	test('native config readers preserve the committed frame CSS', async () => {
		const actual = await renderFrameCss({
			frame: frameConfig(),
			theme: themeConfig(),
			motion: motionConfig(),
			chart: chartConfig(),
			console_style: consoleStyleConfig(),
			story_comparison_colors: storyComparisonColorsConfig(),
			reader_palette: readerPaletteConfig()
		});
		const committed = readFileSync(join(REPO, 'frontend', 'src', 'styles', 'frame.generated.css'), 'utf8');
		expect(actual).toBe(committed);
	});

	test('fills omitted comparison colors without changing supplied colors', async () => {
		const css = await renderFrameCss({ story_comparison_colors: { light: { measure: '#000000' } } });
		expect(css).toContain('--story-chart-measure: #000000;');
		expect(css).toContain('--story-chart-above-zero: #206e49;');
		expect(css).toContain('--story-chart-measure: #a56eff;');
		expect(css).not.toContain('undefined');
	});

	test('a partial console style keeps per-role defaults and replaces a palette whole', () => {
		const defaults = resolveConsoleStyle();
		const categorical = ['#112231', '#112232', '#112233', '#112234', '#112235', '#112236', '#112237', '#112238'];
		const changed = resolveConsoleStyle({
			colors: { light: { accent: '#145a55', categorical } },
			typography: { small: { weight: 500 } },
			elevation: { light: { panel: { y_px: 2 } } }
		});
		expect(changed.colors.light.categorical).toEqual(categorical);
		expect(changed.colors.dark).toEqual(defaults.colors.dark);
		expect(changed.typography.small).toEqual({ ...defaults.typography.small, weight: 500 });
		expect(changed.elevation.light.panel).toEqual({ ...defaults.elevation.light.panel, y_px: 2 });
		ConsoleStyleSchema.parse(defaults);
		ConsoleStyleSchema.parse(changed);
	});

	test('the real CSS renderer substitutes a legal nondefault style and is deterministic', async () => {
		const fixture: { console_style: ConsoleStyleConfig } = JSON.parse(readFileSync(
			join(REPO, 'tests', 'fixtures', 'contracts', 'appearance-config', 'knobs-set-away-from-the-defaults.json'), 'utf8'
		));
		const generated = await renderFrameCss({ console_style: fixture.console_style });
		expect(generated).toBe(await renderFrameCss({ console_style: fixture.console_style }));
		const [reader, operator] = generated.split('/* The selector includes the outer canvas');
		expect(reader).not.toContain('--color-bg:');
		expect(reader).not.toContain('--console-');
		expect(operator).toContain('--console-small-size: 0.875rem;');
		expect(operator).toContain('--console-rail-width: 13rem;');
		expect(operator).toContain('--console-chart-grid-dash: 2 4;');
		expect(operator).toContain('--color-bg: #1a1a18;');
		expect(reader).not.toContain('--chart-l3-');
		expect(operator).toContain('--chart-l3-33554432: #ad277a;');
		expect(operator).toContain('--chart-l3-33554432: #e477c2;');
		for (const token of ['--chart-thermal-', '--chart-context-', '--judge-', '--operation-', '--pin-band-', '--headline-delta-']) {
			expect(reader, token).not.toContain(token);
		}
		for (const token of ['--judge-', '--operation-', '--pin-band-side:', '--headline-delta-good:']) {
			expect(operator).toContain(token);
		}
	});

	test('all plot presets change only positional colors in both Console themes', async () => {
		const style = resolveConsoleStyle({
			colors: { light: {
				accent: '#145a55', focus: '#7d2359', selected: '#e5eee7',
				chart_stage_extract: '#325181', chart_run_planned: '#777d86',
				chart_hardware_read: '#337451', chart_timing_slower: '#df4c38'
			} }
		});
		const withoutPositions = (css: string) => css.replace(/^\t--chart-[1-7]: [^;]+;\n/gm, '');
		const original = await renderFrameCss({ console_style: style });
		const originalWithoutPositions = withoutPositions(original);
		const before = structuredClone(style);
		const bindings = [
			[SERIES_TOKENS.fetch, 0], [SERIES_TOKENS.summarize, 2],
			[SERIES_TOKENS.analyze, 3], [SERIES_TOKENS.checking, 6],
			[SERIES_TOKENS['recorded-elapsed'], 4], ['--chart-wait-p95', 1], ['--chart-wait-longest', 2],
			['--chart-flow-reached', 0], ['--chart-flow-decisions', 1],
			[SERIES_TOKENS['reading-prompt'], 0], [SERIES_TOKENS['writing-reply'], 6], [SERIES_TOKENS['cached-prompt'], 5],
			['--operation-recovered', 5],
			['--console-info', 0], ['--code-string', 2], ['--code-number', 3], ['--type-time', 0], ['--type-truth', 1]
		] as const;
		const namedRoles = [
			'chart_measure', 'chart_published', 'chart_parked_wait', 'chart_stage_extract', 'chart_type_proposed',
			'chart_run_planned', 'chart_run_published', 'chart_run_failed', 'chart_run_share', 'chart_run_warning',
			'chart_failure_fetch', 'chart_failure_extract', 'judge_split', 'judge_unclear',
			'judge_entropy_low', 'judge_entropy_middle', 'judge_entropy_high',
			'chart_hardware_read', 'chart_hardware_written', 'chart_timing_faster', 'chart_timing_slower',
			'operation_written', 'operation_partial', 'operation_deferred', 'operation_limit', 'operation_failed', 'operation_no_run'
		] as const;
		for (const palette of ['categorical', 'piyg', 'spectral', 'sequential'] as const) {
			const generated = await renderFrameCss({ chart: { palette }, console_style: style });
			expect(withoutPositions(generated), palette).toBe(originalWithoutPositions);
			expect(generated).not.toContain('--gradient-wordmark:');
			const [reader, dark, light] = generated.split(CONSOLE_SCOPE);
			for (const role of namedRoles) expect(reader).not.toContain(`--${role.replaceAll('_', '-')}:`);
			for (const [mode, css] of [['light', light], ['dark', dark]] as const) {
				const colors = style.colors[mode];
				const expected = consolePalette(colors, mode, palette);
				const slots = [...css.matchAll(/^\t--chart-[1-8]: (#[a-f0-9]{6});$/gm)].map(([, fill]) => fill);
				expect(slots, `${palette}, ${mode}`).toEqual(expected);
				if (palette !== 'categorical') expect(slots.slice(0, 7)).not.toEqual(colors.categorical.slice(0, 7));
				expect(slots[7]).toBe(colors.categorical[7]);
				expect(new Set(slots).size).toBe(8);
				for (const [token, slot] of bindings) expect(css).toContain(`${token}: ${colors.categorical[slot]};`);
				for (const role of namedRoles) expect(css).toContain(`--${role.replaceAll('_', '-')}: ${colors[role]};`);
				expect(css).toContain('--tint-info: color-mix(in srgb, var(--console-info)');
			}
		}
		expect(style).toEqual(before);
		expect(original).toContain('--color-focus: #7d2359;');
		expect(original).toContain('--console-selected: #e5eee7;');
		const solid = await renderFrameCss({ chart: { palette: 'sequential' }, console_style: style, theme: { gradient_enabled: false } });
		const [reader, dark, light] = solid.split(CONSOLE_SCOPE);
		expect(reader).not.toContain('--gradient-wordmark:');
		for (const [mode, css] of [['light', light], ['dark', dark]] as const) {
			const accent = style.colors[mode].accent;
			expect(css).toContain(`--gradient-wordmark: linear-gradient(${accent}, ${accent});`);
		}
	});

	test('console font and elevation switches use existing fallbacks without new assets', async () => {
		const css = await renderFrameCss({ theme: { display_face_enabled: false, elevation_enabled: false } });
		const operator = css.split('/* The selector includes the outer canvas')[1];
		expect(operator).not.toContain('InterVariable');
		expect(operator).not.toContain('rgba(0, 0, 0,');
		expect(operator).toContain('--shadow-sm: none;');
		expect(operator).toContain('--shadow-panel: none;');
		expect(operator).toContain('--console-topbar-shadow: none;');
		expect(operator).not.toContain('inset 0 1px 0');
		expect((await renderFrameCss()).split(OPERATOR)[1]).toContain('inset 0 1px 0');
		expect(operator).toContain('--console-groove-bg: #11110f;');
		expect(operator).toContain('--console-groove-border: #2c2c27;');
		expect(operator).toContain('--console-groove-bg: #e2dfd6;');
		expect(operator).toContain('--console-groove-border: #d0cabe;');
		expect(operator).not.toContain('#becfe8');
		expect(operator).not.toContain('#24334d');
		expect(css).toContain('--font-display: var(--font-reading);');
	});

	test('the frame producer preserves explicit numeric caps and emits no cap for the full window', async () => {
		const capped = await renderFrameCss({ frame: { console_max_px: 1600 } });
		const fluid = await renderFrameCss({ frame: { console_max_px: null } });
		expect(capped).toContain('--frame-console: 1600px;');
		expect(fluid).toBe(capped.replace('--frame-console: 1600px;', '--frame-console: none;'));
		expect(await renderFrameCss()).toBe(fluid);
	});
});

/** The knobs the `assist` block carries that no page may be handed.
 *
 * `config/` keeps eleven keys under `assist` and the browser reads four. The
 * other seven belong to the build and the pipeline: `max_tokens` and
 * `min_readable_letter_share` to the encoder, and the five `model_` keys to
 * `vite.config.ts` and `svelte.config.js`, which read them at BUILD time and
 * put what a tab needs in the bundle rather than in the document. Until
 * 2026-09-05 the whole block was merged straight into the prerendered
 * `/archive/` document - one date and three numbers about the build, shipped to
 * every reader who ever opened the archive. Seven of them now, and about 600
 * bytes of it hex, so the keep-list matters more than it did.
 *
 * The digest block has had this discipline since it was split. This is the same
 * question asked of the block beside it, and the answer had never been checked.
 */
test.describe('the assist block a reader is handed', () => {
const DECLARED = ['archive_search_months', 'result_limit', 'search_min_days', 'search_months', 'similarity_floor'];

function blockOnDisk(file: string): Record<string, unknown> {
const path = join(REPO, 'config', file);
if (!existsSync(path)) return {};
const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
assist?: Record<string, unknown>;
};
return parsed.assist ?? {};
}

test('carries exactly the fields the interface declares', () => {
expect(Object.keys(assistConfig()).sort()).toEqual(DECLARED);
});

test('carries nothing the pipeline put in the same block', () => {
// Named rather than counted. A census fails the day somebody adds a knob
// for a good reason; this fails only when one of these reaches a reader.
const handed = Object.keys(assistConfig());
const onDisk = { ...blockOnDisk('idhazh.json'), ...blockOnDisk('appearance.json') };
const pipelineOwned = Object.keys(onDisk).filter((key) => !DECLARED.includes(key));

expect(pipelineOwned.length).toBeGreaterThan(0);
for (const key of pipelineOwned) expect(handed).not.toContain(key);
});
});

/** Route-owned lists and retired presentation knobs do not reach a console page. */
test.describe('the console block a page is handed', () => {
	const NOT_HANDED = ['panel_groups', 'judged_panel_ids', 'pan_days', 'zoom_factor', 'band_outlier_rows', 'plot_min_fill_share'];

	test('carries none of the route-only lists or retired knobs', () => {
		const onDisk = (
			JSON.parse(readFileSync(join(REPO, 'config', 'appearance.json'), 'utf8')) as {
				console: Record<string, unknown>;
			}
		).console;
		const handed = Object.keys(consoleConfig());
		for (const key of NOT_HANDED) {
			expect(onDisk).not.toHaveProperty(key);
			expect(handed, `consoleConfig() hands every console page console.${key}`).not.toContain(key);
		}
		const legacy = JSON.parse(readFileSync(join(REPO, 'config', 'idhazh.json'), 'utf8')).console;
		for (const key of ['pan_days', 'zoom_factor', 'band_outlier_rows', 'plot_min_fill_share']) {
			expect(legacy).not.toHaveProperty(key);
		}
	});
});

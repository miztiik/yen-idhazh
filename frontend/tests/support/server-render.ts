/** How a spec renders a real Svelte component with no build.
 *
 * Each component is compiled for the server into one module, written beside
 * its siblings, and a child's import is pointed at the child's compiled copy.
 * So a parent renders with its real children rather than with stubs, and a
 * check made against the markup is a check against what a page would draw.
 *
 * The modules are written under `frontend/test-results/`, because Node cannot
 * import a `.svelte` file and a compiled copy has to live somewhere a spec can
 * import it from. A `$lib/...` import inside a compiled module still resolves
 * there; a relative `../x` import does not, so a component compiled this way
 * names its imports through `$lib`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { compile, compileModule, preprocess } from 'svelte/compiler';
import { render as renderComponent } from 'svelte/server';
import type { Component } from 'svelte';
import ts from 'typescript';
import { NUMBER_FORMAT_CONTEXT } from '../../src/lib/number-format-context';
import { consoleConfig, iconsConfig, numberFormatConfig } from '../../src/lib/server/config';

/** Supply the same configured context as the page layout to standalone renders. */
export function renderConfigured(
	component: Component<Record<string, unknown>>,
	options: { props: Record<string, unknown>; context?: Map<unknown, unknown> }
) {
	if (typeof (globalThis as { __ICON_STROKE_PX__?: number }).__ICON_STROKE_PX__ !== 'number') {
		Object.assign(globalThis, { __ICON_STROKE_PX__: iconsConfig().stroke_px });
	}
	if (typeof (globalThis as { __SHOW_PANEL_QUERY__?: boolean }).__SHOW_PANEL_QUERY__ !== 'boolean') {
		Object.assign(globalThis, { __SHOW_PANEL_QUERY__: consoleConfig().show_panel_query });
	}
	return renderComponent(component, {
		...options,
		context: new Map([
			[NUMBER_FORMAT_CONTEXT, numberFormatConfig()],
			...(options?.context ?? [])
		])
	});
}

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHARED_COMPONENTS: readonly (readonly [string, string, string, readonly Rewrite[]])[] = [
	['$lib/charts/ChartCrosshair.svelte', 'src/lib/charts/ChartCrosshair.svelte', 'ChartCrosshair', []],
	['$lib/charts/TrendDots.svelte', 'src/lib/charts/TrendDots.svelte', 'TrendDots', []],
	['$lib/components/HorizonBeam.svelte', 'src/lib/components/HorizonBeam.svelte', 'HorizonBeam', []],
	['$lib/components/SlidingGroove.svelte', 'src/lib/components/SlidingGroove.svelte', 'SlidingGroove', []],
	['$lib/components/Reserved.svelte', 'src/lib/components/Reserved.svelte', 'Reserved', []],
	['$lib/charts/d3/EmptyState.svelte', 'src/lib/charts/d3/EmptyState.svelte', 'EmptyState', []],
	['$lib/components/DeltaBadge.svelte', 'src/lib/components/DeltaBadge.svelte', 'DeltaBadge', []],
	['$lib/components/HeadlineMetric.svelte', 'src/lib/components/HeadlineMetric.svelte', 'HeadlineMetric', []],
	['$lib/charts/flag-deviations/DeviationIcon.svelte', 'src/lib/charts/flag-deviations/DeviationIcon.svelte', 'DeviationIcon', []],
	['$lib/components/PanelActions.svelte', 'src/lib/components/PanelActions.svelte', 'PanelActions', []],
	['$lib/components/PanelQueryPopover.svelte', 'src/lib/components/PanelQueryPopover.svelte', 'PanelQueryPopover', []],
	['$lib/components/PinChip.svelte', 'src/lib/components/PinChip.svelte', 'PinChip', []],
	['$lib/components/ChartMethod.svelte', 'src/lib/components/ChartMethod.svelte', 'ChartMethod', []],
	['$lib/components/WayOutArrow.svelte', 'src/lib/components/WayOutArrow.svelte', 'WayOutArrow', []],
	['$lib/icons/Icon.svelte', 'src/lib/icons/Icon.svelte', 'Icon', [['./generated', '$lib/icons/generated']]]
];
const SHARED_RUNE_MODULES = [
	['$lib/console/sync-day-selection.svelte', 'src/lib/console/sync-day-selection.svelte.ts', 'sync-day-selection']
] as const;

/** One import a compiled module names, and the compiled copy it names instead. */
export type Rewrite = readonly [from: string, to: string];

/** Compile one component and return the path of the module it was written to. */
export interface ServerCompile {
	(file: string, name: string, rewrite: readonly Rewrite[]): Promise<string>;
	/** The CSS each compiled component emitted, by name. Markup rendered
	 * without it has none of the component's own styles, so a check that
	 * measures a box has to mount the two together. */
	readonly css: ReadonlyMap<string, string>;
}

/** A compiler that writes every component it is handed into `directory`.
 *
 * `file` is relative to `frontend/`. The module is written as
 * `<name>.server.mjs`, so a sibling's rewrite can name it before it exists.
 */
export function serverCompiler(directory: string): ServerCompile {
	const css = new Map<string, string>();
	const compiledModules = new Set<string>();
	const compiled = async (file: string, name: string, rewrite: readonly Rewrite[]): Promise<string> => {
		const filename = path.join(frontend, file);
		const pre = await preprocess(readFileSync(filename, 'utf8'), vitePreprocess(), { filename });
		const result = compile(pre.code, { generate: 'server', filename, name });
		mkdirSync(directory, { recursive: true });
		const module = path.join(directory, `${name}.server.mjs`);
		let code = result.js.code;
		for (const [from, to] of rewrite) code = code.split(`'${from}'`).join(`'${to}'`);
		for (const [specifier, sourceFile, depName, depRewrites] of SHARED_COMPONENTS) {
			const imported = `'${specifier}'`;
			if (!code.includes(imported)) continue;
			if (!css.has(depName)) await compiled(sourceFile, depName, depRewrites);
			code = code.split(imported).join(`'./${depName}.server.mjs'`);
		}
		for (const [specifier, sourceFile, depName] of SHARED_RUNE_MODULES) {
			const imported = `'${specifier}'`;
			if (!code.includes(imported)) continue;
			if (!compiledModules.has(depName)) {
				const sourcePath = path.join(frontend, sourceFile);
				const stripped = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
					fileName: sourcePath,
					compilerOptions: {
						target: ts.ScriptTarget.ESNext,
						module: ts.ModuleKind.ESNext,
						verbatimModuleSyntax: true
					}
				}).outputText;
				const modResult = compileModule(stripped, { generate: 'server', filename: sourcePath });
				writeFileSync(path.join(directory, `${depName}.server.mjs`), modResult.js.code, 'utf8');
				compiledModules.add(depName);
			}
			code = code.split(imported).join(`'./${depName}.server.mjs'`);
		}
		writeFileSync(module, code, 'utf8');
		css.set(name, result.css?.code ?? '');
		return module;
	};
	return Object.assign(compiled, { css });
}

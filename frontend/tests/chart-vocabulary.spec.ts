import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderConfigured as render } from './support/server-render';
import ts from 'typescript';

import { AXIS_LABEL_GAP_PX, AXIS_LABEL_PX, frame } from '../src/lib/charts/frame';
import { UNRECORDED_STOP } from '../src/lib/charts/machine-colour';
import { factsOf, readoutOf } from '../src/lib/charts/readout';
import { type SeriesInput } from '../src/lib/charts/d3/dateSeries';
import { emptyState } from '../src/lib/charts/d3/empty';
import { type FlowStageInput } from '../src/lib/charts/d3/flow';
import { prefersReducedMotion, REDUCED_MOTION_QUERY, transition } from '../src/lib/charts/d3/motion';
import { absentHatch, orderedRamp, RESERVED_GREY } from '../src/lib/charts/d3/ordered-colour';
import { overlapTimeline } from '../src/lib/charts/d3/overlapTimeline';
import { paired, pairedShortfall, type PairedInput } from '../src/lib/charts/d3/paired';
import { type ScatterInput } from '../src/lib/charts/d3/pairedScatter';
import { partsOfOne } from '../src/lib/charts/d3/partsOfOne';
import { rankedList } from '../src/lib/charts/d3/rankedList';
import { bandScale, linearScale, timeScale } from '../src/lib/charts/d3/scale';
import { tileStrip } from '../src/lib/charts/d3/tileStrip';
import { timingBubbles, timingDateStrips } from '../src/lib/charts/d3/timingBubbles';
import { runSeries, type RunSeriesOptions } from '../src/lib/charts/d3/runSeries';
import { PALETTE } from '../src/lib/charts/theme';
import { CHART_VOCABULARY_PAGE } from '../scripts/doc-test-inputs';
import { inZone } from './support/in-zone';
import {
	dateSeries,
	distribution,
	distributionShortfall,
	flow,
	pairedScatter,
	pairedScatterShortfall,
	numberFormat,
	tooFewSentence,
	valueAxis
} from './support/number-format';
import { serverCompiler } from './support/server-render';
import { drawnSourceFiles, readSource, resolveSource, scriptTree } from './support/console-sources';
import { chartConfig, routeConsoles, routeConsolesFrom } from '../src/lib/server/config';
import { readWriteMetricDefault, tokenDeviationRules } from '../src/lib/console/route-console';
import { BAND_UNREAD } from '../src/lib/console/band';

/**
 * The behavior checks for the documented chart vocabulary.
 *
 * This file reads named chart entries from the vocabulary page and checks
 * that their modules and drawing components exist.
 *
 * Below the oracle, each house-style module and each type is driven through
 * its own rules, and each drawing component is rendered on the server, where
 * the count of drawn marks is in the markup and no layout is needed.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '..');
const repo = path.resolve(frontend, '..');
const source = path.join(frontend, 'src');
const vocabulary = path.join(source, 'lib', 'charts', 'd3');

interface Listed {
	name: string;
	drawnBy: string | null;
}

/** One table off the page, under the heading that names it: the first
 * backticked word of the second column, and the backticked file of the last.
 * Read inside the test that needs it, so a page that lost its table fails the
 * test that says so and no other. */
function listedUnder(heading: string): Listed[] {
	const page = readFileSync(path.join(repo, CHART_VOCABULARY_PAGE), 'utf8').replaceAll('\r\n', '\n');
	const start = page.indexOf(`\n## ${heading}\n`);
	expect(start, `${CHART_VOCABULARY_PAGE} has no section "${heading}"`).toBeGreaterThan(-1);
	const next = page.indexOf('\n## ', start + heading.length + 4);
	const body = page.slice(start, next === -1 ? undefined : next);
	const rows = body.split('\n').filter((line) => /^\|\s*\d+\s*\|/.test(line));
	return rows.map((line) => {
		const cells = line.split('|').map((cell) => cell.trim());
		const name = /`([^`]+)`/.exec(cells[2] ?? '')?.[1];
		expect(name, `a row under "${heading}" names nothing: ${line}`).toBeTruthy();
		const drawn = /`([^`]+\.svelte)`/.exec(cells[cells.length - 2] ?? '')?.[1] ?? null;
		return { name: name as string, drawnBy: drawn };
	});
}

function typesOnThePage(): Listed[] {
	return listedUnder('The chart types a panel is built from');
}

function houseStyleOnThePage(): Listed[] {
	return listedUnder('The house style every chart type draws with');
}

function declaredColumns(expression: ts.Expression | undefined, tree: ts.SourceFile, seen = new Set<string>()): string[] | null {
	if (expression === undefined) return null;
	if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isParenthesizedExpression(expression)) {
		return declaredColumns(expression.expression, tree, seen);
	}
	if (ts.isPropertyAccessExpression(expression) && expression.name.text === 'columns') {
		const query = declaredPanelQuery(expression.expression, tree);
		return query === null ? null : declaredColumns(query.columns, query.tree, seen);
	}
	if (ts.isArrayLiteralExpression(expression)) {
		const columns: string[] = [];
		for (const element of expression.elements) {
			if (ts.isStringLiteral(element)) columns.push(element.text);
			else if (ts.isSpreadElement(element)) {
				const spread = declaredColumns(element.expression, tree, new Set(seen));
				if (spread === null) return null;
				columns.push(...spread);
			} else return null;
		}
		return columns;
	}
	if (!ts.isIdentifier(expression)) return null;
	const key = `${tree.fileName}:${expression.text}`;
	if (seen.has(key)) return null;
	seen.add(key);
	for (const statement of tree.statements) {
		if (ts.isVariableStatement(statement)) {
			const declaration = statement.declarationList.declarations.find((entry) => ts.isIdentifier(entry.name) && entry.name.text === expression.text);
			if (declaration) return declaredColumns(declaration.initializer, tree, seen);
		}
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings)) continue;
		const imported = bindings.elements.find((entry) => entry.name.text === expression.text);
		if (!imported) continue;
		const resolved = ts.resolveModuleName(statement.moduleSpecifier.text, tree.fileName, {
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			baseUrl: frontend,
			paths: { '$lib/*': ['src/lib/*'] }
		}, ts.sys).resolvedModule;
		if (!resolved) return null;
		const module = ts.createSourceFile(resolved.resolvedFileName, readFileSync(resolved.resolvedFileName, 'utf8'), ts.ScriptTarget.Latest, true);
		return declaredColumns(ts.factory.createIdentifier((imported.propertyName ?? imported.name).text), module, seen);
	}
	return null;
}

interface SymbolOrigin {
	readonly tree: ts.SourceFile;
	readonly name: string;
	readonly value?: ts.Expression;
	readonly imported: boolean;
}

function unwrapped(expression: ts.Expression): ts.Expression {
	if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) ||
		ts.isParenthesizedExpression(expression) || ts.isAwaitExpression(expression)) return unwrapped(expression.expression);
	return expression;
}

function importedModule(expression: ts.Expression, tree: ts.SourceFile, seen = new Set<string>()): ts.SourceFile | null {
	const value = unwrapped(expression);
	if (ts.isCallExpression(value) && value.expression.kind === ts.SyntaxKind.ImportKeyword &&
		value.arguments[0] && ts.isStringLiteralLike(value.arguments[0])) return resolveSource(value.arguments[0].text, tree);
	if (!ts.isIdentifier(value)) return null;
	const key = `${tree.fileName}:${value.text}`;
	if (seen.has(key)) return null;
	seen.add(key);
	for (const statement of tree.statements) {
		if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
			const bindings = statement.importClause?.namedBindings;
			if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === value.text) {
				return resolveSource(statement.moduleSpecifier.text, tree);
			}
		}
	}
	const declaration = variableNamed(value.text, tree);
	return declaration?.initializer ? importedModule(declaration.initializer, tree, seen) : null;
}

function variableNamed(name: string, tree: ts.SourceFile): ts.VariableDeclaration | undefined {
	let found: ts.VariableDeclaration | undefined;
	function visit(node: ts.Node): void {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) found ??= node;
		ts.forEachChild(node, visit);
	}
	visit(tree);
	return found;
}

function symbolOrigin(expression: ts.Expression, tree: ts.SourceFile, seen = new Set<string>()): SymbolOrigin | null {
	const value = unwrapped(expression);
	const key = `${tree.fileName}:${value.pos >= 0 ? value.getText(tree) : ts.isIdentifier(value) ? value.text : ''}`;
	if (seen.has(key)) return null;
	seen.add(key);
	if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
		const name = ts.isPropertyAccessExpression(value) ? value.name.text :
			value.argumentExpression && ts.isStringLiteralLike(value.argumentExpression) ? value.argumentExpression.text : null;
		const module = importedModule(value.expression, tree);
		return name && module ? exportedSymbol(name, module, seen) :
			name === 'sliceOnce' ? { tree, name, imported: false } : null;
	}
	if (!ts.isIdentifier(value)) return null;
	for (const statement of tree.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings)) continue;
		const imported = bindings.elements.find((entry) => entry.name.text === value.text && !entry.isTypeOnly);
		if (!imported || statement.importClause?.isTypeOnly) continue;
		const module = resolveSource(statement.moduleSpecifier.text, tree);
		return module ? exportedSymbol((imported.propertyName ?? imported.name).text, module, seen) : null;
	}
	const variable = variableNamed(value.text, tree);
	if (variable?.initializer) {
		const alias = unwrapped(variable.initializer);
		if (ts.isIdentifier(alias) || ts.isPropertyAccessExpression(alias) || ts.isElementAccessExpression(alias)) {
			return symbolOrigin(alias, tree, seen);
		}
		return { tree, name: value.text, value: variable.initializer, imported: false };
	}
	const identifier = value.text;
	let origin: SymbolOrigin | null = null;
	function visit(node: ts.Node): void {
		if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer) {
			const binding = node.name.elements.find((entry) => ts.isIdentifier(entry.name) && entry.name.text === identifier);
			const module = binding && importedModule(node.initializer, tree);
			if (binding && module) origin = exportedSymbol((binding.propertyName ?? binding.name).getText(tree), module, seen);
		}
		ts.forEachChild(node, visit);
	}
	visit(tree);
	return origin;
}

function exportedSymbol(name: string, tree: ts.SourceFile, seen: Set<string>): SymbolOrigin {
	for (const statement of tree.statements) {
		if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
			const clause = statement.exportClause;
			const entry = clause && ts.isNamedExports(clause) ? clause.elements.find((item) => item.name.text === name) : undefined;
			if (entry || !clause) {
				const module = resolveSource(statement.moduleSpecifier.text, tree);
				if (module) {
					const key = `${module.fileName}:${name}`;
					if (!seen.has(key)) {
						seen.add(key);
						return exportedSymbol(entry ? (entry.propertyName ?? entry.name).text : name, module, seen);
					}
				}
			}
		}
	}
	return { tree, name, value: variableNamed(name, tree)?.initializer, imported: true };
}

function declaredPanelQuery(expression: ts.Expression, tree: ts.SourceFile): {
	readonly tree: ts.SourceFile; readonly columns: ts.Expression;
} | null {
	const origin = symbolOrigin(expression, tree);
	if (!origin?.imported || !/\/console\/queries\/(?:judgement|machine|model|operations|pipelines|queue-wait|shared|voices)\.ts$/.test(origin.tree.fileName.replaceAll('\\', '/')) ||
		!origin.value) return null;
	const queryTree = origin.tree;
	let satisfied = false;
	function visit(node: ts.Node): void {
		if (ts.isSatisfiesExpression(node) && ts.isTypeReferenceNode(node.type) && ts.isIdentifier(node.type.typeName)) {
			const typeName = node.type.typeName.text;
			satisfied = queryTree.statements.some((statement) => {
				if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
				const bindings = statement.importClause?.namedBindings;
				const module = resolveSource(statement.moduleSpecifier.text, queryTree);
				return !!module && /\/console\/queries\/window\.ts$/.test(module.fileName.replaceAll('\\', '/')) &&
					!!bindings && ts.isNamedImports(bindings) && bindings.elements.some((entry) =>
						entry.name.text === typeName &&
						(entry.propertyName ?? entry.name).text === 'PanelQuery');
			});
		}
		ts.forEachChild(node, visit);
	}
	visit(origin.value);
	const object = unwrapped(origin.value);
	if (!satisfied || !ts.isObjectLiteralExpression(object)) return null;
	const columns = object.properties.find((entry) => ts.isPropertyAssignment(entry) && entry.name.getText(origin.tree) === 'columns');
	return columns && ts.isPropertyAssignment(columns) ? { tree: origin.tree, columns: columns.initializer } : null;
}

function panelQueryErrors(file: string, source: string): string[] {
	const tree = scriptTree(file, source);
	const errors: string[] = [];
	const window = file.replaceAll('\\', '/') === 'src/lib/console/queries/window.ts';
	function visit(node: ts.Node): void {
		if (ts.isCallExpression(node)) {
			const origin = symbolOrigin(node.expression, tree);
			const call = unwrapped(node.expression);
			const name = ts.isIdentifier(call) ? call.text : ts.isPropertyAccessExpression(call) ? call.name.text :
				ts.isElementAccessExpression(call) && call.argumentExpression && ts.isStringLiteralLike(call.argumentExpression) ? call.argumentExpression.text : '';
			const door = origin?.name === 'slice' && /\/data\/(?:ledger|slice)\.ts$/.test(origin.tree.fileName.replaceAll('\\', '/'));
			const dynamicDoor = ts.isElementAccessExpression(call) && !ts.isStringLiteralLike(call.argumentExpression) &&
				importedModule(call.expression, tree)?.fileName.replaceAll('\\', '/').endsWith('/data/ledger.ts');
			if (!window && (door || dynamicDoor)) {
				errors.push(`${file}: only queries/window.ts may call the ledger slice`);
			}
			if (name === 'sliceOnce' || origin?.name === 'sliceOnce') {
				const query = node.arguments[0] && declaredPanelQuery(node.arguments[0], tree);
				const columns = query ? declaredColumns(query.columns, query.tree) : null;
				if (columns === null || columns.includes('*')) errors.push(`${file}: sliceOnce needs an imported declared PanelQuery with explicit columns`);
			}
		}
		ts.forEachChild(node, visit);
	}
	visit(tree);
	return errors;
}

test('gate 10 accepts declared imported queries, not direct slices or fabricated questions', () => {
	const file = 'src/lib/console/machine/guard.ts';
	for (const source of [
		"import { slice as ask } from '$lib/data/ledger'; ask('scores', {});",
		"import * as ledger from '$lib/data/ledger'; ledger.slice('scores', {});",
		"const { slice: ask } = await import('$lib/data/ledger'); ask('scores', {});",
		"const ledger = await import('$lib/data/ledger'); ledger['slice']('scores', {});",
		"const ledger = await import('$lib/data/ledger'); ledger[chosen]('scores', {});"
	]) expect(panelQueryErrors(file, source)).toHaveLength(1);
	for (const source of [
		"import { sliceOnce as ask } from '$lib/console/queries/window'; import { platformMixQuery as question } from '$lib/console/queries/machine'; ask(question, range);",
		"import * as queries from '$lib/console/queries/machine'; window.sliceOnce(queries.platformMixQuery, range);",
		"import { platformMixQuery } from '$lib/console/queries/machine'; const ask = window.sliceOnce; ask(platformMixQuery, range);",
		"const { platformMixQuery: question } = await import('$lib/console/queries/machine'); window.sliceOnce(question, range);",
		"import { sliceFromDisk } from '$lib/server/ledger-disk'; sliceFromDisk('scores', {}); const rows = [1, 2].slice(0, 1);",
		"const { slice: arraySlice } = Array.prototype; arraySlice.call([1, 2], 0, 1);"
	]) expect(panelQueryErrors(file, source)).toEqual([]);
	for (const argument of ["{ name: 'madeUp', columns: ['date'] }", "{ ...queries.platformMixQuery, columns: ['*'] }", 'undeclared', 'queries[chosen]']) {
		expect(panelQueryErrors(file, `import * as queries from '$lib/console/queries/machine'; window.sliceOnce(${argument}, range);`)).toHaveLength(1);
	}
	const tree = scriptTree(file, "import { platformMixQuery } from '$lib/console/queries/machine'; const columns = platformMixQuery.columns;");
	const declaration = variableNamed('columns', tree)!;
	expect(declaredColumns(declaration.initializer, tree)).toContain('fingerprint');
	expect(panelQueryErrors('src/lib/console/queries/window.ts', "import { slice } from '$lib/data/ledger'; slice('scores', {});")).toEqual([]);
});

test('gate 10 names every console slice and checks the declared query at each sliceOnce', () => {
	expect(drawnSourceFiles().flatMap((file) => panelQueryErrors(file, readSource(file)))).toEqual([]);
});

test('the query-column guard resolves static arrays and keeps wildcard and unknown expressions visible', () => {
	const tree = ts.createSourceFile(path.join(frontend, 'guard.ts'), `
		import { FLEET_COLUMNS as imported } from '$lib/charts/fleet';
		const literal = ['date', 'job'] as const;
		const wildcard = [...literal, '*'];
		const dynamic = chooseColumns();
		const cycle = cycle;
	`, ts.ScriptTarget.Latest, true);
	const columns = (name: string) => declaredColumns(ts.factory.createIdentifier(name), tree);
	expect(columns('literal')).toEqual(['date', 'job']);
	expect(columns('wildcard')).toEqual(['date', 'job', '*']);
	expect(columns('dynamic')).toBeNull();
	expect(columns('cycle')).toBeNull();
	expect(columns('imported')).toContain('date');
	expect(columns('imported')).not.toContain('*');
});

test.describe('documented chart modules', () => {
	test('every listed type has its module', () => {
		const types = typesOnThePage();
		const house = houseStyleOnThePage();
		expect(types.length, 'the page lists no chart types').toBeGreaterThan(0);
		expect(house.length, 'the page lists no house style').toBeGreaterThan(0);
		const listed = new Set([...types.map((type) => type.name), ...house.map((module) => module.name.replace(/\.ts$/, ''))]);
		expect(listed.size, 'the page lists one name twice').toBe(types.length + house.length);

		// Every miss at once, so one run names every module to list or to write.
		const unwritten = [
			...types.filter((type) => !existsSync(path.join(vocabulary, `${type.name}.ts`))).map((type) => type.name),
			...house.filter((module) => !existsSync(path.join(vocabulary, module.name))).map((module) => module.name)
		];
		expect(unwritten, 'listed on the vocabulary page with no module under charts/d3/').toEqual([]);
	});

	test('every drawing component named on the page exists', () => {
		const rows = [...typesOnThePage(), ...houseStyleOnThePage()];
		const named = new Set(rows.flatMap((row) => (row.drawnBy === null ? [] : [row.drawnBy])));
		const missing = [...named].filter(
			(drawn) => !existsSync(drawn.includes('/') ? path.join(repo, drawn) : path.join(vocabulary, drawn))
		);
		expect(missing, 'named on the vocabulary page as what draws a type, and not there').toEqual([]);
	});
});

test('timing bubbles keep exact comparisons when colour saturates and distinguish absent readings', () => {
	const dates = Array.from({ length: 5 }, (_, index) => ({
		date: `2026-11-2${index}`, label: `${20 + index} Nov`, settingsChange: false
	}));
	const changes = [-0.25, 1, 0, null, null];
	const drawing = timingBubbles(dates, [{ label: '101-160', cells: changes.map((change, index) => ({
		measured: index < 4, change,
		facts: factsOf(dates[index].date, [{ label: 'Difference', value: change, format: (value) => `${value * 100}%` }], 'Not measured')
	})) }], 0.25)!;
	const [faster, slower, typical, thin, missing] = drawing.rows[0].marks;
	expect(faster).toMatchObject({ state: 'faster', diameterShare: 0.5, colourShare: 1 });
	expect(slower).toMatchObject({ state: 'slower', diameterShare: 1, colourShare: 1 });
	expect(drawing.records[1].facts[0].value).toBe('100%');
	expect([typical.state, thin.state, missing.state]).toEqual(['typical', 'uncompared', 'missing']);
});

test('timing date strips keep all dates in order when the plot narrows', () => {
	const label = 64, day = 44;
	const wide = timingDateStrips(14, 700, label, day);
	const phone = timingDateStrips(14, 324, label, day);
	expect(wide).toHaveLength(1);
	expect(phone.length).toBeGreaterThan(1);
	expect(phone.flat()).toEqual(wide[0]);
	expect(phone.every((strip) => label + strip.length * day <= 324)).toBe(true);
});

test.describe('the house style', () => {
	const box = frame(400, 200);

	test('a scale reads its range from the frame, and up the page for a value', () => {
		expect(linearScale([0, 10], box, 'y').range()).toEqual([box.bottom, box.top]);
		expect(linearScale([0, 10], box, 'x').range()).toEqual([box.left, box.right]);
		const band = bandScale(['a', 'b'], box, 'x', 0.2);
		expect(band('a')).toBeGreaterThanOrEqual(box.left);
		expect((band('b') ?? 0) + band.bandwidth()).toBeLessThanOrEqual(box.right);
	});

	test('the time scale rounds and ticks on UTC midnights wherever it runs', () => {
		const starting = Intl.DateTimeFormat().resolvedOptions().timeZone;
		// Half an hour off a whole hour, so a local midnight can never pass for a UTC one.
		inZone('Asia/Kolkata', () => {
			const scale = timeScale([Date.UTC(2026, 8, 1, 5, 30), Date.UTC(2026, 8, 3, 17, 0)], box).nice();
			expect(scale.domain()[0].toISOString()).toBe('2026-09-01T00:00:00.000Z');
			for (const tick of scale.ticks(3)) expect(tick.getUTCHours(), tick.toISOString()).toBe(0);
		});
		expect(Intl.DateTimeFormat().resolvedOptions().timeZone, 'the zone the run started in did not come back, so later tests in this worker run in India time').toBe(starting);
	});

	test('a value axis starts at zero, prints one precision, and never a non-ASCII minus', () => {
		const axis = valueAxis([-0.4, 1.2], box, { along: 'y', ticks: 4 });
		expect(axis.domain[0]).toBeLessThanOrEqual(-0.4);
		const texts = axis.ticks.map((tick) => tick.text).filter((text) => text !== '');
		expect(texts.every((text) => /^-?[\d,]+(?:\.\d+)?$/.test(text)), texts.join(' ')).toBe(true);
		expect(texts.join('')).not.toMatch(/[^\x20-\x7e]/);
		const positive = valueAxis([3, 9], box, { along: 'x', ticks: 4 });
		expect(positive.domain[0]).toBe(0);
		expect(valueAxis([3, 9], box, { along: 'x', ticks: 4, zero: false }).domain[0]).toBeGreaterThan(0);
	});

	test('an upright axis keeps a line of air between two labels', () => {
		const short = frame(400, 120);
		const axis = valueAxis([0, 100], short, { along: 'y', ticks: 10 });
		const drawn = axis.ticks.filter((tick) => tick.text !== '');
		expect(drawn.length).toBeGreaterThan(1);
		expect(drawn.length).toBeLessThan(axis.ticks.length);
		for (let at = 1; at < drawn.length; at += 1) {
			expect(Math.abs(drawn[at].at - drawn[at - 1].at)).toBeGreaterThanOrEqual(AXIS_LABEL_PX + AXIS_LABEL_GAP_PX);
		}
	});

	test('the machine colours keep the one reserved grey, not a second', () => {
		expect(RESERVED_GREY).toBe(UNRECORDED_STOP);
	});

	test('an ordered ramp is one token in steps, cut over the whole record', () => {
		const record = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
		const ramp = orderedRamp(record, 5, '--chart-1', 0.4);
		expect(ramp).not.toBeNull();
		if (ramp === null) return;
		expect(ramp.colours).toHaveLength(5);
		expect(ramp.colours[4]).toBe('var(--chart-1)');
		expect(ramp.colours.every((colour) => colour.includes('var(--chart-1)'))).toBe(true);
		expect(ramp.colours.join(' ')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		// The weakest step carries the floor of the hue, and the rest rise evenly.
		expect(ramp.colours.slice(0, 4).map((colour) => Number(/ (\d+)%/.exec(colour)?.[1]))).toEqual([40, 55, 70, 85]);
		expect(ramp.cuts).toHaveLength(4);
		expect(ramp.stepOf(1)).toBe(1);
		expect(ramp.stepOf(10)).toBe(5);
		expect(orderedRamp([], 5, '--chart-1', 0.4)).toBeNull();
		expect(() => orderedRamp(record, 0, '--chart-1', 0.4)).toThrow(/whole number of steps/);
		expect(() => orderedRamp(record, 5, '--chart-1', 1)).toThrow(/not all of it/);
	});

	test('the absent hatch takes its angle from the caller and shows the page between its stripes', () => {
		const hatch = absentHatch({ degrees: 30, gapPx: 3, linePx: 1 });
		expect(hatch.background).toContain('30deg');
		expect(hatch.background).toContain('transparent');
		expect(hatch.ink).toBe(`var(--chart-${UNRECORDED_STOP})`);
		expect(hatch.tile).toEqual({ size: 4, transform: 'rotate(30)' });
		expect(() => absentHatch({ degrees: 45, gapPx: 0, linePx: 1 })).toThrow(/wider than nothing/);
	});

	test('motion is one duration and one easing from the tokens, and none at all when reduced', () => {
		expect(transition(['opacity', 'transform'], false)).toBe(
			'opacity var(--dur-base) var(--ease-standard), transform var(--dur-base) var(--ease-standard)'
		);
		expect(transition(['opacity'], true)).toBe('none');
		expect(() => transition(['width'], false)).toThrow(/does not animate "width"/);
		expect(prefersReducedMotion((query) => ({ matches: query === REDUCED_MOTION_QUERY }))).toBe(true);
		expect(prefersReducedMotion(() => ({ matches: false }))).toBe(false);
		expect(prefersReducedMotion(undefined)).toBe(true);
	});

	test('every nothing but a wait says what it is, and only a failure takes a hue', () => {
		expect(emptyState('loading')).toEqual({ kind: 'loading', shimmer: true, tone: 'neutral', sentence: null });
		expect(emptyState('unreachable', 'September 2026 did not arrive.').tone).toBe('warn');
		for (const kind of ['quiet', 'missing', 'too-few'] as const) {
			expect(emptyState(kind, 'Said.').tone).toBe('neutral');
		}
		expect(() => emptyState('quiet', ' ')).toThrow(/says so in words/);
		expect(tooFewSentence(42, 160, 'readings')).toBe(
			'Only 42 of the 160 readings this chart needs are in this window, so it is not drawn.'
		);
		expect(tooFewSentence(1, 3, 'subjects')).toContain('is in this window');
	});
});

test.describe('the nine types', () => {
	const box = frame(400, 200);

	test('rankedList ranks by magnitude, caps, and measures every part against one divisor', () => {
		const ranked = rankedList(
			[
				{ label: 'b', value: 4, segments: [{ label: 'x', value: 1 }, { label: 'y', value: 3 }] },
				{ label: 'a', value: 8 },
				{ label: 'c', value: 2 }
			],
			{ max: 2 }
		);
		expect(ranked?.rows.map((row) => row.label)).toEqual(['a', 'b']);
		expect(ranked?.max).toBe(8);
		expect(ranked?.hidden).toBe(1);
		expect(ranked?.rows[1].segments.map((part) => [part.start, part.size])).toEqual([
			['0.0000%', '12.5000%'],
			['12.5000%', '37.5000%']
		]);
		expect(rankedList([{ label: 'a', value: 0 }], {})).toBeNull();
		expect(() => rankedList([{ label: 'a', value: 1, segments: [{ label: 'x', value: 2 }] }], {})).toThrow(/more than its/);
		expect(() => rankedList([{ label: 'a', value: 1 }, { label: 'a', value: 2 }], {})).toThrow(/names each thing once/);
	});

	const lines: SeriesInput[] = [
		{
			label: 'first',
			token: '--chart-1',
			points: [
				{ date: '2026-09-01', value: 2 },
				{ date: '2026-09-02', value: null },
				{ date: '2026-09-03', value: 4 },
				{ date: '2026-09-04', value: 5 }
			]
		},
		{ label: 'second', token: '--chart-2', points: [{ date: '2026-09-02', value: 3 }] }
	];

	test('dateSeries curves through measured positions, breaks at gaps and keeps lone readings as dots', () => {
		const points = [2, 0, 4, null, 0, null, 4, 5].map((value, index) => ({
			date: `2026-09-0${index + 1}`, value
		}));
		const series = dateSeries([{ ...lines[0], points }, lines[1]], { frame: box, density: 6, valueTicks: 4, padding: 0.2 })!;
		const [first, second] = series.lines;
		const commands = [...first.path.matchAll(/([MCL])([^MCL]+)/g)];
		expect(commands.map(([, command]) => command)).toEqual(['M', 'C', 'C', 'M', 'L']);
		expect(first.points.filter((point) => point.alone)).toMatchObject([{ date: '2026-09-05', value: 0 }]);
		expect(second.path).toBe('');
		expect(second.points[0].alone).toBe(true);
		const connected = [0, 1, 2, 6, 7];
		for (const [at, [, , coordinates]] of commands.entries()) {
			const [x, y] = coordinates.split(',').slice(-2).map(Number);
			expect(x).toBeCloseTo(series.columns[connected[at]], 3);
			expect(y).toBeCloseTo(series.axis.scale(points[connected[at]].value!), 3);
		}
		expect(dateSeries([{ label: 'none', token: '--chart-1', points: [{ date: '2026-09-01', value: null }] }], {
			frame: box,
			density: 6,
			valueTicks: 4,
			padding: 0.2
		})).toBeNull();
	});

	test('dateSeries stacks a day into one bar and draws no segment for a missing reading', () => {
		const series = dateSeries(lines, { frame: box, stacked: true, density: 6, valueTicks: 4, padding: 0.2 });
		expect(series?.lines).toEqual([]);
		expect(series?.bars.map((bar) => `${bar.label} ${bar.date}`)).toEqual([
			'first 2026-09-01',
			'first 2026-09-03',
			'first 2026-09-04',
			'second 2026-09-02'
		]);
		expect(series?.axis.domain[1]).toBeGreaterThanOrEqual(5);
		const negative: SeriesInput[] = [{ label: 'n', token: '--chart-1', points: [{ date: '2026-09-01', value: -1 }] }];
		expect(() => dateSeries(negative, { frame: box, stacked: true, density: 6, valueTicks: 4, padding: 0 })).toThrow(/negative/);
	});

	test('distribution draws nothing under its floor and names the floor it missed', () => {
		const few = [1, 2, 3];
		expect(distribution(few, { frame: box, minValues: 160, valueTicks: 5 })).toBeNull();
		expect(distributionShortfall(few, { minValues: 160 })).toContain('Only 3 of the 160 readings');
		const many = Array.from({ length: 40 }, (_, index) => index % 10);
		const shape = distribution(many, { frame: box, minValues: 20, valueTicks: 5, rules: [{ at: 12, label: 'limit' }] });
		expect(shape?.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(40);
		expect(shape?.bins.at(-1)?.share).toBe(100);
		expect(shape?.x.domain[1]).toBeGreaterThanOrEqual(12);
		expect(shape?.rules[0].x).toBeLessThanOrEqual(box.right);
		expect(distributionShortfall(many, { minValues: 20 })).toBeNull();
	});

	test('partsOfOne stacks parts in one order, and overlapping parts are brackets with no total', () => {
		const rows = [
			{ label: 'r1', parts: [{ label: 'late', value: 1 }, { label: 'early', value: 3 }] },
			{ label: 'r2', parts: [{ label: 'early', value: 2 }] }
		];
		const stacked = partsOfOne(rows, { order: ['early', 'late'] });
		expect(stacked?.max).toBe(4);
		expect(stacked?.rows[0].segments.map((part) => [part.label, part.start])).toEqual([
			['early', '0.0000%'],
			['late', '75.0000%']
		]);
		expect(stacked?.rows[0].total).toBe(4);
		const overlapping = partsOfOne(rows, { order: ['early', 'late'], overlapping: true });
		expect(overlapping?.rows[0].total).toBeNull();
		expect(overlapping?.rows[0].segments.every((part) => part.start === '0.0000%')).toBe(true);
		expect(stacked?.key.map((part) => part.token)).not.toContain(`--chart-${UNRECORDED_STOP}`);
		expect(() => partsOfOne([{ label: 'r', parts: [{ label: 'other', value: 1 }] }], { order: ['early'] })).toThrow(/does not name/);
		expect(partsOfOne([{ label: 'r', parts: [{ label: 'early', value: 0 }] }], { order: ['early'] })).toBeNull();
	});

	test('a stack can repeat category hues beyond the distinct palette without using the absence token', () => {
		const order = Array.from({ length: UNRECORDED_STOP }, (_, index) => `part-${index + 1}`);
		const tokens = order.map((_, index) => PALETTE[index % (UNRECORDED_STOP - 1)]);
		const geometry = partsOfOne(
			[{ label: 'whole', parts: order.map((label) => ({ label, value: 1 })) }],
			{ order, tokens }
		);
		expect(geometry?.rows[0].segments.map((segment) => segment.label)).toEqual(order);
		expect(geometry?.key.map((part) => part.token)).toEqual(tokens);
		expect(geometry?.key.at(-1)?.token).toBe(geometry?.key[0].token);
		expect(geometry?.key.map((part) => part.token)).not.toContain(`--chart-${UNRECORDED_STOP}`);
		expect(() => partsOfOne(
			[{ label: 'whole', parts: order.map((label) => ({ label, value: 1 })) }],
			{ order, tokens: tokens.slice(0, -1) }
		)).toThrow(/one colour for each/);
	});

	test('tileStrip keeps three states and never passes an absence off as a quiet day', () => {
		const strip = tileStrip(
			[
				{ date: '2026-09-03', state: 'fired', reading: 9 },
				{ date: '2026-09-01', state: 'absent' },
				{ date: '2026-09-02', state: 'quiet', reading: 1 },
				{ date: '2026-09-04', state: 'fired', reading: 12 }
			],
			{ thresholds: [5, 10] }
		);
		expect(strip?.tiles.map((tile) => tile.state)).toEqual(['absent', 'quiet', 'fired', 'fired']);
		expect(strip?.counts).toEqual({ quiet: 1, fired: 2, absent: 1 });
		expect(strip?.worst?.date).toBe('2026-09-04');
		expect(tileStrip([{ date: '2026-09-01', state: 'absent' }], { thresholds: [5, 10] })).toBeNull();
		expect(() => tileStrip([{ date: '2026-09-01', state: 'quiet', reading: 7 }], { thresholds: [5, 10] })).toThrow(/marked quiet/);
		expect(() => tileStrip([], { thresholds: [10, 5] })).toThrow(/sits above/);
	});

	test('paired blanks the one row under the attempts floor and draws the rest', () => {
		const rows: PairedInput[] = [
			{ label: 'speed', before: 10, after: 12, attempts: { before: 20, after: 20 } },
			{ label: 'thin', before: 10, after: 30, attempts: { before: 2, after: 20 } }
		];
		const shape = paired(rows, { minAttempts: 5 });
		expect(shape?.rows[0].percent).toBeCloseTo(120, 9);
		expect(shape?.rows[0].at).toBeGreaterThan(0.5);
		expect(shape?.rows[1].at).toBeNull();
		expect(shape?.rows[1].reason).toContain('Fewer than 5 attempts before the change');
		expect(shape?.half, 'the thin row does not widen the axis it is not drawn on').toBe(25);
		const short = rows.map((row) => ({ ...row, attempts: { before: 1, after: 1 } }));
		expect(paired(short, { minAttempts: 5 })).toBeNull();
		expect(pairedShortfall(short, { minAttempts: 5 })).toContain('fewer than 5 attempts');
		expect(pairedShortfall(rows, { minAttempts: 5 })).toBeNull();
	});

	test('overlapTimeline puts every lane on one clock and counts the most in flight at once', () => {
		const shape = overlapTimeline([
			{ id: 'b', source: 's', shard: 1, startMs: 1000, steps: [{ label: 'read', ms: 500 }] },
			{ id: 'a', source: 's', shard: 0, startMs: 0, steps: [{ label: 'fetch', ms: 1000 }, { label: 'write', ms: 1000 }] }
		]);
		expect(shape?.startMs).toBe(0);
		expect(shape?.endMs).toBe(2000);
		expect(shape?.lanes.map((lane) => lane.id)).toEqual(['a', 'b']);
		expect(shape?.lanes[0].steps.map((step) => [step.left, step.width])).toEqual([
			['0.0000%', '50.0000%'],
			['50.0000%', '50.0000%']
		]);
		expect(shape?.peak).toBe(2);
		expect(overlapTimeline([])).toBeNull();
	});

	const funnel: FlowStageInput[] = [
		{ label: 'Reached', arrived: 100, left: 60, drops: [{ label: 'Answered in words', count: 40 }] },
		{ label: 'Asked', arrived: 60, left: 50, drops: [{ label: 'Drew nothing', count: 10 }, { label: 'Zero', count: 0 }] },
		{ label: 'Published', arrived: 50, left: 50, drops: [] }
	];

	test('flow shares one top edge, and a drop lands in the column after its own stage', () => {
		const shape = flow(funnel, { narrow: false, frame: box, nodeWidth: 10, nodeGap: 8 });
		expect(shape?.kind).toBe('diagram');
		if (shape?.kind !== 'diagram') return;
		const stages = shape.nodes.filter((node) => !node.drop);
		expect(stages.every((node) => node.y === box.top)).toBe(true);
		const first = shape.nodes.find((node) => node.label === 'Answered in words');
		expect(first?.column, 'a first-stage drop sits beside the stage that lost it').toBe(1);
		expect(shape.nodes.some((node) => node.label === 'Zero'), 'a branch of zero is not a branch').toBe(false);
		const leaving = shape.ribbons.filter((ribbon) => ribbon.from === 'Reached').reduce((sum, ribbon) => sum + ribbon.value, 0);
		expect(leaving).toBe(100);
		expect(stages[0].height).toBeCloseTo((stages[1].height ?? 0) + (first?.height ?? 0), 6);
	});

	test('flow returns the stepped list from the same call, and lists counts that are not one flow', () => {
		const narrow = flow(funnel, { narrow: true, frame: box, nodeWidth: 10, nodeGap: 8 });
		expect(narrow?.kind).toBe('stepped');
		if (narrow?.kind === 'stepped') {
			expect(narrow.note).toBeNull();
			expect(narrow.stages.map((stage) => stage.share)).toEqual([100, 60, 50]);
		}
		const gained = funnel.map((stage, index) => (index === 1 ? { ...stage, arrived: 70, left: 60 } : stage));
		const listed = flow(gained, { narrow: false, frame: box, nodeWidth: 10, nodeGap: 8 });
		expect(listed?.kind).toBe('stepped');
		if (listed?.kind === 'stepped') expect(listed.note).toContain('not one flow');
		expect(flow([{ label: 'none', arrived: 0, left: 0, drops: [] }], { narrow: false, frame: box, nodeWidth: 10, nodeGap: 8 })).toBeNull();
	});

	test('pairedScatter needs both floors, and has nowhere to put a trend line', () => {
		const points: ScatterInput[] = Array.from({ length: 12 }, (_, index) => ({
			label: `kind-${index % 3}`,
			x: index,
			y: index * 2
		}));
		expect(pairedScatter(points.slice(0, 4), { frame: box, minRows: 10, minSubjects: 3, valueTicks: 4 })).toBeNull();
		expect(pairedScatterShortfall(points.slice(0, 4), { minRows: 10, minSubjects: 3 })).toContain('Only 4 of the 10 readings');
		const oneKind = points.map((point) => ({ ...point, label: 'kind-0' }));
		expect(pairedScatter(oneKind, { frame: box, minRows: 10, minSubjects: 3, valueTicks: 4 })).toBeNull();
		expect(pairedScatterShortfall(oneKind, { minRows: 10, minSubjects: 3 })).toContain('Only 1 of the 3 subjects');
		const shape = pairedScatter(points, { frame: box, minRows: 10, minSubjects: 3, valueTicks: 4 });
		expect(Object.keys(shape ?? {}).sort()).toEqual(['frame', 'marks', 'subjects', 'x', 'y']);
		expect(shape?.marks).toHaveLength(12);
		expect(shape?.subjects).toEqual(['kind-0', 'kind-1', 'kind-2']);
	});
});

test.describe('run sequence geometry', () => {
	const options: RunSeriesOptions = {
		frame: frame(400, 220), density: 6, valueTicks: 4, number_format: numberFormat,
		rule: { declined: 'This reading compares recorded runs, not a settings change.' },
		notMeasured: 'No paired token reading.'
	};
	const traces = (values: readonly (number | null)[]) => [
		{ label: 'Read', token: '--chart-1' as const, dashed: false, values, format: (value: number) => `${value} tokens` }
	];

	test('numeric run order preserves same-day columns, null gaps, zero and the newest unmeasured rest', () => {
		const geometry = runSeries([
			{ date: '2026-09-01', runId: '2026-09-01-10', events: [{ label: 'Measured articles', value: '0 of 2 recorded; partial coverage', swatch: null }] },
			{ date: '2026-09-01', runId: '2026-09-01-2' },
			{ date: '2026-09-01', runId: '2026-09-01-1' }
		], traces([null, 0, 12344.5]), options);
		expect(geometry?.runs.map((run) => run.runId)).toEqual(['2026-09-01-1', '2026-09-01-2', '2026-09-01-10']);
		expect(new Set(geometry?.columns).size).toBe(3);
		expect(geometry?.lines[0].points.map((point) => point.value)).toEqual([12344.5, 0]);
		expect(geometry?.readout.series[0].values).toEqual(['12344.5 tokens', '0 tokens', null]);
		expect(geometry?.readout.resting).toBe(2);
		expect(geometry?.readout.columns[2]).toBe('2026-09-01-10 | 2026-09-01 UTC');
		expect(geometry?.readout.events[2][0].value).toContain('0 of 2 recorded');
		expect(geometry?.ticks.filter((tick) => tick.text)).toHaveLength(1);
	});

	test('dense runs retain every observation and monotone interpolation stays within each measured interval', () => {
		const runs = Array.from({ length: 35 }, (_, index) => {
			const date = `2026-09-${String(1 + Math.floor(index / 5)).padStart(2, '0')}`;
			return { date, runId: `${date}-${[1, 2, 9, 10, 11][index % 5]}` };
		});
		const values = runs.map((_, index) => [7, 2, 10, 3, 5][index % 5]);
		const geometry = runSeries([...runs].reverse(), traces([...values].reverse()), options);
		if (geometry === null) throw new Error('Measured runs drew no geometry.');
		expect(geometry.runs).toEqual(runs);
		expect(new Set(geometry.columns).size).toBe(35);
		expect(geometry.lines[0].points).toHaveLength(35);
		expect(geometry.ticks.filter((tick) => tick.text).length).toBeLessThan(35);
		const commands = [...geometry.lines[0].path.matchAll(/([MC])([^MC]+)/g)];
		expect(commands.some((command) => command[1] === 'C')).toBe(true);
		let previous = Number.NaN;
		for (const command of commands) {
			const coordinates = command[2].split(',').map(Number);
			if (command[1] === 'M') {
				previous = coordinates[1];
				continue;
			}
			const end = coordinates[5];
			// D3 serializes SVG coordinates to three decimal places.
			for (const control of [coordinates[1], coordinates[3]]) {
				expect(control).toBeGreaterThanOrEqual(Math.min(previous, end) - 0.001);
				expect(control).toBeLessThanOrEqual(Math.max(previous, end) + 0.001);
			}
			previous = end;
		}
	});

	test('known gaps break paths and retain isolated values while invalid geometry is refused', () => {
		const runs = Array.from({ length: 7 }, (_, index) => ({ date: '2026-09-01', runId: `2026-09-01-${index + 1}` }));
		const geometry = runSeries(runs, traces([1, 2, null, 0, null, 4, 5]), options);
		expect(geometry?.lines[0].path.match(/M/g)).toHaveLength(2);
		expect(geometry?.lines[0].points.filter((point) => point.alone).map((point) => point.value)).toEqual([0]);
		expect(runSeries(runs, traces(runs.map(() => null)), options)).toBeNull();
		expect(runSeries([runs[0]], traces([0]), options)?.lines[0].points[0].value).toBe(0);
		expect(() => runSeries([runs[0], runs[0]], traces([1, 2]), options)).toThrow('repeats');
		expect(() => runSeries([runs[0]], traces([1, 2]), options)).toThrow('one reading per run');
		expect(() => runSeries([runs[0]], traces([Infinity]), options)).toThrow('finite');
		expect(() => runSeries([{ date: '2026-09-01', runId: 'invented' }], traces([1]), options)).toThrow('dated run number');
	});
});

test.describe('drawn by Svelte, rendered on the server', () => {
	const built = path.join(frontend, 'test-results', 'chart-vocabulary');
	const box = frame(400, 200);
	type Draw = (props: Record<string, unknown>) => string;
	const draw: Record<string, Draw> = {};

	/** One component compiled to a server module beside its siblings. A child
	 * component is compiled for real and its import pointed at the copy. */
	const compiled = serverCompiler(built);

	test.beforeAll(async () => {
		await compiled('src/lib/components/Reserved.svelte', 'Reserved', []);
		await compiled('src/lib/charts/d3/EmptyState.svelte', 'EmptyState', [
			['$lib/components/Reserved.svelte', './Reserved.server.mjs']
		]);
		await compiled('src/lib/components/ChartReadout.svelte', 'ChartReadout', []);
		await compiled('src/lib/components/Panel.svelte', 'Panel', []);
		await compiled('src/lib/icons/Icon.svelte', 'Icon', [
			['./generated', '$lib/icons/generated']
		]);
		await compiled('src/lib/components/ChoiceTiles.svelte', 'ChoiceTiles', [
			['$lib/icons/Icon.svelte', './Icon.server.mjs']
		]);
		for (const name of ['EmptyState', 'DateSeries', 'RunSeries', 'Distribution', 'PartsOfOne', 'TileStrip', 'Flow', 'PairedScatter', 'CutoffBubbles']) {
			const module =
				name === 'EmptyState'
					? path.join(built, 'EmptyState.server.mjs')
					: await compiled(`src/lib/charts/d3/${name}.svelte`, name, [
							['./EmptyState.svelte', './EmptyState.server.mjs'],
							['$lib/components/ChartReadout.svelte', './ChartReadout.server.mjs']
						]);
			const loaded = await import(pathToFileURL(module).href);
			draw[name] = (props) => render(loaded.default, { props }).body;
		}
		const panel = await compiled('src/lib/console/machine/ReadWritePanel.svelte', 'ReadWritePanel', [
			['$lib/components/Panel.svelte', './Panel.server.mjs'],
			['$lib/components/ChoiceTiles.svelte', './ChoiceTiles.server.mjs'],
			['$lib/charts/d3/RunSeries.svelte', './RunSeries.server.mjs']
		]);
		const loaded = await import(pathToFileURL(panel).href);
		draw.ReadWritePanel = (props) => render(loaded.default, { props }).body;
	});

	const sized = { name: 'test-chart', label: 'A chart under test', width: 400, height: 220 };

	test('a substituted route knob changes the token panel initial mode without changing its cohort', () => {
		const configured = routeConsoles();
		for (const [knob, metric, read, written] of [
			[0, 'total', 103, 204], [1, 'median', 2, 3]
		] as const) {
			const routes = routeConsolesFrom({ ...configured, machine: {
				...configured.machine, knobs: { ...configured.machine.knobs, read_write_default_metric: knob }
			} });
			const body = draw.ReadWritePanel({
				rows: [[1, 1], [2, 3], [100, 200]].map(([input_tokens, output_tokens], index) => ({
					date: '2026-09-01', run_id: '2026-09-01-1', item_id: `article-${index}`, input_tokens, output_tokens
				})),
				chart: chartConfig(), shell: BAND_UNREAD, start: '2026-09-01', end: '2026-09-01',
				windowDays: 1, initialMetric: readWriteMetricDefault(routes.machine.knobs.read_write_default_metric),
				history: null, historyRange: null, deviationRules: tokenDeviationRules(routes.machine.knobs)
			});
			expect(body).toContain(`data-token-metric="${metric}"`);
			expect(body).toContain(`data-token-measure="${metric}" data-selected="true"`);
			expect(body).toMatch(new RegExp(`data-run-marker="Read"[^>]*data-run-value="${read}"`));
			expect(body).toMatch(new RegExp(`data-run-marker="Written"[^>]*data-run-value="${written}"`));
			expect(body).toContain('3 of 3 recorded');
		}
	});

	test('the empty state keeps the chart height, and a wait is the only one with no words', () => {
		const waiting = draw.EmptyState({ ...sized, drawing: emptyState('loading') });
		expect(waiting).toContain('data-reserved="test-chart"');
		expect(waiting).not.toContain('empty-sentence');
		const failed = draw.EmptyState({ ...sized, drawing: emptyState('unreachable', 'September 2026 did not arrive.') });
		expect(failed).toContain('data-tone="warn"');
		expect(failed).toContain('September 2026 did not arrive.');
		const few = draw.EmptyState({ ...sized, drawing: emptyState('too-few', tooFewSentence(3, 160, 'readings')) });
		expect(few).toContain('block-size: 220px');
		expect(few).toContain('data-empty-state="too-few"');
		expect(few).toContain('data-tone="neutral"');
	});

	test('every type with no geometry draws the empty state it was handed', () => {
		const empty = emptyState('quiet', 'Nothing was recorded in these 30 days.');
		for (const name of ['DateSeries', 'RunSeries', 'Distribution', 'PartsOfOne', 'TileStrip', 'Flow', 'PairedScatter', 'CutoffBubbles']) {
			const body = draw[name]({ ...sized, geometry: null, empty });
			expect(body, name).toContain('data-empty-state="quiet"');
			expect(body, name).toContain('Nothing was recorded in these 30 days.');
		}
	});

	test('a run plot shows traces and only their isolated readings before selection', () => {
		const geometry = runSeries(
			[1, 2, 3, 10].map((run) => ({ date: '2026-09-01', runId: `2026-09-01-${run}` })),
			[
				{ label: 'Read', token: '--chart-1', dashed: false, values: [5, 7, null, 9], format: (value) => `${value} tokens` },
				{ label: 'Written', token: '--chart-2', dashed: true, values: [1, 2, null, 3], format: (value) => `${value} tokens` }
			],
			{ frame: box, density: 6, valueTicks: 4, number_format: numberFormat,
				rule: { declined: 'This reading compares recorded runs, not a settings change.' }, notMeasured: 'No paired reading.' }
		);
		const body = draw.RunSeries({ ...sized, geometry, empty: emptyState('quiet', 'Nothing.'), readoutMaxShare: 1 });
		expect(body).toContain('data-chart-type="runSeries"');
		expect(body).toContain('data-readout-columns="4"');
		expect(body.match(/data-run-trace=/g)).toHaveLength(2);
		expect([...body.matchAll(/data-run-marker="[^"]+" data-run-id="([^"]+)"/g)].map(([, id]) => id))
			.toEqual(['2026-09-01-10', '2026-09-01-10']);
		expect(body).not.toContain('data-trend-outline');
		expect(body).toContain('2026-09-01-10 | 2026-09-01 UTC');
		expect(body).toContain('9 tokens');
		expect(body).toContain('3 tokens');
		expect(body).toContain('dashed');
		expect(body).not.toContain('<title');
	});

	test('the drawn marks are the geometry, one for one', () => {
		const empty = emptyState('quiet', 'Nothing.');
		const series = dateSeries(
			[{ label: 'one', token: '--chart-1', points: [{ date: '2026-09-01', value: 1 }, { date: '2026-09-02', value: 2 }] }],
			{ frame: box, density: 6, valueTicks: 4, padding: 0.2 }
		);
		const lineOnly = draw.DateSeries({ ...sized, geometry: series, empty });
		expect(lineOnly.match(/<path/g)).toHaveLength(1);
		expect(lineOnly).not.toContain('data-trend-dot');
		const stacked = dateSeries(
			[
				{ label: 'one', token: '--chart-1', points: [{ date: '2026-09-01', value: 1 }] },
				{ label: 'two', token: '--chart-2', points: [{ date: '2026-09-01', value: 2 }] }
			],
			{ frame: box, stacked: true, density: 6, valueTicks: 4, padding: 0.2 }
		);
		const stackedHtml = draw.DateSeries({ ...sized, geometry: stacked, empty });
		expect(stackedHtml.match(/data-series-bar=/g)).toHaveLength(2);
		expect(stackedHtml.match(/<rect\b[^>]*data-series-bar=/g)).toHaveLength(1);
		expect(stackedHtml.match(/<path\b[^>]*class="round-stack-top"[^>]*data-series-bar=/g)).toHaveLength(1);

		// No tooltip on a mark: the strip it is handed is the hover, under the plot.
		const hover = readoutOf({
			type: 'dateSeries',
			columns: ['1 Sep 2026'],
			series: [
				{ label: 'one', swatch: 'var(--chart-1)', values: [1], format: (value) => `${value}` },
				{ label: 'two', swatch: 'var(--chart-2)', values: [2], format: (value) => `${value}` }
			],
			notMeasured: 'Nothing was measured on this day',
			resting: 'last'
		});
		const held = draw.DateSeries({ ...sized, geometry: stacked, empty, readout: hover, readoutMaxShare: 1 });
		expect(held, 'a native tooltip on a mark').not.toContain('<title');
		expect(held).toContain('data-readout-columns="1"');
		expect(held).toContain('data-readout="test-chart"');
		// Two segments on one day meet once, and a line of the ground is drawn there.
		expect(held.match(/stroke="var\(--color-surface\)"/g)).toHaveLength(stacked?.joins.length ?? -1);
		expect(stacked?.joins).toHaveLength(1);

		const bins = distribution(Array.from({ length: 30 }, (_, index) => index % 6), { frame: box, minValues: 10, valueTicks: 5 });
		const binned = draw.Distribution({ ...sized, geometry: bins, empty });
		expect(binned.match(/<rect/g)).toHaveLength(bins?.bins.length ?? -1);
		expect(binned.match(/<path/g), 'one running-share curve').toHaveLength(1);

		const strip = tileStrip(
			[
				{ date: '2026-09-01', state: 'absent' },
				{ date: '2026-09-02', state: 'quiet' },
				{ date: '2026-09-03', state: 'fired' }
			],
			{ thresholds: [5, 10] }
		);
		const tiles = draw.TileStrip({ ...sized, geometry: strip, empty });
		for (const state of ['absent', 'quiet', 'fired']) expect(tiles).toContain(`data-tile-state="${state}"`);

		const parts = partsOfOne([{ label: 'r', parts: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }] }], { order: ['a', 'b'] });
		expect(draw.PartsOfOne({ ...sized, geometry: parts, empty }).match(/class="parts-segment/g)).toHaveLength(2);
	});

	test('a scatter draws dots and no line through them', () => {
		const points = Array.from({ length: 9 }, (_, index) => ({ label: `k${index % 3}`, x: index, y: 9 - index }));
		const shape = pairedScatter(points, { frame: box, minRows: 9, minSubjects: 3, valueTicks: 4 });
		const body = draw.PairedScatter({ ...sized, geometry: shape, empty: emptyState('quiet', 'Nothing.') });
		expect(body.match(/<circle/g)).toHaveLength(9);
		expect(body).not.toContain('<path');
		expect(body).not.toContain('<polyline');
	});

	test('a flow is a diagram of filled ribbons where it is wide and a list where it is narrow', () => {
		const stages: FlowStageInput[] = [
			{ label: 'In', arrived: 10, left: 6, drops: [{ label: 'Out early', count: 4 }] },
			{ label: 'Done', arrived: 6, left: 6, drops: [] }
		];
		const empty = emptyState('quiet', 'Nothing.');
		const wide = draw.Flow({ ...sized, geometry: flow(stages, { narrow: false, frame: box, nodeWidth: 10, nodeGap: 8 }), empty });
		expect(wide).toContain('data-flow-shape="diagram"');
		expect(wide.match(/<path[^>]*fill="var\(--chart-1\)"/g)).toHaveLength(2);
		expect(wide).not.toMatch(/<path[^>]*stroke=/);
		const narrow = draw.Flow({ ...sized, geometry: flow(stages, { narrow: true, frame: box, nodeWidth: 10, nodeGap: 8 }), empty });
		expect(narrow).toContain('data-flow-shape="stepped"');
		expect(narrow).toContain('Out early: 4 (40%)');
		expect(narrow).not.toContain('stage-swatch');
	});

	test('optional flow colours paint source-stage ribbons and decorative list swatches', () => {
		const stages: FlowStageInput[] = [
			{ label: 'In', token: '--chart-2', arrived: 10, left: 6, drops: [{ label: 'Out early', count: 4 }] },
			{ label: 'Done', token: '--chart-4', arrived: 6, left: 6, drops: [] }
		];
		const empty = emptyState('quiet', 'Nothing.');
		const wide = draw.Flow({ ...sized, geometry: flow(stages, { narrow: false, frame: box, nodeWidth: 10, nodeGap: 8 }), empty });
		expect(wide.match(/<path[^>]*fill="var\(--chart-2\)"/g)).toHaveLength(2);
		expect(wide).toMatch(/<rect[^>]*fill="var\(--chart-2\)"[^>]*fill-opacity="0.28"/);
		expect(wide).toMatch(/<rect[^>]*fill="var\(--chart-4\)"[^>]*fill-opacity="1"/);
		const narrow = draw.Flow({ ...sized, geometry: flow(stages, { narrow: true, frame: box, nodeWidth: 10, nodeGap: 8 }), empty });
		expect(narrow.match(/class="stage-swatch/g)).toHaveLength(3);
		expect(narrow).toContain('background: var(--chart-4)');
		expect(narrow).toContain('opacity: 0.28');
		expect(narrow).toContain('Out early: 4 (40%)');
	});
});

/** Does every hand-written copy the console keeps still match the contract that owns it? */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ChartSchema } from '../../packages/common-contracts/src/schemas/config-files/chart-style.schema';
import { CONFIDENCE_RAMP } from '../../packages/common-contracts/src/schemas/config-files/confidence-ramp';
import { ConsoleKnobs } from '../../packages/common-contracts/src/schemas/config-files/console-knobs.schema';
import { ConsoleStyleSchema } from '../../packages/common-contracts/src/schemas/config-files/console-style.schema';
import { CorpusFaultReasonSchema } from '../../packages/common-contracts/src/schemas/corpus-vocabulary.schema';
import { LedgerNameSchema, PeriodSchema } from '../../packages/common-contracts/src/schemas/envelope.schema';
import { EvalRowContract } from '../../packages/common-contracts/src/schemas/eval-row.schema';
import { LedgerFaultSchema } from '../../packages/common-contracts/src/schemas/gardener-event-vocabulary.schema';
import { corpusReceiptContract } from '../../packages/common-contracts/src/schemas/harvest-corpus-run-row.schema';
import { HostHardwareRowSchema, WATCHED_FLAGS } from '../../packages/common-contracts/src/schemas/host-fingerprint.schema';
import { HOT_STORIES_PATH, HOT_STORIES_VERSION } from '../../packages/common-contracts/src/schemas/hot-stories.schema';
import { ItemHealthCallKindSchema, ItemHealthRowContract } from '../../packages/common-contracts/src/schemas/item-health-row.schema';
import {
	COMPACT_INDEX_VERSION, CompactCoverageSchema, CompactEntrySchema, CompactIndexSchema,
	CoverageStateSchema, EntryStateSchema
} from '../../packages/common-contracts/src/schemas/ledger-index.schema';
import { PipelineInputsSchema } from '../../packages/common-contracts/src/schemas/pipeline-inputs.schema';
import { ServerJobSchema } from '../../packages/common-contracts/src/schemas/primitives';
import { SelectedTopStoryRowSchema } from '../../packages/common-contracts/src/schemas/selected-top-story-row.schema';
import { SelectionRunRowSchema } from '../../packages/common-contracts/src/schemas/selection-run-row.schema';
import { VisualAttemptRowContract } from '../../packages/common-contracts/src/schemas/visual-attempt-row.schema';
import {
	VisualDataSchema, VisualEncodingSchema, VisualMarkSchema
} from '../../packages/common-contracts/src/schemas/visual-data.schema';
import { ChartEvidenceSchema } from '../../packages/common-contracts/src/schemas/visual-decision.schema';
import { UI_RULE_DEFAULTS } from '../../packages/common-contracts/src/schemas/config-files/ui-knobs.schema';
import { CONFIDENCE_BANDS } from '../scripts/reader-palette';
import { CONSOLE_CHROMES } from '../src/lib/console/chrome';
import { CONSOLE_FONT_FACES, CONSOLE_LINECAPS } from '../src/lib/console/console-style';
import { DRAWN_BY, NOT_A_MEASUREMENT, UNDRAWN } from '../src/lib/console/eval-instruments';
import { SERVER_JOB, WATCHED_FLAG } from '../src/lib/console/machine/host-types';
import { PROMPT_CALLS } from '../src/lib/console/machine/prompt-reuse';
import { TOP_STORIES_SELECTION_MODES, TOP_STORY_REASON_KINDS } from '../src/lib/console/model/top-stories-rows';
import { corpusFaultLabels, corpusOutcomeLabels } from '../src/lib/console/operations/corpus-run-rows';
import { harvestCorpusRunsQuery } from '../src/lib/console/queries/operations';
import { SETTING_WORDS } from '../src/lib/console/settings-moved';
import { COMPACT_INDEX_STAMP, COMPACT_PERIODS, COVERAGE_STATES, ENTRY_STATES } from '../src/lib/data/compact-index';
import { LEDGER_FAULTS } from '../src/lib/data/slice-shapes';
import { ITEM_HEALTH_COLUMNS, VISUAL_ATTEMPT_COLUMNS } from '../src/lib/server/ledger-rows';

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The `name: type;` lines of one exported interface, in order. */
function interfaceLines(text: string, name: string): string[] {
	const body = new RegExp(`export interface ${name} \\{\\n(.*?)\\n\\}`, 's').exec(text)?.[1];
	if (body === undefined) throw new Error(`no exported interface ${name}`);
	return body.split('\n').filter((line) => /^\t\w+\??: /.test(line)).map((line) => line.trim());
}

type Node = { type?: string | string[]; anyOf?: Node[]; items?: Node; properties?: Record<string, Node>; required?: string[] };

const jsonOf = (schema: z.ZodType): Node => z.toJSONSchema(schema, { io: 'input' }) as Node;
const bare = (node: unknown): string =>
	JSON.stringify(node, (key, value) => key === '$schema' || key === 'default' ? undefined : value);
const keysOf = (schema: z.ZodType): string[] => Object.keys(jsonOf(schema).properties ?? {});

/** The TypeScript one schema node describes; a node kind not listed here fails rather than passing unread. */
function typeOf(node: Node, named: Map<string, string>): string {
	const name = named.get(bare(node));
	if (name !== undefined) return name;
	const branches = node.anyOf ?? (Array.isArray(node.type) ? node.type.map((type) => ({ type })) : undefined);
	if (branches) return [...new Set(branches.map((branch) => typeOf(branch, named)))].join(' | ');
	if (node.type === 'array' && node.items) return `${typeOf(node.items, named)}[]`;
	if (node.type === 'integer' || node.type === 'number') return 'number';
	if (node.type === 'string' || node.type === 'boolean' || node.type === 'null') return node.type;
	throw new Error(`cannot read the schema node ${JSON.stringify(node)}`);
}

/** Each contract field as the interface line that states it, in the contract's order. */
function contractLines(schema: z.ZodType, named: Record<string, z.ZodType> = {}): string[] {
	const names = new Map(Object.entries(named).map(([name, each]) => [bare(jsonOf(each)), name]));
	const { properties = {}, required = [] } = jsonOf(schema);
	return Object.entries(properties)
		.map(([name, node]) => `${name}${required.includes(name) ? '' : '?'}: ${typeOf(node, names)};`);
}

test('the machine record copies the hardware row, its jobs and its watched flags', () => {
	const text = source('../src/lib/console/machine/host-types.ts');
	expect(interfaceLines(text, 'HostFingerprintRow')).toEqual(contractLines(HostHardwareRowSchema));
	expect([...SERVER_JOB]).toEqual(ServerJobSchema.options);
	expect([...WATCHED_FLAG]).toEqual([...WATCHED_FLAGS]);
});

test('the compact index reader copies the index contract, its stamp and its words', () => {
	const text = source('../src/lib/data/compact-index.ts');
	const named = {
		LedgerName: LedgerNameSchema, Period: PeriodSchema, EntryState: EntryStateSchema,
		CoverageState: CoverageStateSchema, CompactEntry: CompactEntrySchema, CompactCoverage: CompactCoverageSchema
	};
	expect(interfaceLines(text, 'CompactEntry')).toEqual(contractLines(CompactEntrySchema, named));
	expect(interfaceLines(text, 'CompactCoverage')).toEqual(contractLines(CompactCoverageSchema, named));
	// The door reads an index with no version as the current one, so its copy alone leaves it optional.
	expect(interfaceLines(text, 'CompactIndex')).toEqual(
		contractLines(CompactIndexSchema, named).map((line) => line.replace(/^version:/, 'version?:')));
	expect(COMPACT_INDEX_STAMP).toBe(COMPACT_INDEX_VERSION);
	expect([...COMPACT_PERIODS]).toEqual(PeriodSchema.options);
	expect([...ENTRY_STATES]).toEqual(EntryStateSchema.options);
	expect([...COVERAGE_STATES]).toEqual(CoverageStateSchema.options);
	expect([...LEDGER_FAULTS]).toEqual(LedgerFaultSchema.options);
});

test('the chart readers copy the evidence, chart data and story geometry fields', () => {
	expect(interfaceLines(source('../src/lib/chart-evidence.ts'), 'ChartEvidence'))
		.toEqual(contractLines(ChartEvidenceSchema));
	const types = source('../src/lib/payload/types.ts');
	for (const [name, schema] of Object.entries({
		VisualData: VisualDataSchema, VisualMark: VisualMarkSchema, VisualEncoding: VisualEncodingSchema
	})) {
		const fields = interfaceLines(types, name).map((line) => line.split(/\??:/)[0]!);
		expect(fields.sort(), name).toEqual(keysOf(schema).sort());
	}
	const config = source('../src/lib/server/config.ts');
	const geometry = interfaceLines(config, 'StoryChartGeometryConfig');
	expect(geometry.map((line) => line.split(':')[0]).sort())
		.toEqual(Object.keys(ChartSchema.shape.story_geometry.shape).sort());
	const palette = interfaceLines(config, 'ChartConfig').find((line) => line.startsWith('palette:')) ?? '';
	expect([...palette.matchAll(/'(\w+)'/g)].map((match) => match[1]).sort())
		.toEqual([...ChartSchema.shape.palette.options].sort());
});

test('the console draws the closed words the contracts declare', () => {
	expect([...CONSOLE_FONT_FACES]).toEqual(ConsoleStyleSchema.shape.typography.shape.ui_face.options);
	expect([...CONSOLE_LINECAPS]).toEqual(ConsoleStyleSchema.shape.chart.shape.linecap.options);
	for (const mode of ['light', 'dark'] as const) {
		expect([...CONFIDENCE_BANDS[mode]].sort()).toEqual([...CONFIDENCE_RAMP[mode]].sort());
	}
	expect([...TOP_STORIES_SELECTION_MODES]).toEqual(SelectionRunRowSchema.shape.selection_mode.options);
	expect([...TOP_STORY_REASON_KINDS]).toEqual(SelectedTopStoryRowSchema.shape.reason_kind.options);
	expect([...CONSOLE_CHROMES]).toEqual(ConsoleKnobs.explorer_chrome.options);
	expect(PROMPT_CALLS.map((call) => call.kind).sort()).toEqual([...ItemHealthCallKindSchema.options].sort());
	const receipt = corpusReceiptContract.schema.shape;
	expect(Object.keys(corpusOutcomeLabels).sort()).toEqual([...receipt.status.options].sort());
	expect(Object.keys(corpusFaultLabels).sort()).toEqual([...CorpusFaultReasonSchema.options].sort());
});

test('each console column list matches the row contract it reads', () => {
	const unread = ['version', 'newest_captured_at', 'monthly_refresh_percent'];
	expect([...harvestCorpusRunsQuery.columns].sort()).toEqual(
		Object.keys(corpusReceiptContract.schema.shape).filter((name) => !unread.includes(name)).sort());
	expect([...ITEM_HEALTH_COLUMNS]).toEqual(keysOf(ItemHealthRowContract.schema));
	expect(keysOf(VisualAttemptRowContract.schema).filter((name) => VISUAL_ATTEMPT_COLUMNS.includes(name as never)))
		.toEqual([...VISUAL_ATTEMPT_COLUMNS]);
	const canary = /const COLUMNS = \[(.*?)\];/s.exec(source('../scripts/build-canary.mjs'))?.[1] ?? '';
	expect([...canary.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual(keysOf(ItemHealthRowContract.schema));
});

test('every score column names its panel or why it is not drawn', () => {
	const drawn = Object.keys(DRAWN_BY);
	const omitted = Object.keys(UNDRAWN);
	const identity = Object.keys(NOT_A_MEASUREMENT);
	expect(drawn.filter((name) => identity.includes(name))).toEqual([]);
	expect(omitted.filter((name) => drawn.includes(name) || identity.includes(name))).toEqual([]);
	expect([...drawn, ...omitted, ...identity].sort()).toEqual(keysOf(EvalRowContract.schema).sort());
});

test('every recorded pipeline input has words, and every word an input', () => {
	expect(Object.keys(SETTING_WORDS).sort()).toEqual(keysOf(PipelineInputsSchema).sort());
});

test('the home page copies the hot list path and version', () => {
	const loader = source('../src/lib/data/load-hot-stories.ts');
	expect(/HOT_STORIES_PATH = '([^']+)'/.exec(loader)?.[1]).toBe(HOT_STORIES_PATH);
	expect(/HOT_STORIES_VERSION = '([^']+)'/.exec(loader)?.[1]).toBe(HOT_STORIES_VERSION);
});

test('the build-time leading-block fallbacks are what the config rules assume', () => {
	const reader = source('../src/lib/server/config.ts');
	for (const [name, knob] of [['LEADING_STORIES', 'leading_stories'], ['LEADING_MIN', 'leading_min']] as const) {
		expect(new RegExp(`^const ${name} = (\\d+);$`, 'm').exec(reader)?.[1], name).toBe(String(UI_RULE_DEFAULTS[knob]));
	}
});

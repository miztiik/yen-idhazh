import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHART_VOCABULARY_PAGE, CONSOLE_MODEL_LABELS_PAGE } from './doc-test-inputs.ts';
import { FRONTEND_GROUPS, groupForSpec } from './test-groups.ts';
import type { FrontendGroup } from './test-groups.ts';

export type TestGroup = FrontendGroup | 'backend';
export type Selection = {
	groups: TestGroup[];
	backendFiles: string[] | null;
	contracts: boolean;
	tooling: boolean;
	reasons: { path: string; groups: TestGroup[]; reason: string }[];
};

const ALL: TestGroup[] = ['backend', ...FRONTEND_GROUPS];
const READER: TestGroup[] = ['logic', 'reader', 'publishing'];
const CONSOLE: TestGroup[] = ['logic', 'console', 'publishing'];

/** A document a test reads is that test's input, not documentation.
 *
 * The keys are also used by the specs, so the selector and tests cannot name
 * different pages.
 */
const DOC_TEST_INPUTS: Record<string, TestGroup[]> = {
	[CONSOLE_MODEL_LABELS_PAGE]: ['logic'],
	[CHART_VOCABULARY_PAGE]: ['logic']
};

export type CiAnswer = {
	code: boolean;
	bun: boolean;
	logic: boolean;
	tooling: boolean;
	text_encoder: boolean;
	faithfulness: boolean;
	unieval: boolean;
	gardener: boolean;
	track_topics: boolean;
	workflow_files: boolean;
};

const DIGEST_WORKFLOW_INPUTS =
	/^\.github\/(?:actions\/(?:run-digest-work-shard|upload-digest-stage)\/|workflows\/digest(?:-(?:plan|recovery|work))?\.yml$)/;

// Native packages share configuration, contracts, and recorded inputs.
const BUN_TEST_INPUTS = [
	DIGEST_WORKFLOW_INPUTS,
	/^(?:packages|config|tests\/fixtures|backend\/idhazh\/contracts)\//,
	/^(?:backend\/(?:digest-publication|visuals)|services\/digest-(?:publisher|worker))\//,
	/^services\/(?:content-similarity-judge|data-delivery|feed-ingest-plan|harvest-corpus|host-fingerprints|host-probes|label-items|live-telemetry|llama-serving|model-guardrails|pages-publication|persist-state|serve-litert|serve-pipeline-apis|store-graph|store-vectors|summary-generator|synthesize-speech|top-stories)\//,
	// The work-shard composer's test reads each wrapper entry its list names.
	/^services\/faithfulness-scorer\/src\/run-faithfulness-task\.ts$/,
	// The Curious chat evaluation type-checks against the scorer's API declarations.
	/^services\/faithfulness-scorer\/src\/declare-faithfulness-api\.ts$/,
	/^services\/text-encoder\/src\/run-search-encoder-task\.ts$/,
	/^tools\/(?:article-illustrator|check-publication|council-caller|curious-chat-eval|narrate-digest|select-runtime-release|small-model-tests|summary-eval|summary-generator-caller|text-analysis-caller)\//,
	/^\.github\/(?:actions\/(?:council-runtime|digest-work-runtime)\/|workflows\/(?:backfill\.yml|idhazh-pipeline-tests\.yaml)$)/,
	/^\.github\/(?:actions\/publication-runtime\/|scripts\/|workflows\/(?:ci|ai-pipeline-tests|article-illustrator|feed-ingest-plan-test|llm-council|ner-tests|summary-eval-tests|yen-ai-pipeline)\.yml$)/,
	/^(?:full-ci-run|unresolved-change-base)$/
];

const TEXT_ENCODER_TEST_INPUTS = [
	DIGEST_WORKFLOW_INPUTS,
	/^services\/(?:text-encoder|cluster-stories|digest-publisher|data-delivery|harvest-corpus|model-guardrails|serve-pipeline-apis|host-fingerprints|host-probes|task-performance|top-stories)\//,
	/^services\/content-similarity-judge\/(?:src\/(?:declare-cluster-draw(?:-failure)?|load-cluster-encoder-task|open-cluster-draw|own-cluster-draw-process|prepare-similarity|read-cluster-draw-plan|render-cluster-draw)\.ts|test\/owned-cluster-draw\.test\.ts|package\.json|bun\.lock)$/,
	/^tools\/council-caller\/(?:package\.json|src\/(?:load-council-tenants|prepare-council-work)\.ts|test\/(?:council-similarity-handoff\.test|prepare-(?:council|similarity)-oracle)\.ts)$/,
	/^packages\/(?:common-contracts|data-delivery|ledger-file-writer)\//,
	/^config\/(?:text-encoder\/|cluster-stories\/|(?:digest-publisher(?:-console|-intake)?|data-delivery|top-stories|push-retry|hono-server|host-probes|host-fingerprints|idhazh|ledgers)\.json$)/,
	/^backend\/idhazh\/contracts\//,
	/^(?:backend\/digest-publication|tools\/check-publication)\//,
	/^\.github\/(?:actions\/(?:council-runtime|digest-publisher-runtime|publication-runtime|machine-apis|prepare-story-services|prepare-work-apis)\/|workflows\/(?:ci|llm-council)\.yml$)/,
	/^(?:pyproject\.toml|frontend\/scripts\/test-scope\.ts|full-ci-run|unresolved-change-base)$/
];

const FAITHFULNESS_TEST_INPUTS = [
	/^services\/(?:faithfulness-scorer|serve-pipeline-apis)\//,
	/^services\/digest-worker\/src\/score-digest-faithfulness\.ts$/,
	/^packages\/common-contracts\//,
	/^tests\/fixtures\/hhem-evaluator\//,
	/^config\/(?:summary-evals\/faithfulness-scorer|hono-server|idhazh)\.json$/,
	/^backend\/idhazh\/(?:cli\.py|contracts\/faithfulness_artifacts\.py|evals\/)/,
	/^\.github\/(?:actions\/(?:machine-apis|prepare-work-apis|run-digest-work-shard)\/|workflows\/(?:ci|digest(?:-work)?)\.yml$)/,
	/^(?:pyproject\.toml|frontend\/scripts\/test-scope\.ts|full-ci-run|unresolved-change-base)$/
];

const UNIEVAL_TEST_INPUTS = [
	/^services\/(?:local_api_host|summary_evaluator)\//,
	/^tools\/summary-eval\//,
	/^tests\/fixtures\/unieval-evaluator\//,
	/^config\/(?:summary-evals\/(?:api\.json$|unieval-evaluator\/)|prompts\/evaluate-)/,
	/^packages\/common-contracts\/(?:package\.json|bun\.lock|src\/(?:propagate-trace-context\.ts|schemas\/faithfulness-.*\.schema\.ts))$/,
	/^\.github\/workflows\/(?:ci|summary-eval-tests|ai-pipeline-tests|yen-ai-pipeline)\.yml$/,
	/^(?:frontend\/scripts\/test-scope\.ts|full-ci-run|unresolved-change-base)$/
];

// The Gardener's own job: its package, the listener host, machine recorders, the delivery package, writer and contracts it
// works through, the committed declarations and settings it reads, and this file.
const GARDENER_TEST_INPUTS = [
	/^services\/(?:gardener|serve-pipeline-apis|host-fingerprints|host-probes|task-performance)\//,
	/^packages\/(?:common-contracts|data-delivery|ledger-file-writer)\//,
	/^config\/(?:gardener\/|(?:appearance|gardener-service|hono-server|host-fingerprints|host-probes|idhazh|ledgers|data-delivery|pipeline-tests|push-retry)\.json$)/,
	/^\.github\/workflows\/ci\.yml$/,
	/^(?:frontend\/scripts\/test-scope\.ts|full-ci-run|unresolved-change-base)$/
];

// The topic service, the listener host, telemetry and delivery packages it runs through, the sibling sources it reaches,
// its settings, prompts and labelled pairs, and this file.
const TRACK_TOPICS_TEST_INPUTS = [
	/^services\/(?:track-topics|serve-pipeline-apis|host-fingerprints|host-probes|task-performance)\//,
	/^packages\/(?:common-contracts|data-delivery|ledger-file-writer)\//,
	/^services\/(?:cluster-stories|faithfulness-scorer|llama-serving)\/src\//,
	/^services\/content-similarity-judge\/src\/(?:judge-tree-cases|render-tree-question|read-tree-case-texts)\.ts$/,
	/^config\/(?:(?:track-topics|topic-quality|topic-metrics|hono-server|ledgers)\.json$|judges\/content-similarity-(?:judge|canaries)\.json$|prompts\/(?:track-topics|judge-topic-tree)\/|text-encoder\/presets\/embeddinggemma-2-unprefixed-onnx-fp32\.json$)/,
	/^corpus\/encoder-comparison-1\/judgments\//,
	/^\.github\/workflows\/ci\.yml$/,
	/^(?:frontend\/scripts\/test-scope\.ts|full-ci-run|unresolved-change-base)$/
];

// A dispatch or an unreadable range cannot say which file changed, so it lints too.
const WORKFLOW_FILE_INPUTS = [
	/^\.github\/(?:workflows|actions)\//,
	/^(?:full-ci-run|unresolved-change-base)$/
];

export function ciAnswer(paths: readonly string[]): CiAnswer {
	const { groups, contracts, tooling, reasons } = selectPaths(paths);
	return {
		code: groups.length > 0 || contracts || tooling,
		bun: reasons.some(({ path }) => BUN_TEST_INPUTS.some((input) => input.test(path))),
		logic: groups.includes('logic'),
		tooling,
		text_encoder: reasons.some(({ path }) => TEXT_ENCODER_TEST_INPUTS.some((input) => input.test(path))),
		faithfulness: reasons.some(({ path }) => FAITHFULNESS_TEST_INPUTS.some((input) => input.test(path))),
		unieval: reasons.some(({ path }) => UNIEVAL_TEST_INPUTS.some((input) => input.test(path))),
		gardener: reasons.some(({ path }) => GARDENER_TEST_INPUTS.some((input) => input.test(path))),
		track_topics: reasons.some(({ path }) => TRACK_TOPICS_TEST_INPUTS.some((input) => input.test(path))),
		workflow_files: reasons.some(({ path }) => WORKFLOW_FILE_INPUTS.some((input) => input.test(path)))
	};
}

// A value is a pytest target, so a package directory stands for every module
// in it - which is what a split left behind where one module used to be.
const MODULE_TESTS: Record<string, string[]> = {
	sanitize: [
		'backend/tests/test_source_text_client.py',
		'backend/tests/contracts/test_source_text_binding.py'
	]
};

// A tool that no stage, build or workflow imports or runs, and its own tooling
// test, can break only that test. One that something else reaches stays off this
// list and falls to full coverage.
const TOOLING_ONLY = new Set([
	'frontend/scripts/check-doc-load.ts',
	'frontend/scripts/tests/check-doc-load.test.mjs'
]);
export function selectPaths(paths: readonly string[]): Selection {
	const groups = new Set<TestGroup>();
	const backendFiles = new Set<string>();
	let fullBackend = false;
	let contracts = false;
	let tooling = false;
	const reasons: Selection['reasons'] = [];
	for (const original of [...new Set(paths)].sort()) {
		const path = original.replaceAll('\\', '/');
		let selected: TestGroup[] = [];
		let reason = 'documentation only';
		if (DOC_TEST_INPUTS[path]) {
			selected = DOC_TEST_INPUTS[path];
			reason = 'documentation a test reads';
		} else if (/^(docs\/|TODO\/|(?:README|AGENTS|CLAUDE)\.md$|\.claude\/|\.github\/(agents|instructions|prompts|skills)\/)/.test(path)) {
			selected = [];
		} else if (TOOLING_ONLY.has(path)) {
			selected = [];
			reason = 'tool nothing else runs; its own tooling test';
		} else if (/^backend\/tests\/(?:[^/]+\/)?test_[^/]+\.py$/.test(path)) {
			selected = ['backend'];
			backendFiles.add(path);
			reason = 'changed backend test module';
		} else if (/^frontend\/tests\/[^/]+\.spec\.ts$/.test(path)) {
			const group = groupForSpec(path);
			selected = group ? [group] : [...FRONTEND_GROUPS];
			reason = group ? 'changed frontend spec' : 'unmapped spec; all frontend groups';
		} else if (/^frontend\/tests\/fixtures\/panels\//.test(path)) {
			selected = ['logic'];
			reason = 'deterministic panel fixture';
		} else if (/^config\/console\//.test(path)) {
			selected = CONSOLE;
			reason = 'route-owned console config and panel checks';
		} else if (/^frontend\/src\/lib\/console\/model\//.test(path) ||
			path === 'frontend/tests/support/model-route.ts') {
			selected = CONSOLE;
			reason = 'Summaries declarations, private builder and state consumers';
		} else if (/^frontend\/tests\/support\/console-expect\//.test(path)) {
			selected = CONSOLE;
			reason = 'route-owned console expectations';
		} else if (/^frontend\/tests\/support\/console-window\//.test(path)) {
			selected = CONSOLE;
			reason = 'shared window controls and focused route window consumers';
		} else if (/^frontend\/src\/routes\/(?:console)(?:\/|$)/.test(path)) {
			selected = CONSOLE;
			reason = 'console route and publishing checks';
		} else if (/^frontend\/src\/lib\/console\/(?:voices|pipelines)\//.test(path) ||
			/^frontend\/tests\/support\/(?:pipelines-ledgers|pipelines-span|retained-telemetry)\.ts$/.test(path) ||
			path === 'frontend/tests/support/panel-drivers/pipelines.ts') {
			selected = CONSOLE;
			reason = 'route-owned Voices panels and publishing checks';
		} else if (/^frontend\/src\/lib\/console\/machine\//.test(path)) {
			selected = CONSOLE;
			reason = 'route-owned Hardware panels and native publication checks';
		} else if (/^frontend\/src\/routes\/archive\//.test(path)) {
			selected = ['logic', 'archive', 'model-search', 'publishing'];
			reason = 'archive route and search consumer';
		} else if (/^frontend\/src\/routes\/(?:\[date\]\/|\+page\.)/.test(path)) {
			selected = READER;
			reason = 'reading route and publishing checks';
		} else if (/^frontend\/src\/lib\/assist\//.test(path)) {
			selected = [...READER, 'archive', 'model-search'];
			reason = 'shared day loading and on-device search';
		} else if (/^frontend\/src\/lib\/data\//.test(path)) {
			selected = CONSOLE;
			reason = 'ledger queries and console consumers';
		} else if (/^frontend\//.test(path)) {
			selected = [...FRONTEND_GROUPS];
			reason = 'shared or unmapped frontend input';
		} else if (/^services\/label-items\//.test(path)) {
			selected = ['backend'];
			backendFiles.add('backend/tests/contracts/test_label_row_binding.py');
			reason = 'hand-run labelling tools; their own Bun checks and the Python label binding';
		} else if (/^services\/(?:content-similarity-judge|serve-pipeline-apis|data-delivery|feed-ingest-plan|gardener|harvest-corpus|host-fingerprints|host-probes|live-telemetry|llama-serving|model-guardrails|pages-publication|persist-state|store-graph|store-vectors|top-stories)\//.test(path)
			|| /^tools\/council-caller\//.test(path)
			|| path === 'config/council-worker-routing.json'
			|| path === '.github/workflows/llm-council.yml'
			|| path === 'config/hono-server.json'
			|| path === 'config/data-delivery-service.json'
			|| path === 'config/corpus-harvester/harvest-corpus.json'
			|| path === 'config/top-stories.json'
			|| path === 'config/pages-publication.json'
			|| path === 'config/live-telemetry.json'
			|| path === 'config/persist-state.json'
			|| path === 'config/store-graph.json'
			|| path === 'config/store-vectors.json'
			|| path === 'config/model-guardrails-canaries.json'
			|| /^config\/canaries\/model-guardrails\//.test(path)
			|| path === '.github/workflows/feed-ingest-plan-test.yml') {
			selected = ['backend'];
			fullBackend = true;
			reason = 'pipeline APIs; CI checks composition, planner, fingerprints, probes, model-guardrails and top-stories, plus corpus harvesting and Council handoffs for both prepared judges, and the Python tests that compact with the Gardener';
		} else if (Object.hasOwn(MODULE_TESTS, path.match(/^backend\/idhazh\/([^/]+)\.py$/)?.[1] ?? '')) {
			const module = path.split('/').at(-1)!.replace(/\.py$/, '');
			for (const name of MODULE_TESTS[module]) backendFiles.add(name);
			selected = ['backend', 'logic', 'publishing'];
			reason = 'module tests and declared consumers';
		} else if (/^backend\/idhazh\/(?!contracts\/).+\.py$/.test(path)) {
			selected = ['backend'];
			fullBackend = true;
			reason = 'backend module; full backend suite';
		} else {
			selected = ALL;
			fullBackend = true;
			reason = 'shared or unknown input; full coverage';
		}
		if (/^(config\/|backend\/idhazh\/contracts\/|pyproject\.toml$)/.test(path)) {
			contracts = true;
		}
		if (/^(frontend\/(scripts\/|playwright(?:\.logic)?\.config\.ts$|package(?:-lock)?\.json$)|\.github\/workflows\/ci\.yml$|pyproject\.toml$|unresolved-change-base$|full-ci-run$)/.test(path)) {
			tooling = true;
		}
		for (const group of selected) groups.add(group);
		reasons.push({ path, groups: [...new Set(selected)], reason });
	}
	return {
		groups: ALL.filter((group) => groups.has(group)),
		backendFiles: fullBackend ? null : [...backendFiles].sort(),
		contracts,
		tooling,
		reasons
	};
}

function git(root: string, args: string[]): string {
	return execFileSync('git', ['-C', root, ...args], {
		encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
	});
}

export function changedPaths(root: string, base: string, head = 'HEAD', dirty = true): string[] {
	const ancestor = git(root, ['merge-base', base, head]).trim();
	const lists = [git(root, ['diff', '--name-only', '--no-renames', '-z', `${ancestor}...${head}`])];
	if (dirty) {
		lists.push(git(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']));
		lists.push(git(root, ['ls-files', '--others', '--exclude-standard', '-z']));
	}
	return [...new Set(lists.flatMap((list) => list.split('\0').filter(Boolean)))].sort();
}

export function selectionForChange(root: string, base = 'origin/main', head = 'HEAD', dirty = true): Selection {
	try {
		return selectPaths(changedPaths(root, base, head, dirty));
	} catch {
		return selectPaths(['unresolved-change-base']);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const base = process.env.BASE ?? '';
	const head = process.env.HEAD ?? '';
	let paths: string[] = ['full-ci-run'];
	if (base !== '' && head !== '') {
		try {
			paths = changedPaths(process.cwd(), base, head, false);
		} catch {
			paths = ['unresolved-change-base'];
		}
	}
	if (process.argv.includes('--ci')) {
		for (const [suite, selected] of Object.entries(ciAnswer(paths))) {
			console.log(`${suite}=${selected}`);
		}
	} else {
		console.log(JSON.stringify(selectPaths(paths), null, 2));
	}
}

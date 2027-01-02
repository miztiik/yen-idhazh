import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { CHART_VOCABULARY_PAGE, CONSOLE_MODEL_LABELS_PAGE } from '../doc-test-inputs.ts';
import { FRONTEND_GROUPS, groupedSpecs, groupForSpec } from '../test-groups.ts';
import { changedPaths, ciAnswer, selectPaths, selectionForChange } from '../test-scope.ts';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
test('a published docs page runs the site build, and a Markdown page stays documentation', () => {
	for (const page of ['docs/index.html', 'docs/assets/draw-docs-frame.js', 'docs/concepts/curious-chat/chat.css']) {
		assert.equal(selectPaths([page]).code, true, page);
	}
	assert.equal(selectPaths(['docs/reference/html-docs-pages.md']).code, false);
	assert.equal(ciAnswer(['docs/concepts/thinkle/index.html']).bun, true, 'the Thinkle test reads the page');
});

test('native services run their own Bun checks, and the search encoder listener also runs the backend suite', () => {
	const native = ['services/feed-ingest-plan/scripts/serve-feed-apis.ts',
		'services/host-probes/src/api/serve-machine-apis.ts',
		'services/host-fingerprints/src/api/server.ts', 'services/host-probes/src/api/server.ts',
		'services/top-stories/src/serve-top-stories-api.ts',
		'services/pages-publication/src/serve-pages-publication.ts', 'config/pages-publication.json',
		'services/live-telemetry/src/serve-live-telemetry.ts', 'config/live-telemetry.json',
		'services/persist-state/src/serve-state-api.ts', 'config/persist-state.json',
		'services/store-graph/src/serve-graph-api.ts', 'config/store-graph.json',
		'services/store-vectors/src/serve-vector-api.ts', 'config/store-vectors.json',
		'services/harvest-corpus/src/serve-corpus-api.ts',
		'services/model-guardrails/scripts/serve-guardrails-api.ts',
		'services/content-similarity-judge/src/score-prepared-pairs.ts',
		'tools/council-caller/src/run-council-shard.ts', 'config/council-worker-routing.json',
		'.github/workflows/llm-council.yml',
		'config/top-stories.json', 'config/judges/model-guardrails/alarm-canaries.json',
		'config/judges/model-guardrails/planted/manifest.json', 'config/judges/model-guardrails/planted/rss/inject-sample.xml',
		'config/corpus-harvester/harvest-corpus.json',
		'.github/workflows/feed-ingest-plan-test.yml'];
	const listener = ['services/serve-pipeline-apis/src/create-api-app.ts',
		'services/serve-pipeline-apis/src/supervise-http-child.ts', 'config/hono-server.json'];
	for (const [paths, groups, reason] of [
		[native, [], /^native services; CI runs their own Bun checks$/],
		[listener, ['backend'], /the search encoder is served through/]
	]) {
		for (const path of paths) {
			for (const separator of ['/', '\\']) {
				const selected = selectPaths([path.replaceAll('/', separator)]);
				assert.deepEqual(selected.groups, groups, path);
				assert.match(selected.reasons[0].reason, reason, path);
				const answer = ciAnswer([path.replaceAll('/', separator)]);
				assert.equal(answer.code, true, path);
				assert.equal(answer.bun, true, path);
			}
		}
	}
	assert.deepEqual(selectPaths(['packages/common-contracts/src/schemas/cloud-event.schema.ts']).groups,
		['backend', ...FRONTEND_GROUPS]);
});
test('Pipelines retained and native evidence joins representative groups without a panels matrix', () => {
	for (const separator of ['/', '\\']) {
		for (const path of [
			['frontend', 'src', 'lib', 'console', 'pipelines', 'StageTimings.svelte'],
			['frontend', 'tests', 'support', 'pipelines-ledgers.ts'],
			['frontend', 'tests', 'support', 'retained-telemetry.ts']
		]) {
			assert.deepEqual(selectPaths([path.join(separator)]).groups, ['logic', 'console', 'publishing']);

		}
	}
	for (const name of ['native', 'nothings']) {
		assert.equal(groupForSpec(`console-pipelines-${name}.spec.ts`), 'logic');
	}
	for (const name of ['lifecycle', 'reserved', 'components', 'sufficiency',
		'retained-failure', 'retained-compression', 'retained-item-cost', 'retained-window',
		'cold', 'days', 'timeline-page', 'window-page']) {
		assert.equal(groupForSpec(`console-pipelines-${name}.spec.ts`), 'console');
	}
	assert.equal(FRONTEND_GROUPS.includes('panels'), false);
});
test('Summaries modules and native private fixtures select console consumers without narrowing shared inputs', () => {
	for (const path of ['frontend/src/lib/console/model/Cards.svelte',
		'frontend/src/lib/console/model/model-change.ts', 'frontend/tests/support/model-route.ts']) {
		const selected = selectPaths([path]);
		assert.deepEqual(selected.groups, ['logic', 'console', 'publishing']);
	}
	assert.deepEqual(selectPaths(['frontend/src/lib/components/Sparkline.svelte']).groups, [...FRONTEND_GROUPS]);
	assert.equal(groupForSpec('frontend/tests/console-model-nothings.spec.ts'), 'logic');
	assert.equal(groupForSpec('frontend/tests/console-model-builder.spec.ts'), 'console');
	assert.equal(groupForSpec('frontend/tests/console-model-ledgers.spec.ts'), 'console');
	assert.equal(groupForSpec('frontend/tests/console-model-reductions.spec.ts'), 'logic');
	assert.equal(groupForSpec('frontend/tests/console-model-instruments.spec.ts'), 'logic');
	assert.equal(groupForSpec('frontend/tests/console-model-window.spec.ts'), undefined);
});
test('the article illustrator and its prompt profiles select the native gate', () => {
	for (const path of ['tools/article-illustrator/run.ts', 'config/article-illustrator/prompts/line-art.txt']) {
		const answer = ciAnswer([path]);
		assert.equal(answer.code, true);
		assert.equal(answer.bun, true);
	}
});
test('the runtime selection program selects the native gate', () => {
	const answer = ciAnswer(['tools/select-runtime-release/src/select-runtime-release.ts']);
	assert.equal(answer.code, true);
	assert.equal(answer.bun, true);
});
test('publication checker changes select the native gate', () => {
	const answer = ciAnswer(['tools/check-publication/src/check-built-site.ts']);
	assert.equal(answer.code, true);
	assert.equal(answer.bun, true);
});
test('each native digest package or runtime boundary independently selects the native gate', () => {
	for (const path of [
		'backend/visuals/src/index.ts',
		'backend/digest-publication/src/assemble-digest-day.ts',
		'services/digest-publisher/src/prepare-publisher-authority.ts',
		'services/digest-worker/src/run-digest-shard.ts',
		'.github/actions/digest-work-runtime/action.yml',
		'.github/workflows/idhazh-pipeline-tests.yaml',
		'.github/workflows/backfill.yml'
	]) {
		const answer = ciAnswer([path]);
		assert.equal(answer.code, true, path);
		assert.equal(answer.bun, true, path);
	}
	for (const [path, preparesScorer] of [
		['.github/workflows/digest-plan.yml', false],
		['.github/workflows/digest-work.yml', true],
		['.github/actions/run-digest-work-shard/action.yml', true],
		['.github/actions/upload-digest-stage/action.yml', false]
	]) {
		const answer = ciAnswer([path]);
		assert.equal(answer.bun, true, path);
		assert.equal(answer.text_encoder, true, path);
		assert.equal(answer.faithfulness, preparesScorer, path);
	}
});
test('the text-analysis caller and its manual workflow select the native gate', () => {
	for (const path of ['tools/text-analysis-caller/src/run-analysis.ts', '.github/workflows/ner-tests.yml']) {
		const answer = ciAnswer([path]);
		assert.equal(answer.code, true, path);
		assert.equal(answer.bun, true, path);
	}
});
test('the summary-eval caller and its manual workflow select the native and UniEval gates', () => {
	for (const path of ['tools/summary-eval/src/run-summary-eval.ts', '.github/workflows/summary-eval-tests.yml']) {
		const answer = ciAnswer([path]);
		assert.equal(answer.code, true, path);
		assert.equal(answer.bun, true, path);
		assert.equal(answer.unieval, true, path);
		assert.equal(answer.faithfulness, false, path);
	}
	const wireAnswer = ciAnswer(['packages/common-contracts/src/schemas/faithfulness-evaluation.schema.ts']);
	assert.equal(wireAnswer.code, true);
	assert.equal(wireAnswer.bun, true);
	assert.equal(wireAnswer.faithfulness, true);
	assert.equal(wireAnswer.unieval, true);
	assert.equal(ciAnswer(['services/summary_evaluator/src/summary_evaluator/serve_http/serve_api.py']).unieval, true);
});

function tmpdir() {
	const path = resolve(FRONTEND, '../backend/var/checks/scope-tests');
	mkdirSync(path, { recursive: true });
	return path;
}

test('the browser config keeps the local inventory and offline safety dependency', () => {
	const configUrl = pathToFileURL(join(FRONTEND, 'playwright.config.ts')).href;
	const source = `import config from ${JSON.stringify(configUrl)};
		console.log(JSON.stringify(config.projects.map(({ name, testMatch, dependencies = [] }) =>
			({ name, testMatch, dependencies }))));`;
	const projects = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source], {
		cwd: FRONTEND, encoding: 'utf8'
	}));
	const inventory = groupedSpecs(join(FRONTEND, 'tests'));
	assert.deepEqual(projects, FRONTEND_GROUPS.filter((group) => group !== 'logic').map((name) => ({
		name,
		testMatch: inventory[name].map((filename) => `**/${filename}`),
		dependencies: ['reader', 'console'].includes(name) ? ['offline'] : []
	})));
});

test('a window helper edit selects all its console consumers under either path convention', () => {
	for (const name of ['controls', 'readout', 'server-panels']) {
		for (const separator of ['/', '\\']) {
			const path = ['frontend', 'tests', 'support', 'console-window', `${name}.ts`].join(separator);
			const selection = selectPaths([path]);
			assert.deepEqual(selection.groups, ['logic', 'console', 'publishing'], path);
			assert.equal(selection.reasons[0].reason, 'shared window controls and focused route window consumers', path);

		}
	}
});

test('query foundation checks are registered in their real execution tiers', () => {
	const inventory = groupedSpecs(join(FRONTEND, 'tests'));
	for (const [group, names] of [['logic', [
		'console-canary-host-halves', 'console-drawn-cells', 'console-panel-queries',
		'console-waiting', 'recorded-slices'
	]]]) {
		for (const name of names) {
			assert.ok(inventory[group].includes(`${name}.spec.ts`), name);
			for (const separator of ['/', '\\']) {
				const path = ['frontend', 'tests', `${name}.spec.ts`].join(separator);
				assert.deepEqual(selectPaths([path]).groups, [group], path);
			}
		}
	}
});

test('named frontend specs map to their declared groups', () => {
	assert.equal(groupForSpec('console-machine-data.spec.ts'), 'logic');
	for (const name of [
		'console-host-spans', 'console-machine-split', 'console-machine', 'tokens',
		'console-date-axis', 'console-model-work', 'console-readout-data'
	]) {
		assert.equal(groupForSpec(`${name}.spec.ts`), 'logic', name);
		assert.deepEqual(selectPaths([`frontend/tests/${name}.spec.ts`]).groups, ['logic'], name);
	}
	assert.equal(groupForSpec('frame.spec.ts'), 'logic');
	assert.equal(groupForSpec('panel-captures.spec.ts'), undefined);
	assert.equal(groupForSpec('panel-sufficiency.spec.ts'), undefined);
	for (const retired of ['console-machine-cards', 'console-disk-reads', 'processor-lost']) {
		assert.equal(groupForSpec(`${retired}.spec.ts`), undefined, retired);
	}
	assert.equal(groupForSpec('new-feature.spec.ts'), undefined);
});

test('extracted console logic keeps source changes covered with browser consumers', () => {
	for (const path of [
		'frontend/src/lib/charts/run-history.ts', 'frontend/src/lib/charts/series.ts',
		'frontend/src/lib/server/model-work.ts', 'frontend/src/lib/charts/readout.ts',
		'frontend/src/lib/charts/machine.ts', 'frontend/src/lib/charts/stack-types.ts'
	]) {
		assert.deepEqual(selectPaths([path]).groups, [...FRONTEND_GROUPS], path);
	}
	assert.equal(groupForSpec('console.spec.ts'), 'logic');
	assert.equal(groupForSpec('console-data-explorer-still.spec.ts'), 'console');
	assert.equal(groupForSpec('console-new-question.spec.ts'), undefined);
	assert.equal(groupForSpec('console-built-page.spec.ts'), undefined);
});

test('Voices panel inputs keep narrow route consumers and unknown-path broad coverage', () => {
	for (const name of ['feeds-failed.ts', 'FeedTiles.svelte', 'why-chosen.ts', 'WatchlistPanel.svelte']) {
		for (const separator of ['/', '\\']) {
			const path = ['frontend', 'src', 'lib', 'console', 'voices', name].join(separator);
			assert.deepEqual(selectPaths([path]).groups, ['logic', 'console', 'publishing'], path);

		}
	}
	assert.deepEqual(selectPaths(['frontend/src/lib/console/voices/feeds-failed.ts', 'unknown-area/module.ts']).groups,
		['backend', ...FRONTEND_GROUPS]);
	assert.deepEqual(selectPaths(['frontend/src/lib/console/unmapped/panel.ts']).groups, [...FRONTEND_GROUPS]);
	assert.deepEqual(groupedSpecs(join(FRONTEND, 'tests')).console,
		['console-data-explorer-still.spec.ts', 'console-machine-journey.spec.ts', 'console-model-builder.spec.ts',
			'console-model-ledgers.spec.ts', 'console-operations-loading.spec.ts',
			'console-pipelines-cold.spec.ts', 'console-pipelines-components.spec.ts', 'console-pipelines-days.spec.ts',
			'console-pipelines-lifecycle.spec.ts', 'console-pipelines-reserved.spec.ts',
			'console-pipelines-retained-compression.spec.ts', 'console-pipelines-retained-failure.spec.ts',
			'console-pipelines-retained-item-cost.spec.ts',
			'console-pipelines-retained-window.spec.ts', 'console-pipelines-sufficiency.spec.ts',
			'console-pipelines-timeline-page.spec.ts', 'console-pipelines-window-page.spec.ts',
			'console-telemetry-heal.spec.ts', 'console-thinkle.spec.ts', 'console-topic-thread.spec.ts',
			'console-voices-journey.spec.ts']);
});

test('Hardware native readers and representative boundaries remain in the closed inventory', () => {
	assert.equal(groupForSpec('console-machine-journey.spec.ts'), 'console');
	assert.deepEqual(selectPaths(['frontend/tests/console-machine-journey.spec.ts']).groups, ['console']);

	for (const name of ['records.ts', 'MachineCharts.svelte', 'PlatformMixPanel.svelte']) {
		for (const separator of ['/', '\\']) {
			const path = ['frontend', 'src', 'lib', 'console', 'machine', name].join(separator);
			assert.deepEqual(selectPaths([path]).groups, ['logic', 'console', 'publishing'], path);

		}
	}
});

test('grouped specs follow only the explicit inventory', () => {
	const directory = mkdtempSync(join(tmpdir(), 'idhazh-groups-'));
	try {
		const expected = groupedSpecs(join(FRONTEND, 'tests'));
		for (const names of Object.values(expected)) {
			for (const filename of names) writeFileSync(join(directory, filename), '');
		}
		writeFileSync(join(directory, 'unlisted-feature.spec.ts'), '');
		assert.deepEqual(groupedSpecs(directory), expected);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('a missing named spec fails explicitly', () => {
	const directory = mkdtempSync(join(tmpdir(), 'idhazh-groups-'));
	try {
		assert.throws(
			() => groupedSpecs(directory),
			/Declared test .* is missing; update scripts\/test-groups\.ts\./
		);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('shared styles, layouts and dependencies include console coverage', () => {
	for (const path of [
		'frontend/src/styles/tokens.css', 'frontend/src/routes/+layout.svelte',
		'frontend/package.json', 'frontend/package-lock.json', 'frontend/tests/support/day-loader.ts'
	]) {
		assert.deepEqual(selectPaths([path]).groups, [...FRONTEND_GROUPS], path);
	}
});

test('data helpers select ledger logic and console consumers without unrelated frontend groups', () => {
	for (const path of [
		'frontend/src/lib/data/ledger.ts', 'frontend/src/lib/data/engine.ts',
		'frontend/src/lib/data/nested/query.ts', String.raw`frontend\src\lib\data\page-keeper.ts`
	]) {
		const selection = selectPaths([path]);
		assert.deepEqual(selection.groups, ['logic', 'console', 'publishing'], path);
		assert.deepEqual(selection.backendFiles, []);
		assert.equal(selection.tooling, false);
		assert.equal(selection.reasons[0].reason, 'ledger queries and console consumers');
	}
});

test('each route-owned config selects local console checks', () => {
	for (const route of ['pipelines', 'model', 'machine', 'voices', 'judgement', 'data-explorer']) {
		for (const path of [
			`config/console/${route}.json`, `config\\console\\${route}.json`
		]) {
			const selection = selectPaths([path]);
			assert.deepEqual(selection.groups, ['logic', 'console', 'publishing'], path);
			assert.equal(selection.code, true, path);
			assert.equal(selection.tooling, false, path);
			assert.equal(selection.reasons[0].reason, 'route-owned console config and panel checks', path);



		}
	}
	assert.deepEqual(selectPaths(['docs/a.md', 'config/console/machine.json']).groups, ['logic', 'console', 'publishing']);
	assert.deepEqual(selectPaths(['config/console/machine.json', 'frontend/src/routes/+layout.svelte']).groups, [...FRONTEND_GROUPS]);
	assert.deepEqual(selectPaths(['config/console/machine.json', 'unknown-area/module.ts']).groups, ['backend', ...FRONTEND_GROUPS]);
	assert.deepEqual(selectPaths(['config/console-other/machine.json']).groups, ['backend', ...FRONTEND_GROUPS]);
});

test('route-owned expectations remain console inputs after extraction', () => {
	for (const route of ['pipelines', 'model', 'machine', 'voices', 'judgement', 'data-explorer', 'index']) {
		for (const file of [`frontend/tests/support/console-expect/console-band/${route}.ts`]) {
			for (const path of [file, file.replaceAll('/', '\\')]) {
				assert.deepEqual(selectPaths([path]).groups, ['logic', 'console', 'publishing'], path);

			}
		}
	}

});

test('the shared panel frame reaches all local frontend groups', () => {
	assert.deepEqual(selectPaths(['frontend/src/lib/components/Panel.svelte']).groups, [...FRONTEND_GROUPS]);
});

test('the data mapping preserves broader mixed edits and the unknown-path fallback', () => {
	const data = 'frontend/src/lib/data/slice-reader.ts';
	assert.deepEqual(selectPaths([data, 'docs/a.md']).groups, ['logic', 'console', 'publishing']);
	assert.deepEqual(selectPaths([data, 'frontend/src/routes/+layout.svelte']).groups, [...FRONTEND_GROUPS]);
	assert.deepEqual(selectPaths([data, 'new-area/module.ts']).groups, ['backend', ...FRONTEND_GROUPS]);
	assert.deepEqual(selectPaths(['frontend/src/lib/database/query.ts']).groups, [...FRONTEND_GROUPS]);
});

test('unknown inputs fail toward full coverage', () => {
	for (const path of ['new-area/module.ts', '.github/workflows/ci.yml']) {
		assert.deepEqual(selectPaths([path]).groups, ['backend', ...FRONTEND_GROUPS], path);
		assert.equal(selectPaths([path]).backendFiles, null);
	}
});

test('a backend module or contract selects the whole backend suite locally', () => {
	for (const path of ['backend/idhazh/evals/retrieval.py', 'backend/idhazh/config.py', 'backend/idhazh/contracts/digest_day.py']) {
		assert.deepEqual(selectPaths([path]).groups, ['backend'], path);
		assert.equal(selectPaths([path]).backendFiles, null, path);
	}
});

test('documentation alone starts no code suite and cannot hide a mixed edit', () => {
	assert.deepEqual(selectPaths(['docs/reference/pipeline-cost.md', 'TODO/a-plan.md']).groups, []);
	const mixed = selectPaths(['docs/a.md', 'frontend/src/routes/console/+page.svelte']);
	assert.deepEqual(mixed.groups, ['logic', 'console', 'publishing']);
	assert.equal(mixed.reasons.length, 2);
});

test('CI selects only applicable extra suites on top of the checks for any code change', () => {
	const cases = [
		[['docs/a.md', 'TODO/a-plan.md'], false, false, false, false, false],
		[['backend/idhazh/config.py'], true, false, false, false, false],
		[['frontend/src/routes/+page.svelte'], true, false, true, false, false],
		[['frontend/scripts/build-canary.mjs'], true, false, true, true, false],
		[['docs/a.md', 'packages/common-contracts/src/config.ts'], true, true, true, false, true, true, false, false, true, true],
		[['config/hono-server.json'], true, true, false, false, true, true, false, false, true, true],
		[['tests/fixtures/feed-ingest-plan/entry-points/response.json'], true, true, true, false, false],
		[['backend/idhazh/contracts/digest_day.py'], true, false, false, false, false],
		[['frontend/src/lib/payload/project.ts'], true, true, true, false, false],
		[['services/text-encoder/src/load-encoder-model.ts'], true, false, true, false, true],
		[['services/cluster-stories/src/serve-cluster-api.ts'], true, false, true, false, true, false, false, false, false, true],
		[['services/digest-publisher/src/run-digest-publisher.ts'], true, true, true, false, true],
		[['packages/assign-heir-ids/src/assign-heir-ids.ts'], true, true, true, false, true, false, false, false, false, true],
		[['packages/data-delivery/src/safe-persist-data.ts'], true, true, true, false, true, false, false, false, true, true],
		[['.github/actions/digest-publisher-runtime/action.yml'], true, false, true, false, true, false, false, true],
		[['.github/workflows/pages.yml'], true, false, true, false, false, false, false, true],
		[['.github/scripts/ai-pipeline.ts'], true, true, true, false, false],
		[['services/content-similarity-judge/src/own-cluster-draw-process.ts'], true, true, false, false, true],
		[['services/content-similarity-judge/src/load-cluster-encoder-task.ts'], true, true, false, false, true],
		[['services/content-similarity-judge/test/owned-cluster-draw.test.ts'], true, true, false, false, true],
		[['.github/workflows/ci.yml'], true, true, true, true, true, true, true, true, true, true],
		[['full-ci-run'], true, true, true, true, true, true, true, true, true, true],
		[['unresolved-change-base'], true, true, true, true, true, true, true, true, true, true],
		[['services/track-topics/src/build-topic-map.ts'], true, false, true, false, false, false, false, false, false, true],
		[['services/store-vectors/src/open-vector-store.ts'], true, true, false, false, false, false, false, false, false, true],
		[['docs/concepts/topics/join-an-event.html'], true, false, false, false, false, false, false, false, false, true],
		[['config/models/ornith-1.5-9b-q4km.json'], true, true, true, false, false, false, false, false, false, true]
	];
	for (const [paths, code, bun, logic, tooling, text_encoder, faithfulness = false, unieval = false, workflow_files = false, gardener = false, track_topics = false] of cases) {
		assert.deepEqual(ciAnswer(paths), { code, bun, logic, tooling, text_encoder, faithfulness, unieval, gardener, track_topics, workflow_files }, paths.join(', '));
	}
});

test('the Gardener package and what it reads select its own job', () => {
	for (const path of [
		'services/gardener/src/plan-gardener-shards.ts', 'services/gardener/bun.lock',
		'config/gardener/traces.json', 'config/gardener/config/idhazh_gardener.json',
		'packages/common-contracts/src/schemas/gardener-plan.schema.ts',
		'config/gardener-service.json', 'config/hono-server.json', 'services/serve-pipeline-apis/src/create-api-app.ts',
		'packages/ledger-file-writer/src/index.ts', 'packages/data-delivery/src/land-completed-main-batch.ts',
		'config/push-retry.json', 'config/data-delivery.json',
		'frontend/scripts/test-scope.ts', '.github/workflows/ci.yml', 'full-ci-run', 'unresolved-change-base'
	]) {
		for (const separator of ['/', '\\']) {
			assert.equal(ciAnswer([path.replaceAll('/', separator)]).gardener, true, path);
		}
	}
	for (const path of [
		'docs/a.md', 'backend/idhazh/config.py',
		'services/top-stories/src/select-top-stories.ts', '.github/workflows/idhazh-gardener.yml'
	]) {
		assert.equal(ciAnswer([path]).gardener, false, path);
	}
});

test('the Gardener package selects its own job and no Python suite', () => {
	for (const separator of ['/', '\\']) {
		const path = 'services/gardener/src/plan-gardener-shards.ts'.replaceAll('/', separator);
		assert.deepEqual(selectPaths([path]).groups, [], path);
		const answer = ciAnswer([path]);
		assert.equal(answer.code, true, path);
		// Its own job checks and tests the package, so the Bun gate of the other packages is not selected for it.
		assert.equal(answer.bun, false, path);
	}
});

test('changes to the digest faithfulness path select its owned-model check', () => {
	for (const path of [
		'services/faithfulness-scorer/scripts/prepare-assets.ts',
		'services/faithfulness-scorer/src/load-faithfulness-model.ts',
		'tests/fixtures/hhem-evaluator/model-predictions.json'
	]) {
		const selected = ciAnswer([path]);
		assert.equal(selected.faithfulness, true, path);
		assert.equal(selected.text_encoder, false, path);
	}
});

test('the work-shard runtime selects the checks of the APIs it prepares and of the wrappers its composer names', () => {
	const action = ciAnswer(['.github/actions/prepare-work-apis/action.yml']);
	assert.equal(action.faithfulness, true);
	assert.equal(action.text_encoder, true);
	assert.equal(ciAnswer(['services/faithfulness-scorer/src/run-faithfulness-task.ts']).bun, true);
	assert.equal(ciAnswer(['services/text-encoder/src/run-search-encoder-task.ts']).bun, true);
});

test('a change to the Council similarity draw wiring runs the owned encoder check', () => {
	assert.equal(ciAnswer(['tools/council-caller/src/judges/run-content-similarity-judge.ts']).text_encoder, true);
});

test('a change to the workflow lint settings runs the workflow lint', () => {
	assert.equal(ciAnswer(['.github/actionlint.yaml']).workflow_files, true);
});

test('the protected model-label document selects its logic contract', () => {
	const page = CONSOLE_MODEL_LABELS_PAGE;
	assert.ok(existsSync(join(FRONTEND, '..', page)));
	assert.deepEqual(selectPaths([page]).groups, ['logic']);
	assert.equal(selectPaths([page]).reasons[0].reason, 'documentation a test reads');
	const answer = ciAnswer([page]);
	assert.equal(answer.code, true);
	assert.equal(answer.logic, true);
});

test('the chart vocabulary page selects the logic spec that reads it', () => {
	const page = CHART_VOCABULARY_PAGE;
	assert.ok(existsSync(join(FRONTEND, '..', page)), `${page} is gone, so the spec that reads it cannot pass`);
	assert.deepEqual(selectPaths([page]).groups, ['logic']);
	assert.equal(selectPaths([page]).reasons[0].reason, 'documentation a test reads');
	const answer = ciAnswer([page]);
	assert.equal(answer.code, true);
	assert.equal(answer.logic, true);
});

test('a tool nothing else runs selects only its own tooling test', () => {
	const selection = selectPaths(['frontend/scripts/check-doc-load.ts']);
	assert.deepEqual(selection.groups, []);
	assert.equal(selection.tooling, true);
	// A closed list, not a directory rule: the check runner runs this one.
	assert.deepEqual(selectPaths(['frontend/scripts/lock-heavy-gates.ts']).groups, [...FRONTEND_GROUPS]);
});

test('a changed backend test module selects only itself, flat or inside a package', () => {
	// A selector that only knew the flat shape would answer "documentation only"
	// for a change to a module inside a package and run nothing at all.
	for (const path of ['backend/tests/test_pack_vectors.py', 'backend/tests/contracts/test_encoder_reading.py']) {
		const selection = selectPaths([path]);
		assert.deepEqual(selection.groups, ['backend'], path);
		assert.deepEqual(selection.backendFiles, [path]);
		assert.equal(selection.reasons[0].reason, 'changed backend test module');
	}
});

test('a config change includes both languages', () => {
	const selection = selectPaths(['config/appearance.json']);
	assert.deepEqual(selection.groups, ['backend', ...FRONTEND_GROUPS]);
	assert.equal(selection.code, true);
});

test('the reference-set tools select their own Bun checks', () => {
	const path = 'services/label-items/src/build-reference-set.ts';
	assert.deepEqual(selectPaths([path]).groups, []);
	const answer = ciAnswer([path]);
	assert.equal(answer.code, true);
	assert.equal(answer.bun, true);
	assert.equal(answer.logic, false);
});

test('the command CI runs prints one line per suite for the changed range', () => {
	const root = mkdtempSync(join(tmpdir(), 'idhazh-ci-scope-'));
	const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' });
	try {
		git('init', '--quiet');
		writeFileSync(join(root, 'seed'), 'original\n');
		git('add', 'seed');
		git('commit', '--quiet', '-m', 'seed');
		const base = git('rev-parse', 'HEAD').trim();
		mkdirSync(join(root, 'services', 'feed-ingest-plan'), { recursive: true });
		writeFileSync(join(root, 'services', 'feed-ingest-plan', 'bun.lock'), 'changed\n');
		git('add', 'services/feed-ingest-plan/bun.lock');
		git('commit', '--quiet', '-m', 'change');
		const printed = execFileSync(process.execPath, [join(FRONTEND, 'scripts/test-scope.ts'), '--ci'], {
			cwd: root, encoding: 'utf8', env: { ...process.env, BASE: base, HEAD: git('rev-parse', 'HEAD').trim() }
		});
		assert.deepEqual(Object.fromEntries(printed.trim().split('\n').map((line) => line.split('='))), {
			code: 'true', bun: 'true', logic: 'false', tooling: 'false', text_encoder: 'false', faithfulness: 'false',
			unieval: 'false', gardener: 'false', track_topics: 'false', workflow_files: 'false'
		});
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('changed paths include commits, staged, unstaged, untracked and both rename sides', () => {
	const root = mkdtempSync(join(tmpdir(), 'idhazh-changes-'));
	const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' });
	try {
		git('init', '--quiet');
		for (const name of ['seed', 'old-name', 'unstaged']) writeFileSync(join(root, name), 'original\n');
		git('add', 'seed', 'old-name', 'unstaged');
		git('commit', '--quiet', '-m', 'seed');
		const base = git('rev-parse', 'HEAD').trim();
		writeFileSync(join(root, 'seed'), 'committed\n');
		git('add', 'seed');
		git('commit', '--quiet', '-m', 'change');
		git('mv', 'old-name', 'new-name');
		writeFileSync(join(root, 'unstaged'), 'dirty\n');
		mkdirSync(join(root, 'untracked'));
		writeFileSync(join(root, 'untracked', 'file'), 'new\n');
		assert.deepEqual(changedPaths(root, base), ['new-name', 'old-name', 'seed', 'unstaged', 'untracked/file']);
		assert.deepEqual(changedPaths(root, base, 'HEAD', false), ['seed']);
		assert.deepEqual(selectionForChange(root, 'missing-ref').groups, ['backend', ...FRONTEND_GROUPS]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { anchorsOf, findDocFaults, measureDocPages } from '../check-doc-load.ts';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CLI = join(FRONTEND, 'scripts/check-doc-load.ts');
const WELL_FORMED = '# Title\n\n**Last Updated**: 2026-09-20\n\nOne answer.\n\n## See also\n\n- [the neighbour](neighbour.md)\n';

function tree(pages, run) {
	const parent = resolve(FRONTEND, '../backend/var/checks/doc-load-tests');
	mkdirSync(parent, { recursive: true });
	const root = mkdtempSync(join(parent, 'tree-'));
	try {
		for (const [name, body] of Object.entries(pages)) {
			mkdirSync(dirname(join(root, name)), { recursive: true });
			writeFileSync(join(root, name), body);
		}
		run(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

const PAGES = {
	'docs/concepts/heavy.md': `# Heavy\n\n## One\n\n${'filler. '.repeat(400)}\n\n## Two\n\n${'filler. '.repeat(400)}\n\nSee [light](../reference/light.md).\n`,
	'docs/reference/light.md': '# Light\n\n## Only\n\nshort.\n',
	'docs/reference/orphan.md': '# Orphan\n\n## Only\n\nThis was corrected 2026-01-01.\n'
};

test('named pages are measured heaviest first, counting links between them only', () => {
	tree(PAGES, (root) => {
		const rows = measureDocPages(root, [...Object.keys(PAGES), '../elsewhere.md', 'docs/gone.md']);
		assert.deepEqual(rows.map((row) => row.name),
			['docs/concepts/heavy.md', 'docs/reference/orphan.md', 'docs/reference/light.md']);
		assert.equal(rows[0].h2, 2);
		assert.equal(rows[1].superseded, 1);
		assert.equal(rows[2].from, 1);
		assert.equal(measureDocPages(root, ['docs/reference/light.md'])[0].from, 0);
	});
});

test('the command prints only the named pages and stays silent for a code-only change', () => {
	tree(PAGES, (root) => {
		const run = (...names) => spawnSync(process.execPath, [CLI, ...names], { cwd: root, encoding: 'utf8' });
		assert.match(run('docs/reference/light.md').stdout, /docs\/reference\/light\.md/);
		assert.doesNotMatch(run('docs/reference/light.md').stdout, /heavy/);
		assert.equal(run('config/idhazh.json').stdout, '');
		assert.equal(run().status, 2);
	});
});

test('each missing element and broken link is named on its page, and a plan gets no fault', () => {
	tree({
		'docs/a/neighbour.md': WELL_FORMED,
		'docs/a/target.md': `${WELL_FORMED}\n## The Real Heading\n`,
		'docs/a/bare.md': '# One\n\n# Two\n\ncaf\u00e9\n',
		'docs/a/fenced.md': WELL_FORMED.replace('One answer.', '```sh\n# a comment\n```'),
		'docs/a/dead.md': WELL_FORMED.replace('- [the neighbour](neighbour.md)', '- `neighbour.md`'),
		'docs/a/links.md': WELL_FORMED.replace('(neighbour.md)', '(neighbour.md) [case](Target.md) [gone](gone.md) '
			+ '[section](target.md#a-deleted-heading) [ok](target.md#the-real-heading) '
			+ '[web](https://example.org/a.md#x) `[shape](<slug>.md)`'),
		'docs/a/b/c/deep.md': WELL_FORMED.replace('(neighbour.md)', '(../../neighbour.md)'),
		'TODO/plan.md': '# A plan\n'
	}, (root) => {
		const faults = findDocFaults(root, ['docs/a/neighbour.md', 'docs/a/target.md', 'docs/a/bare.md',
			'docs/a/fenced.md', 'docs/a/dead.md', 'docs/a/links.md', 'docs/a/b/c/deep.md', 'TODO/plan.md']);
		assert.deepEqual(Object.fromEntries(faults), {
			'docs/a/bare.md': ['2 H1 titles, and the standard asks for exactly one',
				'no **Last Updated**: YYYY-MM-DD in the first 5 lines', 'no "## See also", so the page is a dead end',
				'1 non-ASCII characters, first: U+00E9'],
			'docs/a/dead.md': ['"## See also" carries no link, which is the same dead end'],
			'docs/a/links.md': ['links to a page that is not there: Target.md', 'links to a page that is not there: gone.md',
				'links to a section that is not there: target.md#a-deleted-heading'],
			'docs/a/b/c/deep.md': ['nested past docs/<tier>/<topic>/<file>.md, so it is two topics']
		});
	});
});

test('a heading becomes the anchor GitHub would give it, and a fenced heading gives none', () => {
	assert.deepEqual([...anchorsOf('## What the grader\'s bias **is**, at `4 vCPU`\n```sh\n## not a heading\n```\n')],
		['what-the-graders-bias-is-at-4-vcpu']);
});

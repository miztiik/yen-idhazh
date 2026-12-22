import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../tokenize-like-the-reader.mjs', import.meta.url));
const CLS = 101;
const SEP = 102;

function tokenize(texts, maxTokens = 256) {
	const run = spawnSync(process.execPath, [SCRIPT, '--max-tokens', String(maxTokens)], {
		input: JSON.stringify(texts),
		encoding: 'utf8',
		maxBuffer: 16 * 1024 * 1024
	});
	return { ...run, reading: run.status === 0 ? JSON.parse(run.stdout) : null };
}

test('the two punctuation boundaries read the ids the runner and the service must keep', () => {
	const { reading } = tokenize(['a\u061db', 'a\u0c84b']);
	assert.deepEqual(reading.ids, [
		[CLS, 1037, 100, 1038, SEP],
		[CLS, 1037, 100, 1038, SEP]
	]);
});

test('a text past the cap is cut at the cap, and the library keeps no closing separator, as a tab reads it', () => {
	const long = Array(5000).fill('word').join(' ');
	for (const cap of [256, 64, 3]) {
		const [ids] = tokenize([long], cap).reading.ids;
		assert.equal(ids.length, cap, `cap ${cap}`);
		assert.equal(ids[0], CLS);
		// The reader's library slices to the cap and does not restore the separator that the search service
		// restores and every committed vector keeps. This script must not repair it: the difference is
		// what the measurement reads.
		assert.notEqual(ids.at(-1), SEP, `cap ${cap}`);
	}
});

test('ids come back one list per text, in order, with the library and runtime named', () => {
	const { reading } = tokenize(['Solar capacity rose.', 'Solar capacity rose.']);
	assert.deepEqual(reading.ids, [
		[CLS, 5943, 3977, 3123, 1012, SEP],
		[CLS, 5943, 3977, 3123, 1012, SEP]
	]);
	assert.match(reading.library_version, /^\d+\.\d+\.\d+/);
	assert.match(reading.runtime, /^node \d+/);
});

test('a refusal names the step and never quotes the text it was handed', () => {
	const planted = 'a planted sentence that must not reach stderr';
	const run = spawnSync(process.execPath, [SCRIPT, '--max-tokens', '256'], {
		input: `{"not":"an array","text":"${planted}"`,
		encoding: 'utf8'
	});
	assert.equal(run.status, 1);
	assert.match(run.stderr, /stdin is not JSON/);
	assert.ok(!run.stderr.includes(planted));
});

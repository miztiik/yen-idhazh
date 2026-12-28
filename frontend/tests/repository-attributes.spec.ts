/** May Git ever splice two writers' bytes into one committed file? */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

// A union merge once stacked two appends to one shared file. Every ledger writer has files of its own now.
test('no path takes a union merge driver', () => {
	const rules = readFileSync(`${REPO}/.gitattributes`, 'utf8').split('\n')
		.filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
	expect(rules.filter((line) => line.includes('merge=union'))).toEqual([]);
});

test('a trace file one writer owns takes no merge driver', () => {
	const trace = 'state/traces/2026/10/09/2026-10-09-1-1-work-01.jsonl';
	const answer = execFileSync('git', ['check-attr', 'merge', '--', trace], { cwd: REPO, encoding: 'utf8' });
	expect(answer.trim()).toBe(`${trace}: merge: unspecified`);
});

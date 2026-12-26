/** Which step of the test site does this command name: the day, its score keys, its ledger rows or its console band? */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildCanaryTree } from './canary-day/build-canary-tree';
import { fileCanaryState } from './canary-day/file-canary-state';
import { scoredKeys } from './canary-day/file-scores';
import { writeConsolePayloads } from './canary-day/write-console-payloads';

const { values } = parseArgs({ options: {
	out: { type: 'string', default: 'backend/var/canary/digest' },
	state: { type: 'string', default: 'backend/var/canary/state' },
	// Print each scored item's url key, read back from the filed ledger.
	'scored-keys': { type: 'boolean', default: false },
	// File the item-health and host rows the site fixture staged under this folder, then pack.
	'file-fixture-rows': { type: 'string' },
	// Also file the browser fixture's serving observations against the staged hosts.
	'with-serving-fixture': { type: 'boolean', default: false },
	// Write only the console band, once every ledger writer of the fixture has finished.
	'console-payloads-only': { type: 'boolean', default: false }
} });
if (values['with-serving-fixture'] && values['file-fixture-rows'] === undefined) {
	throw new Error('--with-serving-fixture requires --file-fixture-rows');
}
const digest = resolve(values.out);
const state = resolve(values.state);

if (values['scored-keys']) {
	console.log(JSON.stringify(scoredKeys(state)));
} else if (values['file-fixture-rows'] !== undefined) {
	fileCanaryState(digest, state, resolve(values['file-fixture-rows']), values['with-serving-fixture']);
} else if (values['console-payloads-only']) {
	console.log(`wrote ${writeConsolePayloads(digest, state)} console payload file(s) the browser suite fetches`);
} else {
	buildCanaryTree(digest, state);
}

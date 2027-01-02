import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { frameLabReport } from '../frame-lab-report.ts';
import { numberedReports } from '../lab-reports.mjs';

test('a served report offers the site menu and runs only the theme script', () => {
	const report = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'">` +
		`<nav id="site-menu" class="site-menu"><a href="../../">Today's digest</a></nav>`;
	const out = frameLabReport(report, '<nav id="site-menu">site</nav>');
	assert.ok(out.includes('<nav id="site-menu">site</nav>') && !out.includes("Today's digest"));
	const [, script] = out.match(/<script>([\s\S]*?)<\/script>/);
	assert.ok(out.includes(`script-src 'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`));
	assert.equal(frameLabReport('<p>no menu</p>', ''), null);
});

test('finds each day\'s reports by counting up, inside the configured days', () => {
	const root = mkdtempSync(join(tmpdir(), 'lab-reports-'));
	try {
		const folder = join(root, 'lab', 'small-model-tests');
		mkdirSync(folder, { recursive: true });
		for (const id of ['20261225-1', '20261225-2', '20261225-4', '20261224-1', '20261201-1']) {
			writeFileSync(join(folder, `${id}.html`), '');
		}
		assert.deepEqual(numberedReports(root, 3, new Date('2026-12-25T00:30:00Z')), [
			'lab/small-model-tests/20261225-1.html',
			'lab/small-model-tests/20261225-2.html',
			'lab/small-model-tests/20261224-1.html'
		]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

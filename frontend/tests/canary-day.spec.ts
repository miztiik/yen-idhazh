/**
 * Does the canary day hold the states its pages draw, and leave an earlier build
 * alone when it cannot make its search vectors?
 */
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DigestBandSchema } from '../../packages/common-contracts/src/schemas/digest-day.schema';
import { FeedHealthRowSchema } from '../../packages/common-contracts/src/schemas/feed-health.schema';
import { composeCanaryItems } from '../scripts/canary-day/compose-canary-items';
import { canaryFeedHealth } from '../scripts/canary-day/file-feed-health';
import { readAppSettings } from '../scripts/canary-day/read-canary-settings';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the day holds every confidence band, a cut and an uncut article, and one cut abstract', () => {
	const items = composeCanaryItems(readAppSettings().evaluation);

	expect(new Set(items.map((item) => item.band))).toEqual(new Set(DigestBandSchema.options));
	expect(new Set(items.map((item) => item.truncated))).toEqual(new Set([true, false]));
	// The browser specs address this item by position in the day, so there is exactly one.
	const cutAbstracts = items.filter((item) => item.source_form === 'abstract' && item.truncated);
	expect(cutAbstracts).toHaveLength(1);
	expect(cutAbstracts[0]?.reader_note).toBeTruthy();
});

test('the saved feed results fill every feed-health column and every robots answer', () => {
	const rows = canaryFeedHealth();
	const unfilled = FeedHealthRowSchema.keyof().options
		.filter((column) => rows.every((row) => row[column] === null || row[column] === ''));

	// A publisher identity stays empty where no reviewed mapping names one.
	expect(unfilled.filter((column) => column !== 'publisher_id')).toEqual([]);
	expect(new Set(rows.map((row) => row.robots_outcome))).toEqual(new Set(['allowed', 'denied', 'unreachable', null]));
});

test('a build without the search encoder stops before it clears the earlier site', ({}, info) => {
	const root = info.outputPath('site');
	const kept = path.join(root, 'digest', 'kept');
	mkdirSync(path.dirname(kept), { recursive: true });
	writeFileSync(kept, 'earlier output');
	const env = { ...process.env };
	delete env.IDHAZH_SEARCH_ENCODER_BINDING;

	const run = spawnSync('bun', [
		'run', '--no-install', 'scripts/build-canary-day.ts',
		'--out', path.join(root, 'digest'), '--state', path.join(root, 'state')
	], { cwd: FRONTEND, env, encoding: 'utf8' });

	expect(run.status, run.stderr).not.toBe(0);
	expect(run.stderr).toContain('run-search-encoder-task.ts');
	expect(readFileSync(kept, 'utf8')).toBe('earlier output');
});

/** In what order is the test site's digest tree and state tree written from empty? */
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { attackManifest, quietDays } from './declare-canary-runs';
import { composeCanaryItems } from './compose-canary-items';
import { DATE, EARLIER_DAYS, REPO, sha256Hex } from './declare-canary-day';
import { fileFeedHealth } from './file-feed-health';
import { fileScores } from './file-scores';
import { fileStoryClusters } from './file-story-clusters';
import { fileThinklePage } from './file-thinkle-page';
import { readAppSettings, type AppSettings } from './read-canary-settings';
import { DIGEST_FIXTURE, askProgram, fileRunRecords, runProgram } from './run-canary-programs';
import { searchAttackDay, writeAttackDay } from './write-attack-day';

const FEED_READS = 'services/digest-publisher/src/write-fixture-feed-health.ts';
const CHOSEN_ARTICLES = 'services/digest-publisher/src/write-fixture-selected-articles.ts';
const SOURCE_HEALTH = 'services/digest-publisher/src/write-fixture-source-health.ts';

/**
 * Delete every folder a canary build writes, so the build is a function of this
 * code and never of what an earlier build left: the ledgers under `state/` are
 * append-only, and a day left from another build would stay the newest day. Each
 * folder is named, never found by a walk; a file the build never writes stays.
 */
export function clearCanaryOutput(digest: string, state: string): void {
	const site = dirname(digest);
	for (const folder of [
		digest, join(site, 'assist', 'index'), join(site, 'console'), join(site, 'lab', 'thinkle'),
		// Public outputs no build writes any more.
		...['machine', 'run-days', 'day-metrics', 'telemetry', 'run-timeline'].map((name) => join(site, name)),
		state
	]) {
		rmSync(folder, { recursive: true, force: true });
	}
}

/** Print a path below the repository root the way it leaves the process: relative and POSIX. */
const shown = (path: string) => relative(REPO, path).replaceAll('\\', '/');

export function buildCanaryTree(digest: string, state: string): void {
	const settings = readAppSettings();
	// Vectors come first, so a build with no search encoder leaves the earlier output in place.
	writeCanaryTree(digest, state, settings, searchAttackDay(composeCanaryItems(settings.evaluation)));
}

export function writeCanaryTree(
	digest: string, state: string, settings: AppSettings, searched: ReturnType<typeof searchAttackDay>
): void {
	clearCanaryOutput(digest, state);

	const quiet = quietDays();
	runProgram(DIGEST_FIXTURE, ['write-days', digest], {
		days: quiet.map(({ day }) => day), manifests: quiet.map(({ manifest }) => JSON.stringify(manifest))
	});
	const first = quiet[0]!.day;
	fileStoryClusters(state, first, readFileSync(join(digest, ...first.date.split('-'), 'digest.json')));
	const { day, bytes } = writeAttackDay(digest, searched.items, searched.embeddings, settings.visuals);
	fileStoryClusters(state, day, bytes);
	const runs = attackManifest(day.items.length);
	runProgram(DIGEST_FIXTURE, ['write-days', digest], { days: [], manifests: [JSON.stringify(runs)] });
	const checks = fileFeedHealth(state);
	const feedReads = fileRunRecords(FEED_READS, state);
	const chosen = fileRunRecords(CHOSEN_ARTICLES, state);
	const sources = askProgram<{ sources: number }>(SOURCE_HEALTH, ['--out', dirname(digest), '--date', DATE]).sources;
	fileThinklePage(dirname(digest));
	const scored = fileScores(state, day.items, settings.evaluation);
	// The day record carries no timing: the site fixture files item-health later, and
	// the counts the console reads from it come from the day and its score rows.
	const indexed = askProgram<{ months: number; entries: number; day_metrics: string }>(
		DIGEST_FIXTURE, ['write-records', digest, state], { date: DATE, dates: [...EARLIER_DAYS, DATE] }
	);

	const named = join(digest, ...DATE.split('-'));
	const drawn = day.items.filter((item) => item.visual !== null).length;
	console.log(`canary day ${DATE}: ${day.items.length} items, ${drawn} visuals, payload ${sha256Hex(bytes).slice(0, 12)}`);
	console.log(`wrote ${shown(join(named, 'digest.json'))}`);
	console.log(`wrote ${shown(join(named, 'run.json'))}: ${runs.runs.length} runs`);
	console.log(`wrote ${quiet.length} quiet days, ${EARLIER_DAYS[0]} to ${EARLIER_DAYS.at(-1)}`);
	console.log(`filed ${checks} feed results into feed-health through the ledger door`);
	console.log(`filed ${feedReads} feed reads into feed-health-state through the ledger door`);
	console.log(`filed ${chosen} chosen articles into selected-articles through the ledger door`);
	console.log(`wrote ${shown(join(dirname(digest), 'source-health.json'))}: ${sources} sources`);
	console.log(`filed ${scored} scored items into summary-quality-evals through the ledger door`);
	console.log(`wrote ${indexed.day_metrics}: 1 day-metrics record`);
	console.log(`wrote ${shown(join(dirname(digest), 'assist', 'index'))}: ${indexed.months} month(s), ${indexed.entries} entries`);
}

#!/usr/bin/env node
/** Stage only files named by the producer's publication inventory and ledger indexes. */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { assetBaseUrl } from '../asset-base.js';
import { projectDay } from '../src/lib/payload/project.ts';
import { numberedReports } from './lab-reports.mjs';
import { stagedPath } from './staged-publication.mjs';

if (process.argv[2] === '--project-day') {
	writeFileSync(1, projectDay(readFileSync(0, 'utf8')));
	process.exit(0);
}

const [
	{ publicFiles },
	{ ledgerCopy, publishedLedgers },
	{ ledgerFolders, REGISTRY },
	{ projectPlannerPublication }
] = await Promise.all([
	import('../src/lib/server/publication.ts'),
	import('./published-ledgers.mjs'),
	import('./ledger-prefixes.mjs'),
	import('./planner-publication.mjs')
]);

const digestRoot = process.env.DIGEST_ROOT
	? resolve(process.env.DIGEST_ROOT)
	: resolve('public', 'digest');
const publicRoot = resolve(digestRoot, '..');
const stateRoot = process.env.STATE_ROOT
	? resolve(process.env.STATE_ROOT)
	: resolve('..', 'state');
const servedElsewhere = assetBaseUrl() !== '';
const stagedTrees = ['digest', 'index', 'console', 'state', 'lab', 'topics'];

// These are this build's generated output directories, not the committed input.
// Replacing them also removes files the producer no longer names, with no
// discovery of either the archive or the previous build's files.
for (const tree of stagedTrees) rmSync(join('static', tree), { recursive: true, force: true });
// Cleanup only: no retired public projection is staged into this build.
for (const tree of ['machine', 'run-days', 'day-metrics', 'telemetry', 'run-timeline']) {
	rmSync(join('static', tree), { recursive: true, force: true });
}

function stage(bytes, destination) {
	mkdirSync(dirname(destination), { recursive: true });
	writeFileSync(destination, bytes);
}

let copied = 0;
let projected = 0;
let skipped = 0;
for (const file of publicFiles(publicRoot)) {
	const named = stagedPath(file, servedElsewhere);
	if (named === null) continue;
	const destination = join('static', ...named.split('/'));
	const dayPayload = /^digest\/\d{4}\/\d{2}\/\d{2}\/digest\.json$/.test(file);
	const source = join(publicRoot, ...file.split('/'));
	if (!existsSync(source)) {
		console.warn(`published visuals: inventory file ${file} is missing, skipped.`);
		skipped += 1;
		continue;
	}
	if (dayPayload) {
		let bytes;
		try {
			bytes = Buffer.from(projectDay(readFileSync(source, 'utf8')));
		} catch (cause) {
			console.warn(`published visuals: ${file} is unreadable, day skipped - ${String(cause)}`);
			skipped += 1;
			continue;
		}
		stage(bytes, destination);
		projected += 1;
	} else {
		stage(readFileSync(source), destination);
		copied += 1;
	}
}

const ledgers = publishedLedgers(REGISTRY);
const stateLabel = relative(resolve('..'), stateRoot).split(sep).join('/');
const copy = projectPlannerPublication(ledgerCopy(stateRoot, ledgers, stateLabel, undefined, REGISTRY), stateRoot);
const folders = ledgerFolders(ledgers, REGISTRY);
if (copy.refused.length > 0) {
	throw new Error(`Published ledger is incomplete:\n${copy.refused.join('\n')}`);
}
for (const file of copy.missing) {
	const ledger = ledgers.find((name) => file.startsWith(`compact/${folders[name]}/`));
	if (ledger === undefined) throw new Error(`No published ledger owns state/${file}`);
	console.log(
		`::warning title=A published ledger file is missing::file-missing ${ledger} ${stateLabel}/${file}: ` +
			'an index names it and it is not in the tree. The site is built without it, and the ' +
			'console shows the days it covers as unreachable. Re-pack that day.'
	);
}
for (const line of copy.logs ?? []) console.log(line);
if (!servedElsewhere) {
	for (const file of copy.files) {
		const bytes = copy.indexes[file] === undefined
			? readFileSync(join(stateRoot, ...file.split('/')))
			: Buffer.from(copy.indexes[file], 'utf8');
		stage(bytes, join('static', 'state', ...file.split('/')));
	}
}

const registrySource = REGISTRY;
const registryTarget = join('static', 'config', 'ledgers.json');
if (existsSync(registrySource)) stage(readFileSync(registrySource), registryTarget);
else rmSync(registryTarget, { force: true });

// The home page always asks for the hot list, so one with no pills stands in until a run commits one.
const hotList = join(publicRoot, 'topics', 'hot-stories.json');
stage(existsSync(hotList) ? readFileSync(hotList) : '{}', join('static', 'topics', 'hot-stories.json'));

// One committed file the Judgement page's Topics tab fetches; the nightly topic run replaces it.
const topicView = join(stateRoot, 'topic-tree-view', 'view.json');
if (!servedElsewhere && existsSync(topicView)) {
	stage(readFileSync(topicView), join('static', 'state', 'topic-tree-view', 'view.json'));
}

// Operator pages a workflow commits whole under public/, served at the same path. Small-model
// reports are numbered per day and found by name over the configured days; the publisher writes
// the newest one beside them, so without it there are none to look for.
// They link the stylesheets staged here, so they take the site's colours and type.
const latestReport = 'lab/small-model-tests/index.html';
if (existsSync(join(publicRoot, ...latestReport.split('/')))) {
	const { report_days: reportDays } = JSON.parse(readFileSync(join('..', 'config', 'small-model-tests.json'), 'utf8'));
	if (!Number.isInteger(reportDays) || reportDays < 1) throw new Error('config report_days must be a positive integer');
	for (const page of [latestReport, ...numberedReports(publicRoot, reportDays, new Date())]) {
		stage(readFileSync(join(publicRoot, ...page.split('/'))), join('static', ...page.split('/')));
	}
	stage(readFileSync(join('src', 'styles', 'tokens.css')), join('static', 'lab', 'tokens.css'));
	stage(readFileSync(join('src', 'styles', 'frame.generated.css')), join('static', 'lab', 'frame.css'));
	stage(readFileSync(join('src', 'styles', 'site-bar.css')), join('static', 'lab', 'site-bar.css'));
}

console.log(
	`published visuals: staged ${copied} named file(s), projected ${projected} day payload(s), ` +
		`${skipped} missing or unreadable; published ledgers: ${servedElsewhere ? 0 : copy.files.length} file(s).`
);

#!/usr/bin/env node
/**
 * Build the site out of the injection canaries instead of the real digest.
 *
 * `DIGEST_ROOT` and `STATE_ROOT` are the only switches. The canary day never
 * enters `frontend/public/`, so an attack fixture can never be published by
 * accident - which matters, because these payloads carry raw hostile markup on
 * purpose. The state root is switched with it so the console draws the fixture
 * run manifest and the fixture feed results, never the real ledger, and so the
 * site publishes the fixture's packed ledgers, never the real ones. The copy
 * step stops the build when that root is not there, because an empty ledger and
 * a working one both render.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { canaryFiles } from './canary-inventory.mjs';
import { underTheSearchEncoder } from './launch-under-search-encoder.ts';

const { values: options } = parseArgs({ options: {
	'fixtures-only': { type: 'boolean', default: false },
	'fixture-root': { type: 'string' }
} });
const CANARY = options['fixture-root']
	? resolve(options['fixture-root'])
	: resolve(process.cwd(), '..', 'backend', 'var', 'canary');
const ROOT = resolve(CANARY, 'digest');
const STATE = resolve(CANARY, 'state');
/** Where the item-health and host rows are staged as JSON, one file a ledger,
 * before `build-canary-day.ts --file-fixture-rows` files them through the
 * ledger door and deletes them. Beside the state tree, never inside it: the
 * door is the only writer of those two ledgers under `state/`. */
const FIXTURE_ROWS = resolve(CANARY, 'fixture-rows');
const CONFIG = resolve(process.cwd(), '..', 'config');

/** Run a step of the canary day builder from the repository root.
 *
 * Returns what it printed when `capture` is set; otherwise its output goes
 * straight to this process's own. */
function canaryDay(args, { capture = false, searchEncoder = false } = {}) {
	const repo = resolve(process.cwd(), '..');
	const command = ['bun', 'run', '--no-install', join('frontend', 'scripts', 'build-canary-day.ts'), ...args];
	const launch = searchEncoder
		? underTheSearchEncoder(repo, command)
		: { file: command[0], args: command.slice(1) };
	return execFileSync(launch.file, launch.args, {
		stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
		encoding: 'utf8',
		shell: false,
		cwd: repo
	});
}

/** The slot settings of the committed model, read rather than spelled.
 *
 * Found through `models_file` so pointing the pointer elsewhere moves it too,
 * which is the same route `frontend/tests/console-machine-data.spec.ts` takes
 * to check this fixture against the config. */
const COMMITTED_SERVER = JSON.parse(
	readFileSync(
		resolve(
			CONFIG,
			JSON.parse(readFileSync(resolve(CONFIG, 'idhazh.json'), 'utf8')).models_file
		),
		'utf8'
	)
).summarizer.server;

if (!existsSync(ROOT)) {
	if (options['fixtures-only']) {
		console.error('canary day is missing; --fixtures-only requires a prepared day.');
		process.exit(1);
	}
	canaryDay(['--out', ROOT, '--state', STATE], { searchEncoder: true });
}

function newestDirectory(at) {
	return readdirSync(at, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
		.at(-1);
}

/** The article key the score ledger gave each published canary item.
 *
 * The two canary ledgers are written by two programs - the day and its scores
 * by `build-canary-day.ts`, the item-health rows here - and `url_key` is the
 * key that joins them. It is a digest of the canonical address, so it is READ
 * back through the ledger door the builder filed the scores through rather than
 * derived a second time here: two derivations of one key is how the fixture
 * would come to disagree with the contract it stands in for.
 *
 * An item the scores do not name takes a stand-in key instead - see
 * `standInKey`. Those rows are the cut fixtures and the timed tails, which
 * nothing scored.
 */
function scoredKeys() {
	const printed = canaryDay(['--scored-keys', '--state', STATE], { capture: true });
	return new Map(Object.entries(JSON.parse(printed)));
}

/** A url key for a fixture item the score ledger never named.
 *
 * `UrlKey` is 64 hex characters and the reader parses every row through the
 * contract, so an item's own id cannot be the cell. A digest of that id is one
 * value per item and the same value on both runs that carry one article, which
 * is what the repeated-article row is there to prove. It stands in for a key
 * and never re-derives one: an item the scores DO name takes the key off the
 * ledger they wrote.
 */
function standInKey(id) {
	return createHash('sha256').update(id).digest('hex');
}

/** One row's cells in the ledger's column order, with no key where the row has no value. */
function stagedRow(columns, cells) {
	return Object.fromEntries(columns.flatMap((name) => {
		const value = cells[name];
		return value === undefined || value === null || value === '' ? [] : [[name, value]];
	}));
}

/** Stage one ledger's rows for `build-canary-day.ts --file-fixture-rows`, which
 * checks each against its contract and files it through the ledger door. Items
 * keep the whole-day `assemble` writer; hosts use their own production job and
 * shard, with the same writer for a job's probe and whole completion.
 */
function stageRows(ledger, rows) {
	mkdirSync(FIXTURE_ROWS, { recursive: true });
	writeFileSync(join(FIXTURE_ROWS, `${ledger}.json`), `${JSON.stringify(rows)}\n`);
}

function writeItemHealthCanary() {
	const year = newestDirectory(ROOT);
	const month = newestDirectory(join(ROOT, year));
	const day = newestDirectory(join(ROOT, year, month));
	const date = `${year}-${month}-${day}`;
	const back = (days) => {
		const at = new Date(`${date}T00:00:00Z`);
		at.setUTCDate(at.getUTCDate() - days);
		return at.toISOString().slice(0, 10);
	};
	const earlier = back(1);
	const earliest = back(2);
	const sourceDay = back(3);
	const outsideWindow = back(10);
	/** The same day the counters fixture puts its widest-preset run on.
	 *
	 * Outside 7, 14 and 30 days, inside 90. Two runs sit here and each times six
	 * items, which is the only place on this fixture that clears
	 * `console.min_attempts_for_rate` - so the latency plots draw a line at the
	 * widest preset and nowhere else. Without it every run here times two or
	 * three items, a p99 over three items is the third item, and the panel is a
	 * state no test could reach.
	 */
	const longAgo = back(40);

	// Every token and millisecond on a published row below is one real request
	// from run 32742672105 job work (0) - the cold first request and six that
	// reused the slot's prompt. Two dates carry them, and two runs carry the
	// newer one, so the chart has a trend to draw, a previous day to compare
	// against, and more than one run behind a candle. Invented numbers would
	// make the console's arithmetic impossible for anyone to check.
	//
	// Three days, because the chart has to tell three facts apart and each one
	// needs a day of its own to sit on: a stage nothing timed, a stage timed at
	// zero, and a day timed in part.
	//
	// The swap cells are filled on four of the days, from committed readings
	// (`READINGS`). The newest day carries none, so the low-swap warning reads
	// only the earlier days.
	const COLUMNS = [
		'version', 'date', 'run_id', 'item_id', 'url_key', 'source_id', 'stage', 'outcome', 'code',
		'source_words', 'summary_words', 'detail', 'summarize_ms', 'prefill_ms',
		'decode_ms', 'input_tokens', 'output_tokens', 'cached_tokens', 'source_words_before_cap',
		'machine_shard', 'machine_job', 'machine_pipeline_name', 'machine_task_name', 'model_calls',
		'label_kind', 'label_input_tokens', 'label_cached_tokens', 'summary_kind',
		'summary_input_tokens', 'summary_cached_tokens',
		'truncation_cap_tokens', 'selection_score', 'tier', 'published_at',
		'time_source', 'item_started_at', 'item_ended_at', 'item_index', 'shard_item_count',
		'queue_wait_ms', 'label_ms', 'summary_ms', 'visual_plan_ms', 'faithfulness_ms', 'item_total_ms',
		'stage_gap_ms', 'label_finish_reason', 'summary_finish_reason', 'model_id',
		'model_quantisation', 'n_ctx_configured', 'n_parallel', 'n_threads', 'n_batch',
		'summary_budget_tokens', 'temperature', 'failed_rule', 'os_swap_free_bytes', 'os_swap_total_bytes',
		'planned_type', 'rendered_type', 'downgrade_depth', 'marks', 'analyze_ms', 'section_ids', 'tags',
		'article_kind', 'sentiment',
		'stance_on_change', 'stance_on_economic_power', 'stance_on_state_power',
		'stance_on_borders', 'stance_on_personal_sphere'
	];
	/** The swap the machine had, on the days this fixture gives one.
	 *
	 * The readings are real, taken from committed rows measured 2026-09-21. One
	 * day holds the worst committed swap use, 657.9 MiB, and one had pushed
	 * nothing out to disk.
	 */
	const READINGS = {
		[earlier]: { os_swap_total_bytes: 3221221376, os_swap_free_bytes: 3179167744 },
		[earliest]: { os_swap_total_bytes: 3221221376, os_swap_free_bytes: 2531356672 },
		[sourceDay]: { os_swap_total_bytes: 3221221376, os_swap_free_bytes: 2816811008 },
		// Ten days back, so the narrowest preset cannot reach it and the widest can.
		[outsideWindow]: { os_swap_total_bytes: 3221221376, os_swap_free_bytes: 3221221376 }
	};

	// Named cells, so a column added to the row cannot silently shift every
	// number one place to the left.
	//
	// The swap reading is spread in first rather than written on each row, so
	// every builder on this day - published, dropped, refused, article - carries
	// it, and an explicit cell still wins.
	const line = (cells) => stagedRow(COLUMNS, { ...READINGS[cells.date], ...cells });
	const keyOf = scoredKeys();
	const item = (rowDate, run, id) => ({
		version: '2026-08-24T18:30',
		date: rowDate,
		run_id: `${rowDate}-${run}`,
		item_id: id,
		url_key: keyOf.get(id) ?? standInKey(id),
		source_id: 'canary'
	});

	/** An item that reached the digest, so every stage timed itself.
	 *
	 * `cut` is `[source_words, source_words_before_cap]` and those two numbers
	 * are fixture values, not measurements - unlike every token and millisecond
	 * above. The truncation cap never fired in the run this canary was taken
	 * from, so the one state the column exists for, a body trimmed before the
	 * model read it, is unreachable without them. 1923 is
	 * `int(extract.truncation_cap_tokens / 1.3)` at the committed cap of 2500, so
	 * the post-cap count sits on the ceiling a real cut leaves it on. A row without
	 * `cut` leaves the cell empty, which is what every run before 2026-08-28 wrote.
	 */
	const published = (rowDate, run, id, [analyzeMs, summarizeMs], model, cut, calls) =>
		line({
			...item(rowDate, run, id),
			stage: 'publish',
			outcome: 'ok',
			source_words: cut?.[0] ?? 180,
			summary_words: 45,
			analyze_ms: analyzeMs,
			summarize_ms: summarizeMs,
			prefill_ms: model[0],
			decode_ms: model[1],
			input_tokens: model[2],
			output_tokens: model[3],
			cached_tokens: model[4],
			source_words_before_cap: cut?.[1],
			section_ids: ['ai'],
			tags: [],
			// The cut article also exercises a tag and the inferred clock.
			...(id === 'ai-04' ? { tags: ['chips'], published_at: `${rowDate}T05:00:00Z`, time_source: 'first_seen' } : {}),
			...perCall(model, calls, cut),
			...clock(rowDate, run, id, [analyzeMs, summarizeMs], calls)
		});

	/** Where each shard is up to, in whole seconds from its run's own start.
	 *
	 * A shard works its items one after another, so an item begins when the item
	 * before it on that shard ended. Keying the seat by run AND shard is what makes
	 * two bars legitimately overlap on the clock - the state the timeline's `shard`
	 * column exists to tell apart from a contradiction - and it is what gives the
	 * chart a staircase to draw instead of a column of bars all starting at zero.
	 */
	const seats = new Map();

	/** One item's place on its run's clock: which shard, which seat, and when.
	 *
	 * Fixture, like every other millisecond of the stage clock here. The run this
	 * canary was taken from predates the item clock, so there is no start time to
	 * read off it - and a chart that places items on a clock is a chart no test can
	 * reach without one.
	 *
	 * The two shards start three seconds apart, and each one leaves a two-second
	 * gap between items: that gap is the overhead between items the span rollup
	 * calls `unattributed_ms`, so the two panels on this page tell the same story
	 * about the same kind of time.
	 */
	const place = (rowDate, run, id, totalMs, waitMs) => {
		const spread = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
		const shard = spread % 2;
		const key = `${rowDate}-${run}-${shard}`;
		const seat = seats.get(key) ?? { at: shard * 3, index: 0 };
		// Second precision, because the census records a timestamp to the second and
		// a fixture that carried more would be inventing a clock the pipeline has not
		// got.
		const spent = Math.ceil((waitMs + totalMs) / 1000);
		seats.set(key, { at: seat.at + spent + 2, index: seat.index + 1 });
		const stamp = (seconds) =>
			new Date(Date.parse(`${rowDate}T06:00:00Z`) + seconds * 1000).toISOString().slice(0, 19) + 'Z';
		return {
			machine_shard: shard,
			item_index: seat.index,
			item_started_at: stamp(seat.at),
			item_ended_at: stamp(seat.at + spent)
		};
	};

	/** The item's own clock and what it ran under.
	 *
	 * **Fixture, and derived from the milliseconds already on the row.** The run
	 * this canary was taken from predates the item clock, so `item_total_ms` and
	 * `stage_gap_ms` cannot be read off it - but a panel that draws where an
	 * item's time went is a panel no test can reach without them.
	 *
	 * The total is built from the stages rather than the other way round:
	 * analyze, summarize and faithfulness, plus a remainder that varies by item id
	 * so the top band is not a flat ribbon across the chart. The bands split
	 * `summarize_ms` in the calls' own proportion, because the stage clock is a
	 * fixture and the model clock is a measurement.
	 *
	 * `n_ctx_configured` is the committed `--ctx-size`, because a fixture that
	 * disagreed with the config would draw a context share no run had.
	 *
	 * `gapMs` overrides the unclaimed remainder. Only the refused row below sets
	 * it, and only to a negative value - see that row for why.
	 */
	const clock = (rowDate, run, id, [analyzeMs, summarizeMs], calls, gapMs) => {
		const spread = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
		const faithfulness = 20 + (spread % 40);
		const gap = gapMs ?? 60 + (spread % 120);
		const [label, summary] = calls ?? [];
		const wire = (calls ?? []).reduce((total, call) => total + call[1] + call[2], 0);
		const labelMs = label && wire > 0 ? Math.round((summarizeMs * (label[1] + label[2])) / wire) : '';
		const summaryMs = summary ? summarizeMs - labelMs : '';
		const planMs = summary ? Math.round(summaryMs * 0.18) : '';
		const totalMs = analyzeMs + summarizeMs + faithfulness + gap;
		if (totalMs < 0) {
			throw new Error(
				`canary item ${id} would cost ${totalMs} ms, and an item cannot cost less than nothing`
			);
		}
		const waitMs = spread % 900;
		return {
			...place(rowDate, run, id, totalMs, waitMs),
			queue_wait_ms: waitMs,
			faithfulness_ms: faithfulness,
			item_total_ms: totalMs,
			stage_gap_ms: gap,
			label_ms: labelMs,
			summary_ms: summaryMs,
			visual_plan_ms: planMs,
			n_ctx_configured: COMMITTED_SERVER['--ctx-size'],
			n_parallel: COMMITTED_SERVER['--parallel'] ?? COMMITTED_SERVER['-np'] ?? ''
		};
	};

	/** The two calls one item took, as the ledger's flat cells.
	 *
	 * **A fixture split of a real total, and the only fixture part of a published
	 * row's cost.** The run this canary was taken from made one call an item, so
	 * the state the split exists for - a first call that reads the article cold
	 * and a second that replays it and is answered from the cache - has never been
	 * produced and cannot be read off a run. The two calls are written to add up
	 * to the total beside them, cell by cell, because the contract refuses a row
	 * whose total is not the sum of its calls and a canary that broke that rule
	 * would fail at publish rather than say anything.
	 */
	const perCall = (model, calls, cut) => {
		if (!calls) return {};
		const cells = { model_calls: calls.length };
		const slots = ['label', 'summary'];
		const names = ['prefill_ms', 'decode_ms', 'input_tokens', 'output_tokens', 'cached_tokens'];
		calls.forEach(([kind, ...numbers], index) => {
			cells[`${slots[index]}_kind`] = kind;
			cells[`${slots[index]}_input_tokens`] = numbers[2];
			cells[`${slots[index]}_cached_tokens`] = numbers[4];
			cells[`${slots[index]}_finish_reason`] = stoppedBecause(index, cut);
		});
		names.forEach((name, at) => {
			const summed = calls.reduce((total, call) => total + call[1 + at], 0);
			if (summed !== model[at]) {
				throw new Error(`canary calls sum to ${summed} ${name}, beside a total of ${model[at]}`);
			}
		});
		return cells;
	};

	/** Why one call's decode stopped.
	 *
	 * **Fixture, and the one state no committed day has ever produced.** Every
	 * finish reason in the archive says the model finished on its own - measured
	 * 2026-09-21, 2,624 of 2,624 calls. So the state the Hardware page's context
	 * panel exists to catch, a reply that stopped because it ran out of room, is
	 * unreachable from any real ledger, and a panel drawing a state nothing can
	 * reach is a panel nobody can tell from a broken one.
	 *
	 * It lands on the LAST call of the one article the truncation cap already
	 * trimmed, which is the only coherent place for it: an article too long to
	 * send whole is the article whose reply runs out of room first.
	 */
	const stoppedBecause = (index, cut) => (index === 1 && cut ? 'length' : 'stop');

	/** An item the extractor threw away. Not a failure: dropping a page that is
	 * not an article is the job, so the row is `ok` and no failure panel counts
	 * it. It was analysed, so that stage has a number. The model never saw it, so
	 * summarize has none.
	 *
	 * It carries an item clock all the same, because it really did occupy a shard
	 * for as long as it took. That is the state the run timeline draws as a short
	 * bar with one step on it and the rest unaccounted - the case the contract
	 * names when it says an absent step is not a zero. */
	const dropped = (rowDate, run, id, code, words, analyzeMs) =>
		line({
			...item(rowDate, run, id),
			stage: 'extract',
			outcome: 'ok',
			code,
			source_words: words,
			analyze_ms: analyzeMs,
			...place(rowDate, run, id, analyzeMs + 40, 0),
			queue_wait_ms: 0,
			item_total_ms: analyzeMs + 40,
			stage_gap_ms: 40
		});

	/** An item the model read whole and then refused to answer for.
	 *
	 * It is the only failed row this fixture writes, so the failure panels have a
	 * failure to draw rather than their empty state.
	 *
	 * **A failed row still carries its five cost cells.** A refused reply costs
	 * the server the whole prompt, and until 2026-09-13 the failure path threw
	 * that cost away. The Hardware cost panels read every row whatever its
	 * outcome, so this is the one place a failed item's cost reaches them. Its
	 * figures are pinned, with the rest of the day, by the recorded slices under
	 * `tests/fixtures/console/`; changing one means re-recording them.
	 *
	 * Its three stage numbers are this day's own medians, so adding it moves
	 * none of them.
	 *
	 * **Its unclaimed time is below zero, and no committed day holds that.** The
	 * ledger's `stage_gap_ms` is signed on purpose: under zero says the named
	 * steps claim more time than the item took, and the item time split draws
	 * that as overlap beside its stack rather than as an item that cost nothing.
	 * Nothing could draw that state until a fixture carried it. 852 ms is a
	 * fixture value chosen to stay inside this row's 982 ms of named stages, so
	 * the item still costs more than nothing.
	 */
	const UNCLAIMED_BELOW_ZERO_MS = -852;

	const refused = (rowDate, run, id, [analyzeMs, summarizeMs], model) =>
		line({
			...item(rowDate, run, id),
			stage: 'summarize',
			outcome: 'failed',
			code: 'model_refused',
			source_words: 1410,
			analyze_ms: analyzeMs,
			summarize_ms: summarizeMs,
			prefill_ms: model[0],
			decode_ms: model[1],
			input_tokens: model[2],
			output_tokens: model[3],
			cached_tokens: model[4],
			...clock(rowDate, run, id, [analyzeMs, summarizeMs], undefined, UNCLAIMED_BELOW_ZERO_MS)
		});

	/** What the cap cost each source, so the source table has a table to draw.
	 *
	 * `[source, articles, cuts]`. The whole block is fixture, not measurement:
	 * the cap has never fired in a real run this canary was taken from, so every
	 * state the table exists for - several sources, a share too thin to divide,
	 * more sources than the list prints - is unreachable without inventing them.
	 * They carry no timing at all, so the day they sit on draws no candle, no
	 * stage median and no model row, and nothing already pinned to this fixture
	 * moves.
	 *
	 * `cut-c` has four articles, under `console.min_attempts_for_rate`, so its
	 * share prints as a dash. Twelve sources are cut once `canary` below is
	 * counted, which is two more than the table prints.
	 */
	const CUT_SOURCES = [
		['cut-a', 7, 6],
		['cut-b', 6, 5],
		['cut-c', 4, 4],
		['cut-d', 5, 3],
		['cut-e', 5, 3],
		['cut-f', 5, 2],
		['cut-g', 5, 2],
		['cut-h', 5, 2],
		['cut-i', 5, 1],
		['cut-j', 5, 1],
		['cut-k', 5, 1]
	];

	/** One article of one source on the source-cut day.
	 *
	 * `before` is the length the extractor read and `after` is what survived the
	 * cap, exactly as `extract` writes them. An empty `before` is what every run
	 * before 2026-08-28 wrote, and it is the cell that must never be read as a
	 * zero: a source whose lengths are all empty publishes articles nobody
	 * measured, not articles of no length.
	 */
	const article = (rowDate, run, source, index, before, after, summaryWords = 60) => {
		// Two digits, for the reason `tailRows` gives below: `ItemId` refuses an id
		// that ends in a single digit, and the reader parses every row through it.
		const id = `${source}-${String(index).padStart(2, '0')}`;
		return line({
			version: '2026-08-29T09:00',
			date: rowDate,
			run_id: `${rowDate}-${run}`,
			item_id: id,
			url_key: standInKey(id),
			source_id: source,
			stage: 'publish',
			outcome: 'ok',
			source_words: after,
			summary_words: summaryWords,
			source_words_before_cap: before
		});
	};

	/** Every row of the source-cut day, plus the two rows that must be excluded.
	 *
	 * Three things here are what stop the table's oracle passing on an
	 * implementation that only counts: a source whose longest article was never
	 * cut, a source whose longest surviving body sits on a row that recorded no
	 * length before the cut, and one article written by two runs.
	 */
	function sourceCutRows() {
		const rows = [];
		for (const [source, articles, cuts] of CUT_SOURCES) {
			for (let index = 0; index < articles; index += 1) {
				if (index < cuts) {
					// A body the cap trimmed to 1,923 words. Each one loses a different
					// amount, so the middle article and the worst are two numbers.
					rows.push(article(sourceDay, 1, source, index, 1923 + 700 * (index + 1), 1923));
					continue;
				}
				if (source === 'cut-a') {
					// The longest article this source published was never cut. A column
					// that read the longest *cut* article would print 6,123 here.
					rows.push(article(sourceDay, 1, source, index, 9000, 9000));
					continue;
				}
				if (source === 'cut-b') {
					// A migrated row: no length before the cut, and a surviving body
					// longer than anything the source was cut at. A column that took the
					// largest `source_words` would print 30,000 and mean nothing by it.
					rows.push(article(sourceDay, 1, source, index, '', 30000));
					continue;
				}
				if (source === 'cut-k' && index === articles - 1) {
					// The one summary that ran PAST its band. Every other row this fixture
					// writes lands inside its band or short of it, so without this the
					// third state of the day's split is a state the suite cannot reach and
					// an implementation that never says "too long" passes every assertion.
					// 404 words asks for 50 to 90, so 260 is 170 words past - the widest
					// miss in the fixture either way, which is what puts it top of the
					// outlier list.
					rows.push(article(sourceDay, 1, source, index, 400 + index, 400 + index, 260));
					continue;
				}
				rows.push(article(sourceDay, 1, source, index, 400 + index, 400 + index));
			}
		}
		// The same article on a second run. A count of rows says this source
		// published eight; it published seven.
		rows.push(article(sourceDay, 2, 'cut-a', 0, 1923 + 700, 1923));
		// Articles nobody measured. The table must leave this source out rather
		// than list it with a zero.
		for (let index = 0; index < 5; index += 1) {
			rows.push(article(sourceDay, 1, 'no-length', index, '', 800 + index));
		}
		// Cut, and older than the window. A table that read the whole ledger would
		// name it.
		rows.push(article(outsideWindow, 1, 'old-cut', 0, 4000, 1923));
		return rows;
	}

	/** One run's worth of timed items, for the latency plots.
	 *
	 * Six of them, because `console.min_attempts_for_rate` is the floor below
	 * which a p99 is just the slowest item. The stage clock is all these rows
	 * carry: no `prefill_ms`, no `decode_ms` and no token count, which is the
	 * state every run before token capture is in and is also what keeps these
	 * rows out of the throughput candles, the token totals and the cost figures.
	 * A row that carries a stage clock and no model clock is evidence about the
	 * stage and about nothing else.
	 */
	function tailRows(rowDate, run, model) {
		return model.map((summarizeMs, index) =>
			published(
				rowDate,
				run,
				// Two digits, because an item id ends in a number the pipeline minted
				// and `ItemId` refuses a single digit. The run timeline validates every
				// row it publishes through that contract, so a loose fixture id is a
				// publish failure rather than a cosmetic one.
				`tail-${run}-${String(index).padStart(2, '0')}`,
				[140, summarizeMs],
				['', '', '', '', '']
			)
		);
	}

	const currentRows = [
		// The oldest day found three pages too short to be articles and
		// summarised none of them. Analysing them finished inside the
		// millisecond clock, so analyze reads 0 on all three: a measurement,
		// not a gap. Summarize has no number at all here, which is the other
		// fact - and the chart must not draw them alike.
		dropped(earliest, 1, 'ai-06', 'too_short', 32, 0),
		dropped(earliest, 1, 'ai-07', 'too_short', 27, 0),
		dropped(earliest, 1, 'ai-08', 'too_short', 35, 0),
		// analyze,summarize | prefill,decode,input,output,cached
		published(earlier, 1, 'ai-01', [140, 610], [53309, 40210, 1497, 215, 900]),
		published(earlier, 1, 'ai-02', [240, 720], [77778, 43436, 1765, 230, 900]),
		// An earlier day's item whose cost is split by call, so the projection's
		// per-call cells reach a page at all. Its totals are the same measured numbers
		// the other rows carry; only the split beside them is a fixture. The two
		// cached_tokens are 0 and 900 - a first call that read its prompt cold and a
		// second that was answered from the cache, which one folded cell cannot say.
		published(earlier, 1, 'ai-03', [295, 780], [63586, 50753, 1608, 270, 900], undefined, [
			['label', 45000, 8000, 708, 60, 0],
			['summarize_and_plan', 18586, 42753, 900, 210, 900]
		]),
		// The newest day's analyze and summarize values straddle 230 and 700 so
		// its medians stay put when a row is added.
		published(date, 1, 'ai-01', [120, 600], [79100, 29062, 942, 170, 0]),
		published(date, 1, 'ai-02', [175, 650], [7120, 28206, 975, 167, 900]),
		published(date, 2, 'ai-03', [285, 750], [8883, 22537, 999, 129, 900]),
		// The one cut row, so both shapes of the cell are on the day: a body the
		// cap trimmed from 2612 words to 1923, beside four rows that carry nothing.
		// Its 4200 ms is a fixture value like the two word counts beside it: at
		// 800 the day's split by cut printed the same second as the day itself, so
		// a table that never split at all read the same. It sits either side of
		// this day's summarize median, so the median does not move.
		//
		// It carries the newest run's per-call split as well, and that is what puts
		// a fully accounted bar on the run timeline: without a split, a row's whole
		// model call falls into the residual, and a panel demonstrated on nothing but
		// hollow bars is a panel nobody can tell from a broken one. The two calls add
		// up to the folded totals beside them cell by cell, which `perCall`
		// re-checks.
		published(
			date,
			2,
			'ai-04',
			[340, 4200],
			[82146, 33203, 1337, 189, 383],
			[1923, 2612],
			[
				['label', 20000, 8000, 437, 40, 0],
				['summarize_and_plan', 62146, 25203, 900, 149, 383]
			]
		),
		// A whole page parsed, then thrown away for boilerplate. It makes the
		// newest day a partly timed one for summarize: five items of six. Its
		// analyze time is that day's own median, so the median does not move and
		// the sixth item only widens the denominator.
		dropped(date, 2, 'ai-05', 'boilerplate', 174, 230),
		// The model read this one whole and refused to answer. It is also the
		// only failed row this fixture writes, so the failure mix and the run
		// timeline's stage-and-code line for a failed item draw something rather
		// than their empty states.
		refused(date, 2, 'ai-09', [230, 700], [64000, 10300, 1700, 60, 100]),
		...sourceCutRows()
	];
	// Forty days back, on the day the counters fixture already uses for its
	// widest-preset run. Two runs of six timed items each - the only rows
	// here that clear `console.min_attempts_for_rate`, so the latency plots
	// have a line to draw at 90 days and an empty state at every narrower
	// preset. The six values a run climb steeply on purpose: the p99 is
	// about eight times the p50, which is what the shared scale across the
	// five plots exists to show, and two plots on two scales would draw the
	// same shape twice.
	//
	// These rows are dated a month before the rest, so their own day files sit a
	// month behind the others - and the month mirror the publisher folds from them
	// is a file only the widest preset reaches.
	const longAgoRows = [
		...tailRows(longAgo, 1, [520, 640, 700, 810, 1100, 4300]),
		...tailRows(longAgo, 2, [560, 690, 760, 880, 1250, 4900])
	];
	stageRows('item-health', [...currentRows, ...longAgoRows]);
	return [date, longAgo];
}

/** The machines the canary's jobs drew, so the machine panels have machines to tell apart.
 *
 * `build-canary-day.ts` fabricates a day rather than running the pipeline, so
 * nothing probes a processor and the panels would only ever show their empty
 * state - which is the state that needs the least proving.
 *
 * **The two machines are chosen so they cannot be mistaken for one.** The
 * processors differ in name, in L3 capacity and in fingerprint, so the platform
 * mix has more than one group to draw and the speed colour has more than one
 * machine kind to rank.
 *
 * The historic prompt pairs coexist with the separately packed serving rows
 * filed by build-canary-day.ts. A host whose probe did not land can still hold
 * a legacy pair. Older hardware without a pair shows "Speed not recorded".
 * The day two days back is quiet, not an incident.
 */
function writeHostFingerprintCanary() {
	const COLUMNS = [
		'version', 'date', 'run_id', 'job', 'pipeline_name', 'task_name', 'shard', 'fingerprint', 'fingerprint_version',
		'cpu_model', 'cpu_vendor', 'cpu_family', 'cpu_model_number', 'cpu_stepping', 'microcode',
		'cpu_physical_cores', 'cpu_logical_processors', 'cpu_allowed_processors',
		'cpu_quota_cores', 'cpu_quota_state', 'cpu_target_measured_at', 'l3_cache_bytes',
		'cpu_observed_mhz', 'cpu_reported_max_mhz', 'flags', 'boot_seconds', 'memcpy_gib_s',
		'memcpy_probe_mib', 'vm_size', 'vm_location', 'vm_zone', 'vm_fault_domain', 'runner_name',
		'measured_at', 'server_prompt_tokens', 'server_prompt_seconds'
	];
	const year = newestDirectory(ROOT);
	const month = newestDirectory(join(ROOT, year));
	const day = newestDirectory(join(ROOT, year, month));
	const date = `${year}-${month}-${day}`;
	const back = (days) => {
		const at = new Date(`${date}T00:00:00Z`);
		at.setUTCDate(at.getUTCDate() - days);
		return at.toISOString().slice(0, 10);
	};
	// Outside 7, 14 and 30 days, inside 90 - the same day the item ledger puts
	// its two tail runs on.
	const longAgo = back(40);

	// The fleet's most common machine: an EPYC that reports none of the watched
	// AVX-512 flags. The flags are part of what the fingerprint hashes.
	const EPYC = {
		cpu_model: 'AMD EPYC 7763 64-Core Processor',
		cpu_vendor: 'AuthenticAMD',
		cpu_family: 25, cpu_model_number: 1, cpu_stepping: 1, microcode: '0xa0011d3',
		cpu_physical_cores: 2, cpu_logical_processors: 4, l3_cache_bytes: 33554432,
		flags: 'avx2 f16c fma sse4_2',
		memcpy_gib_s: 12.4, memcpy_probe_mib: 512,
		vm_size: 'Standard_D4ads_v5', vm_location: 'eastus', vm_zone: '1', vm_fault_domain: '0'
	};
	// Every watched flag and a much larger L3, so it hashes to its own
	// fingerprint and takes its own L3 group.
	const XEON = {
		cpu_model: 'INTEL(R) XEON(R) PLATINUM 8573C',
		cpu_vendor: 'GenuineIntel',
		cpu_family: 6, cpu_model_number: 207, cpu_stepping: 2, microcode: '0x21000283',
		cpu_physical_cores: 2, cpu_logical_processors: 4, l3_cache_bytes: 272629760,
		flags: [
			'amx_bf16', 'amx_int8', 'amx_tile', 'avx2', 'avx512_bf16', 'avx512_fp16',
			'avx512_vnni', 'avx512f', 'avx_vnni', 'f16c', 'fma', 'sse4_2'
		].join(' '),
		memcpy_gib_s: 9.8, memcpy_probe_mib: 512,
		vm_size: 'Standard_D4ls_v5', vm_location: 'westus2', vm_zone: '2', vm_fault_domain: '1'
	};

	const fingerprintV2 = (machine) => createHash('sha256').update(JSON.stringify({
		cpu_family: machine.cpu_family ?? null,
		cpu_model: machine.cpu_model ?? null,
		cpu_model_number: machine.cpu_model_number ?? null,
		cpu_stepping: machine.cpu_stepping ?? null,
		cpu_vendor: machine.cpu_vendor ?? null,
		flags: machine.flags ?? '',
		l3_cache_bytes: machine.l3_cache_bytes ?? null
	})).digest('hex').slice(0, 16);

	const line = (cells) => stagedRow(COLUMNS, cells);
	const probe = (rowDate, run, job, index, machine, readings) =>
		line({
			version: '2026-10-10',
			date: rowDate,
			run_id: `${rowDate}-${run}`,
			job,
			shard: index,
			fingerprint: fingerprintV2(machine),
			fingerprint_version: 2,
			cpu_observed_mhz: 2445,
			cpu_reported_max_mhz: 2450,
			boot_seconds: 410.5,
			runner_name: `runner-${job}-${index}`,
			measured_at: `${rowDate}T2${run}:0${index}:00Z`,
			...machine,
			...readings
		});

	/** Historical serving totals from a job whose machine probe did not land. */
	const legacyTotalsOnly = (rowDate, run, job, index, readings) =>
		line({
			version: '2026-10-10',
			date: rowDate,
			run_id: `${rowDate}-${run}`,
			job,
			shard: index,
			...readings
		});

	const rows = [
		// The newest run: three jobs and two machines.
		probe(date, 2, 'plan', 0, EPYC),
		probe(date, 2, 'work', 0, XEON, {
			version: '2026-11-26', pipeline_name: 'digest', task_name: 'work'
		}),
		legacyTotalsOnly(date, 2, 'work', 1, {
			server_prompt_tokens: 962, server_prompt_seconds: 83.73
		}),
		probe(date, 2, 'assemble', 0, EPYC),
		// Older runs inside the window, so the fleet count has more than one kind
		// and a denominator. Far below the drawing threshold on purpose: that is
		// the state the list-and-a-sentence exists for.
		probe(date, 1, 'plan', 0, EPYC),
		probe(date, 1, 'work', 0, EPYC, {
			server_prompt_tokens: 950, server_prompt_seconds: 80.65
		}),
		probe(date, 1, 'work', 1, EPYC),
		probe(date, 3, 'judge', 0, XEON, {
			version: '2026-11-26', pipeline_name: 'council', task_name: 'judge-content-similarity-judge'
		}),
		probe(back(1), 1, 'plan', 0, XEON),
		probe(back(1), 1, 'work', 0, XEON, {
			server_prompt_tokens: 1300, server_prompt_seconds: 117.74
		}),
		probe(back(1), 1, 'work', 1, XEON, {
			server_prompt_tokens: 860, server_prompt_seconds: 78.18
		}),
		probe(back(1), 1, 'assemble', 0, EPYC),
		// Forty days back, on the day the item ledger puts its widest-preset runs.
		// This day keeps hosts but has no packed serving evidence.
		probe(longAgo, 1, 'work', 0, EPYC),
		probe(longAgo, 1, 'work', 1, EPYC),
		probe(longAgo, 2, 'work', 0, XEON),
		probe(longAgo, 2, 'work', 1, XEON)
	];

	stageRows('host-fingerprint', rows);
}

const canaryDays = writeItemHealthCanary();
writeHostFingerprintCanary();
// The two ledgers above go through the ledger door, and then every fixture day of
// the console's ledgers is packed: the console reads them from packed
// files only, so a day left raw is a day no browser test can see.
canaryDay([
	'--file-fixture-rows',
	FIXTURE_ROWS,
	'--with-serving-fixture',
	'--out',
	ROOT,
	'--state',
	STATE
]);

// This inventory describes one generated fixture run, not the archive. The
// original eight-item producer remains the only writer of its stories.
function writeInventory() {
	execFileSync('bun', [
		'run', '--no-install', join('backend', 'digest-publication', 'src', 'write-canary-digest-fixture.ts'),
		'write-inventory', CANARY, STATE
	], {
		cwd: resolve(process.cwd(), '..'),
		input: JSON.stringify(canaryFiles(CANARY, STATE)),
		stdio: ['pipe', 'inherit', 'inherit']
	});
}

// The band is written only after the fixture's independent ledger writers finish. It reads each day's
// published count from the inventory, so one is written first, and again to name the band.
writeInventory();
canaryDay(['--console-payloads-only', '--out', ROOT, '--state', STATE]);
writeInventory();

// Correctness tests can prepare the same native data without compiling a site.
if (!options['fixtures-only']) {
	console.log(`building the site from ${ROOT}`);
	execFileSync('npm', ['run', 'build'], {
		stdio: 'inherit',
		shell: process.platform === 'win32',
		env: {
			...process.env, CANARY_BUILD: '1', DIGEST_ROOT: ROOT,
			STATE_ROOT: STATE
		}
	});
}

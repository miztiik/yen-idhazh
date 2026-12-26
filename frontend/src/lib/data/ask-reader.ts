/** How does a written question read one session's consented compact and live ledgers? */

import { compactPeriods, type CompactEntry, type Period } from './compact-index';
import type { LedgerCatalog } from './ledger-catalog';
import { explainLiveRefusal, liveDataVersion, type LiveDayEntry, type LiveIndex, type LiveLedgerRecord } from './live-index';
import { liveDataPath, readLiveIndexFrom } from './live-overlay';
import type { FileShortfall, Holding, PageKeeper, WantedFile } from './page-keeper';
import { appendSpan, coveredDays, coveredSpans, filesFor, firstNamed, newestFile, newestNamed } from './slice';
import { dayCellsOf, listOf, type QueryEngine } from './slice-query';
import { dataPath, dataVersion, explainRefusal, explainShortfall, indexPath, ledgerFolder, LOG_PREFIX, readIndexSet, storedLedgerName } from './slice-reader';
import { nativeServingColumns, SERVING_SERIES } from './serving-metric-columns';
import { checkStatement, statementKind } from './statement';
import { isDay, type AskOptions, type AskRefusal, type AskResult, type Column, type CutDays, type DateStamp, type DaySpan, type LedgerName, type QuestionCoverage, type Row, type SetAsideFiles, type SpanCost, type SpanGap } from './slice-shapes';

type Indexes = Record<Period, CompactEntry[]> & { expiredThrough: string | null };
type IndexFailure = { failed: Period; refusal: string; absent: boolean };
type DayWindow = { from: DateStamp; to: DateStamp } | null;
type SourceTier = 'compact' | 'live';
type PlannedFile = { tier: SourceTier; file: WantedFile; ledger: LedgerName; day: DateStamp; window: DayWindow };
type HeldSource = { name: string; window: DayWindow };
type LedgerPlan = {
	ledger: LedgerName;
	through: DateStamp | null;
	files: PlannedFile[];
	emptySource: PlannedFile[];
	cutBefore: DateStamp | null;
	lostDays: DateStamp[];
	setAside: SetAsideFiles;
	liveDays: DateStamp[];
	coverage: QuestionCoverage;
};
export type QuestionPlan = { ledgers: LedgerPlan[]; files: PlannedFile[]; cost: SpanCost };

let queue: Promise<void> = Promise.resolve();
const ownedViews = new WeakMap<QueryEngine, Set<LedgerName>>();

function fileKey(one: PlannedFile): string { return `${one.tier}:${one.file.path}`; }

export { liveDataPath, readLiveIndexFrom };

/** Serialize all users of the engine's single connection, including Refresh. */
export async function serial<T>(work: () => Promise<T>): Promise<T> {
	const previous = queue;
	let release!: () => void;
	queue = new Promise<void>((resolve) => { release = resolve; });
	await previous;
	try { return await work(); } finally { release(); }
}

/** Drop views we created, not names inferred from a possibly newer catalog. */
export async function dropOwnedViews(engine: QueryEngine): Promise<void> {
	const owned = ownedViews.get(engine);
	if (owned === undefined) return;
	for (const ledger of [...owned]) {
		await engine.rows(`DROP VIEW IF EXISTS ${quoteIdent(ledger)}`, []);
		owned.delete(ledger);
	}
}

// Only the serving cells the built-in throughput question reads; no fabricated task rows.
const EMPTY_SERVING = `SELECT NULL::VARCHAR AS host_unit_id, NULL::VARCHAR AS run_id,
	NULL::BIGINT AS attempt, NULL::VARCHAR AS pipeline_name, NULL::VARCHAR AS task_name,
	NULL::VARCHAR AS task_kind, NULL::BIGINT AS "${SERVING_SERIES.promptTokens}",
	NULL::DOUBLE AS "${SERVING_SERIES.promptSeconds}", NULL::BIGINT AS "${SERVING_SERIES.generationTokens}",
	NULL::DOUBLE AS "${SERVING_SERIES.generationSeconds}", NULL::BIGINT AS "${SERVING_SERIES.contextPeak}" WHERE FALSE`;

export async function createOwnedView(
	engine: QueryEngine, ledger: LedgerName, sources: readonly HeldSource[], empty: boolean,
	stored = ledger
): Promise<void> {
	const columns = stored === 'task-performance' && sources.length > 0 ? new Set(
		columnsOf(await engine.rows(
			`DESCRIBE ${viewPart(sources.map(source => source.name))}`, []
		)).map(column => column.name)
	) : undefined;
	const days = await dayCellsOf(engine, sources.filter((one) => one.window !== null).map((one) => one.name));
	const statement = empty && sources.length === 0 && ledger === 'task-performance'
		? `CREATE OR REPLACE VIEW ${quoteIdent(ledger)} AS ${EMPTY_SERVING}`
		: viewStatement(ledger, sources, empty, days, columns, stored);
	await engine.rows(statement, []);
	let owned = ownedViews.get(engine);
	if (owned === undefined) {
		owned = new Set();
		ownedViews.set(engine, owned);
	}
	owned.add(ledger);
}

/** All three absent means not packed; any partial or invalid set is a failure. */
export async function readIndexes(keeper: PageKeeper, ledger: LedgerName): Promise<Indexes | IndexFailure> {
	const { readings, notPacked } = await readIndexSet(keeper, ledger);
	const indexes: Indexes = { daily: [], monthly: [], yearly: [], expiredThrough: null };
	for (const { period, reading } of readings) {
		const path = indexPath(keeper.catalog, ledger, period);
		if (reading === null) return { failed: period, absent: notPacked, refusal: `${path} is not there` };
		if ('refused' in reading) return { failed: period, absent: false, refusal: `${path}: ${explainRefusal(period, reading.refused)}` };
		indexes[period] = compactPeriods(reading.index);
		if (period === 'yearly') indexes.expiredThrough = reading.index.expired_through ?? null;
	}
	return indexes;
}

function wanted(keeper: PageKeeper, ledger: LedgerName, period: Period, entry: CompactEntry): WantedFile {
	return { path: dataPath(keeper.catalog, ledger, period, entry.covers), version: dataVersion(entry), bytes: entry.bytes, byRange: false };
}

function wantedLive(keeper: PageKeeper, ledger: LedgerName, entry: LiveDayEntry): WantedFile {
	return { path: liveDataPath(keeper.catalog, ledger, entry.covers), version: liveDataVersion(entry), bytes: entry.bytes, byRange: false };
}

/** Even a zero-row file supplies columns; empty and lost entries supply no file. */
export function viewSource(keeper: PageKeeper, ledger: LedgerName, indexes: Indexes): PlannedFile[] {
	const newest = newestFile(indexes.daily, indexes.monthly, indexes.yearly);
	return newest === null ? [] : [{ tier: 'compact', file: wanted(keeper, ledger, newest.period, newest.entry), ledger, day: newest.firstDay, window: null }];
}

async function planLedger(
	keeper: PageKeeper,
	ledger: LedgerName,
	from: DateStamp,
	to: DateStamp,
	unpacked: boolean,
	liveKeeper?: PageKeeper,
	liveRecord?: LiveLedgerRecord
): Promise<LedgerPlan | AskResult> {
	const noData = (): LedgerPlan | AskResult => unpacked
		? { ledger, through: null, files: [], emptySource: [], cutBefore: null, lostDays: [], setAside: {}, liveDays: [], coverage: [] }
		: { state: 'missing', ledger };
	const indexed = await readIndexes(keeper, ledger);
	if ('failed' in indexed && !indexed.absent) {
		keeper.warn(`${LOG_PREFIX} ${ledger}: ${indexed.refusal}; the question did not run`);
		return { state: 'unreachable', ledger, at: from, fault: 'index-missing' };
	}
	const compactThrough = 'failed' in indexed ? null : newestNamed(indexed.daily, indexed.monthly, indexed.yearly);
	// Compact owns every day <= compactThrough; live owns strictly newer days only.
	const eligibleLive = liveKeeper === undefined
		? []
		: (liveRecord?.days ?? []).filter((entry) => compactThrough === null || entry.covers > compactThrough);

	if (compactThrough === null && eligibleLive.length === 0) {
		if ('failed' in indexed) keeper.warn(`${LOG_PREFIX} ${ledger}: ${indexed.refusal}; not packed yet`);
		return noData();
	}

	let compactFirst: DateStamp | null = null;
	let compactFiles: PlannedFile[] = [];
	let compactEmptySource: PlannedFile[] = [];
	let lostDays: DateStamp[] = [];
	let compactCoverage: DaySpan[] = [];
	const setAside: Record<string, number> = {};

	if (compactThrough !== null && !('failed' in indexed)) {
		compactFirst = firstNamed(indexed.daily, indexed.monthly, indexed.yearly);
		const start = from < compactFirst ? compactFirst : from;
		const until = compactThrough < to ? compactThrough : to;
		const selection = filesFor(start, until, indexed.daily, indexed.monthly, indexed.yearly);
		if ('hole' in selection) {
			keeper.warn(`${LOG_PREFIX} ${ledger}: no compact record for ${selection.hole}; the question did not run`);
			return { state: 'unreachable', ledger, at: selection.hole, fault: 'day-missing' };
		}
		compactFiles = selection.files.filter((one) => one.entry.rows > 0).map((one): PlannedFile => {
			const covered = coveredDays(one.period, one.entry.covers);
			const end = covered.last < until ? covered.last : until;
			return {
				tier: 'compact',
				file: wanted(keeper, ledger, one.period, one.entry),
				ledger,
				day: one.firstDay,
				window: one.firstDay === covered.first && end === covered.last ? null : { from: one.firstDay, to: end }
			};
		});
		compactEmptySource = viewSource(keeper, ledger, indexed);
		lostDays = selection.lostDays;
		compactCoverage = coveredSpans({ from: start, to: until }, lostDays);
		Object.assign(setAside, selection.setAside);
	}

	const inRangeLive = eligibleLive.filter((entry) => entry.covers >= from && entry.covers <= to);
	for (const entry of inRangeLive) {
		if (entry.set_aside !== undefined && entry.set_aside > 0) setAside[entry.covers] = entry.set_aside;
	}
	const liveSelected = inRangeLive.filter((entry) => entry.rows > 0);
	const liveFiles: PlannedFile[] = liveKeeper === undefined
		? []
		: liveSelected.map((entry): PlannedFile => ({
			tier: 'live',
			file: wantedLive(liveKeeper, ledger, entry),
			ledger,
			day: entry.covers,
			window: null
		}));
	const liveDays = liveSelected.map((entry) => entry.covers);
	const liveCoverage: DaySpan[] = [];
	for (const day of liveDays) appendSpan(liveCoverage, { from: day, to: day }, () => true);
	const newestLive = eligibleLive.at(-1);
	const liveEmptySource: PlannedFile[] = liveKeeper !== undefined && newestLive !== undefined
		? [{ tier: 'live', file: wantedLive(liveKeeper, ledger, newestLive), ledger, day: newestLive.covers, window: null }]
		: [];

	const first = compactFirst ?? eligibleLive[0]?.covers ?? null;
	const through = newestLive?.covers ?? compactThrough;
	return {
		ledger,
		through,
		files: [...compactFiles, ...liveFiles],
		emptySource: liveEmptySource.length > 0 ? liveEmptySource : compactEmptySource,
		cutBefore: first !== null && from < first ? first : null,
		lostDays,
		setAside,
		liveDays,
		coverage: [
			...compactCoverage.map((span) => ({ ...span, ledger, source: 'compact' as const })),
			...liveCoverage.map((span) => ({ ...span, ledger, source: 'live' as const }))
		]
	};
}

/** One shared selection prices query files and automatic column reads before either fetches. */
export async function planQuestion(
	keeper: PageKeeper,
	ledgers: readonly LedgerName[],
	from: DateStamp,
	to: DateStamp,
	allowUnpackedServing = false,
	liveKeeper?: PageKeeper
): Promise<QuestionPlan | AskResult> {
	const uniqueLedgers = [...new Set(ledgers)];
	for (const ledger of uniqueLedgers) {
		const entry = keeper.catalog.get(ledger);
		if (entry === undefined) return { state: 'missing', ledger };
		if (!entry.publish_to_data_explorer) return { state: 'refused', because: { kind: 'ledger-not-enabled', ledger } };
	}
	if (!isDay(from) || !isDay(to) || from > to) throw new Error('A question needs ordered UTC dates.');

	let liveIndex: LiveIndex | null = null;
	if (uniqueLedgers.length > 0 && liveKeeper !== undefined) {
		const liveReading = await readLiveIndexFrom(liveKeeper);
		if (liveReading !== null && 'refused' in liveReading) {
			liveKeeper.warn(`${LOG_PREFIX} ${explainLiveRefusal(liveReading.refused)}; the question did not run`);
			return { state: 'unreachable', ledger: null, at: from, fault: null };
		}
		liveIndex = liveReading === null ? null : liveReading.index;
	}

	const planned = await Promise.all(uniqueLedgers.map((ledger) =>
		planLedger(keeper, ledger, from, to, allowUnpackedServing && ledger === 'task-performance', liveKeeper, liveIndex?.ledgers[ledger])));
	const failed = planned.find((one): one is AskResult => 'state' in one);
	if (failed !== undefined) return failed;
	const plans = planned.filter((one): one is LedgerPlan => !('state' in one));
	const candidates = plans.flatMap((one) => [...one.files, ...one.emptySource]);
	const files = [...new Map(candidates.map((one) => [fileKey(one), one])).values()];
	const bounds = plans.flatMap((one) => {
		const start = one.cutBefore ?? from;
		const end = one.through !== null && one.through < to ? one.through : to;
		return one.through !== null && start <= end ? [{ start, end }] : [];
	});
	const liveDays = [...new Set(plans.flatMap((one) => one.liveDays))].sort();
	return {
		ledgers: plans, files,
		cost: {
			files: files.length, bytes: files.reduce((sum, one) => sum + one.file.bytes, 0),
			readFrom: bounds.map((one) => one.start).sort()[0] ?? null,
			readTo: bounds.map((one) => one.end).sort().at(-1) ?? null,
			cut: plans.flatMap((one): CutDays[] => one.cutBefore === null ? [] : [{ ledger: one.ledger, before: one.cutBefore }]),
			through: Object.fromEntries(plans.flatMap((one) => one.through === null ? [] : [[one.ledger, one.through]])),
			coverage: plans.flatMap((one) => one.coverage),
			liveDays,
			liveGeneratedAt: liveDays.length > 0 ? (liveIndex?.generated_at_utc ?? null) : null
		}
	};
}

export function preflight(cost: Pick<SpanCost, 'files' | 'bytes'>, maxFiles: number, maxFetchBytes: number): AskRefusal | null {
	if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new Error('maxFiles must be a positive integer.');
	if (cost.files > maxFiles) return { kind: 'too-many-files', files: cost.files, max: maxFiles };
	return cost.bytes > maxFetchBytes ? { kind: 'over-ceiling', bytes: cost.bytes, files: cost.files, max: maxFetchBytes } : null;
}

export async function readAskCost(
	keeper: PageKeeper,
	ledgers: readonly LedgerName[],
	from: DateStamp,
	to: DateStamp,
	allowUnpackedServing = false,
	liveKeeper?: PageKeeper
): Promise<SpanCost> {
	const planned = await planQuestion(keeper, ledgers, from, to, allowUnpackedServing, liveKeeper);
	return 'state' in planned ? { files: 0, bytes: 0, readFrom: null, readTo: null, cut: [], through: {}, liveDays: [], liveGeneratedAt: null, failure: planned } : planned.cost;
}

export function quoteIdent(name: LedgerName): string { return `"${name.replaceAll('"', '""')}"`; }

function dayLiteral(day: DateStamp): string {
	if (!isDay(day)) throw new Error(`${day} is not a UTC day`);
	return `'${day}'`;
}

function viewPart(names: readonly string[], cut?: { day: string; from: DateStamp; to: DateStamp }): string {
	const read = `SELECT * FROM read_parquet(${listOf(names)}, union_by_name = true)`;
	return cut === undefined ? read : `${read} WHERE ${cut.day} >= ${dayLiteral(cut.from)} AND ${cut.day} <= ${dayLiteral(cut.to)}`;
}

export function viewStatement(
	ledger: LedgerName, sources: readonly HeldSource[], empty: boolean, days: ReadonlyMap<string, string>,
	columns?: ReadonlySet<string>, stored = ledger
): string {
	const parts: string[] = [];
	let whole: string[] = [];
	for (const source of sources) {
		if (source.window === null) { whole.push(source.name); continue; }
		if (whole.length > 0) parts.push(viewPart(whole));
		whole = [];
		parts.push(viewPart([source.name], { day: days.get(source.name)!, ...source.window }));
	}
	if (whole.length > 0) parts.push(viewPart(whole));
	const rows = parts.join(' UNION ALL BY NAME ');
	// Older host packs can carry the retired timer; hardware-only packs never had it.
	const visible = stored === 'host-fingerprint'
		? `SELECT COLUMNS(lambda column_name: lower(column_name) <> 'job_seconds') FROM (${rows})`
		: stored === 'task-performance' && columns !== undefined
			? `SELECT * FROM ${nativeServingColumns(`(${rows})`, columns).source}`
			: rows;
	return `CREATE OR REPLACE VIEW ${quoteIdent(ledger)} AS ${visible}${empty ? ' LIMIT 0' : ''}`;
}

export function columnsOf(rows: Record<string, unknown>[]): Column[] {
	return rows.map((row) => ({ name: String(row.column_name ?? row.explain_key ?? ''), type: String(row.column_type ?? row.explain_value ?? 'VARCHAR') }));
}

export function explainMissedFile(file: WantedFile, shortfall: FileShortfall): string {
	return shortfall.reason === 'absent' ? `${file.path} is not there` : explainShortfall(file, shortfall);
}

type HeldFiles =
	| { engine: QueryEngine; names: Map<string, string>; fetchedFiles: number; fetchedBytes: number; alreadyHeld: number; done(): Promise<void> }
	| { failure: AskResult };

async function holdPlannedFiles(
	keeper: PageKeeper,
	liveKeeper: PageKeeper | undefined,
	files: readonly PlannedFile[]
): Promise<HeldFiles> {
	const compactFiles = files.filter((one) => one.tier === 'compact');
	const liveFiles = files.filter((one) => one.tier === 'live');
	const groups: { keeper: PageKeeper; files: PlannedFile[] }[] = [];
	if (compactFiles.length > 0 || liveFiles.length === 0) groups.push({ keeper, files: compactFiles });
	if (liveFiles.length > 0) {
		if (liveKeeper === undefined) throw new Error('Live files were planned without a live keeper.');
		groups.push({ keeper: liveKeeper, files: liveFiles });
	}
	const settled = await Promise.allSettled(groups.map((group) => group.keeper.hold(group.files.map((one) => one.file))));
	const okHoldings: Extract<Holding, { engine: QueryEngine }>[] = [];
	for (const one of settled) {
		if (one.status === 'fulfilled' && !('failed' in one.value)) okHoldings.push(one.value);
	}
	const releaseAll = async () => { await Promise.all(okHoldings.map((holding) => holding.done())); };
	for (const [at, one] of settled.entries()) {
		if (one.status === 'rejected') {
			await releaseAll();
			groups[at]!.keeper.warn(`${LOG_PREFIX} engine: ${String(one.reason)}`);
			return { failure: { state: 'unreachable', ledger: null, at: null, fault: 'engine' } };
		}
		if ('failed' in one.value) {
			await releaseAll();
			const group = groups[at]!;
			const missed = group.files[one.value.failed]!;
			group.keeper.warn(`${LOG_PREFIX} ${missed.ledger}: ${explainMissedFile(missed.file, one.value.shortfall)}; the question did not run`);
			return { failure: { state: 'unreachable', ledger: missed.ledger, at: missed.day, fault: one.value.shortfall.reason === 'absent' ? 'file-missing' : null } };
		}
	}
	const names = new Map<string, string>();
	let fetchedFiles = 0;
	let fetchedBytes = 0;
	let alreadyHeld = 0;
	for (const [at, one] of settled.entries()) {
		const holding = (one as PromiseFulfilledResult<Extract<Holding, { engine: QueryEngine }>>).value;
		const groupFiles = groups[at]!.files;
		for (const [index, planned] of groupFiles.entries()) {
			names.set(fileKey(planned), holding.names[index]!);
			if (holding.fetched[index]) {
				fetchedFiles += 1;
				fetchedBytes += planned.file.bytes;
			} else {
				alreadyHeld += 1;
			}
		}
	}
	return { engine: okHoldings[0]!.engine, names, fetchedFiles, fetchedBytes, alreadyHeld, done: releaseAll };
}

export async function readAsk(keeper: PageKeeper, opts: AskOptions, liveKeeper?: PageKeeper): Promise<AskResult> {
	const checked = checkStatement(opts.sql, opts.maxChars);
	if (checked.refusal !== null) return { state: 'refused', because: checked.refusal };
	return serial(() => readPreparedAsk(keeper, { ...opts, sql: checked.sql }, false, liveKeeper));
}

/** The caller owns the engine queue and any local views for the whole question. */
export async function readPreparedAsk(
	keeper: PageKeeper,
	opts: AskOptions,
	executeWithoutRows = false,
	liveKeeper?: PageKeeper
): Promise<AskResult> {
	const checked = { sql: opts.sql };
	const started = Date.now();
	const planned = await planQuestion(keeper, opts.ledgers, opts.from, opts.to, opts.allowUnpackedServing, liveKeeper);
	if ('state' in planned) return planned;
	const refusal = preflight(planned.cost, opts.maxFiles, opts.maxFetchBytes);
	if (refusal !== null) return { state: 'refused', because: refusal };
	const gaps: SpanGap[] = planned.ledgers.filter((one) => one.lostDays.length > 0 || Object.keys(one.setAside).length > 0).map((one) => ({ ledger: one.ledger, lostDays: one.lostDays, setAside: one.setAside }));
	const named = { cut: planned.cost.cut, gaps, coverage: planned.cost.coverage, liveDays: planned.cost.liveDays ?? [], liveGeneratedAt: planned.cost.liveGeneratedAt ?? null };
	if (!executeWithoutRows && planned.ledgers.every((one) => one.files.length === 0)) {
		return { state: 'quiet', columns: [], read: { files: 0, bytes: 0, alreadyHeld: 0, ms: Date.now() - started }, ...named };
	}
	const sourceless = planned.ledgers.find((one) => one.files.length === 0 && one.emptySource.length === 0 &&
		!(opts.allowUnpackedServing && one.ledger === 'task-performance'));
	if (sourceless !== undefined) return { state: 'missing', ledger: sourceless.ledger };
	const sources = planned.ledgers.map((one) => one.files.length > 0 ? one.files : one.emptySource);
	const files = [...new Map(sources.flat().map((one) => [fileKey(one), one])).values()];
	const holding = await holdPlannedFiles(keeper, liveKeeper, files);
	if ('failure' in holding) return holding.failure;
	try {
		await dropOwnedViews(holding.engine);
		for (const [at, one] of planned.ledgers.entries()) {
			const held = sources[at]!.map((file) => {
				const name = holding.names.get(fileKey(file));
				if (name === undefined) throw new Error('A planned ledger file was not held.');
				return { name, window: file.window };
			});
			await createOwnedView(
				holding.engine, one.ledger, held, one.files.length === 0, storedLedgerName(keeper.catalog, one.ledger)
			);
		}
		const columns = statementKind(checked.sql) === 'EXPLAIN'
			? [{ name: 'explain_key', type: 'VARCHAR' }, { name: 'explain_value', type: 'VARCHAR' }]
			: columnsOf(await holding.engine.rows(`DESCRIBE SELECT * FROM (\n${checked.sql}\n)`, []));
		const sql = statementKind(checked.sql) === 'EXPLAIN' ? checked.sql : `SELECT COLUMNS(*)::VARCHAR FROM (\n${checked.sql}\n) LIMIT ${opts.maxRows + 1}`;
		const rows = await holding.engine.rows(sql, []);
		const text = rows.slice(0, opts.maxRows).map((row): Row => Object.fromEntries(columns.map((column) => [column.name, row[column.name] == null ? null : String(row[column.name])])));
		const read = { files: holding.fetchedFiles, bytes: holding.fetchedBytes, alreadyHeld: holding.alreadyHeld, ms: Date.now() - started };
		return text.length === 0 ? { state: 'quiet', columns, read, ...named }
			: { state: 'ok', columns, rows: text, capped: rows.length > opts.maxRows, read, readFrom: planned.cost.readFrom ?? opts.from, readTo: planned.cost.readTo ?? opts.to, ...named };
	} catch (error) {
		return { state: 'refused', because: { kind: 'engine-error', message: error instanceof Error ? error.message : String(error) } };
	} finally { await holding.done(); }
}

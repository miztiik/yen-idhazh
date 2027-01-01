/**
 * What does the query door ask the engine, and how does the answer come back as rows?
 *
 * One statement a slice: the requested columns, from the chosen files, between
 * two UTC days, under the caller's filter. Every column name was checked against
 * `COLUMN_NAME` before it reaches here and is then double-quoted, and every value
 * the caller supplied is a bound parameter, so no text a panel passes can become
 * SQL (Guardrail #11). The file names are minted by the engine, never taken from
 * an index or a caller.
 *
 * **Files are read by column name**, so a day written before a column existed
 * reads that column as null. A column no file in the span holds reads as null in
 * every row, the same answer, and the console says which column that was - a
 * name nobody wrote would otherwise look exactly like a reading nobody took.
 *
 * **A row is placed in the span by its `date` cell**, or, in a ledger whose rows
 * carry none, by `covers`, the day the door filed it under. Every row the door
 * writes carries `covers`, and where it has a `date` the two hold the same day.
 * A planner ledger's rows carry `date` alone.
 *
 * **An integer comes back as a `number`.** The engine hands a 64-bit integer
 * back as a `BigInt`, and one outside the safe range is refused by name rather
 * than rounded, because a rounded count is a wrong count nobody can see.
 *
 * Imports nothing tied to one environment, so a Node test loads it as it is.
 */

import type { PageKeeper, WantedFile } from './page-keeper';
import type { DateStamp, DaySpan, LedgerName, PanelReadQuery, Predicate, Row, SliceOptions } from './slice-shapes';
import { tokenDeviationStatement, type TokenDeviationOptions } from './token-deviation-query';
import { nativeServingColumns } from './serving-metric-columns';

/** The cell a compacted row carries its UTC day in, where its contract has one:
 *  `ledger.keys.DATE_CELL`. */
export const DATE_COLUMN = 'date';

/** The UTC day the door filed a row under, which every row the door writes
 *  carries. A row whose contract has no `date` - the hand marks of the holdout -
 *  is placed in a span by this instead; where a row holds both, the two name the
 *  same day. */
export const FILED_DAY_COLUMN = 'covers';

/** A value a statement binds. */
export type Bound = string | number;

/** A file the engine reads by byte range: the name it reads it under, and the
 *  length in bytes the host gave when the engine opened it. */
export interface OpenedAddress {
	name: string;
	bytes: number;
}

/** The engine, as the door needs it: bytes in, a name out, and rows out of a
 *  statement over names. */
export interface QueryEngine {
	tableNames(sql: string): Promise<string[]>;
	/** Hands `bytes` to the engine and answers the name it now reads them under,
	 *  which the engine mints. A browser's engine takes the buffer and leaves
	 *  `bytes` empty, so a caller hands one buffer over once. */
	register(bytes: Uint8Array): Promise<string>;
	/** Has the engine read the file at `url` by byte range, opens it, and answers
	 *  the name it now reads it under, which the engine mints, and the length the
	 *  host gave. Only an engine that reads a host itself has it. */
	registerAddress?(url: string): Promise<OpenedAddress>;
	/** Forgets files registered earlier, by the names `register` or
	 *  `registerAddress` gave them. */
	drop(names: readonly string[]): Promise<void>;
	/** Every row `sql` returns with `params` bound in order, as the engine hands them back. */
	rows(sql: string, params: readonly Bound[]): Promise<Record<string, unknown>[]>;
}

/** An engine value a `Row` cannot hold as it is. */
export class SliceValueError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SliceValueError';
	}
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const literal = (value: Bound): string => typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`;

/** The SQL list naming every file, in the order given. The engine minted every
 *  name, and each is still quoted as a string literal rather than trusted. */
export function listOf(names: readonly string[]): string {
	return `[${names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')}]`;
}

/** The table every statement reads: the files, matched by column name. */
function source(files: string): string {
	return `read_parquet(${files}, union_by_name = true)`;
}

function clause(predicate: Predicate, present: ReadonlySet<string>, bind: (value: Bound) => string): string {
	const column = present.has(predicate.column) ? quoted(predicate.column) : 'NULL';
	if (predicate.op === 'in') {
		const values = predicate.value as readonly Bound[];
		return `${column} IN (${values.map(bind).join(', ')})`;
	}
	return `${column} ${predicate.op} ${bind(predicate.value as Bound)}`;
}

/** The column a statement places a row in its span by: `date` where the files hold
 *  one, else the day the door filed the row under, else nothing. */
function dayColumn(present: ReadonlySet<string>): string | null {
	if (present.has(DATE_COLUMN)) return DATE_COLUMN;
	if (present.has(FILED_DAY_COLUMN)) return FILED_DAY_COLUMN;
	return null;
}

/** The column a file is cut on: the day it was filed under, or, in a planner file,
 *  which holds no `covers`, the row's own `date`. */
function filedDayColumn(columns: ReadonlySet<string>): string | null {
	if (columns.has(FILED_DAY_COLUMN)) return FILED_DAY_COLUMN;
	if (columns.has(DATE_COLUMN)) return DATE_COLUMN;
	return null;
}

/** A day column as SQL, or NULL, which no span holds. */
function dayCell(column: string | null): string {
	return column === null ? 'NULL' : quoted(column);
}

/** The one statement a slice runs, and the values it binds, in order. `until` is
 *  the last day asked for, already clamped to the newest day compacted. */
export function statementFor(
	files: string,
	present: ReadonlySet<string>,
	request: Required<SliceOptions>,
	until: DateStamp,
	jsonColumn?: 'recovered'
): { sql: string; params: Bound[] } {
	return bindSelection(source(files), [], selectionFor(present, request, until, jsonColumn ? [jsonColumn] : []));
}

function selectionFor(
	present: ReadonlySet<string>,
	request: Required<SliceOptions>,
	until: DateStamp,
	jsonColumns: readonly string[] = [],
	placed = dayColumn(present)
): (relation: string, bind: (value: Bound) => string) => string {
	const select = request.columns
		.map((column) => !present.has(column) ? `NULL AS ${quoted(column)}`
			: jsonColumns.includes(column) ? `CAST(to_json(${quoted(column)}) AS VARCHAR) AS ${quoted(column)}` : quoted(column))
		.join(', ');
	const day = dayCell(placed);
	return (relation, bind) => {
		const where = [`${day} >= ${bind(request.from)}`, `${day} <= ${bind(until)}`,
			...request.where.map((predicate) => clause(predicate, present, bind))];
		return `SELECT ${select} FROM ${relation} WHERE ${where.join(' AND ')}`;
	};
}

/** The same bounded selection over the ledger alias used by Data Explorer. */
export function panelSliceQuery(
	ledger: LedgerName,
	present: ReadonlySet<string>,
	request: Required<SliceOptions>,
	until: DateStamp,
	jsonColumns: readonly string[],
	owned: boolean
): PanelReadQuery {
	const select = selectionFor(present, request, until, jsonColumns, owned ? filedDayColumn(present) : dayColumn(present));
	return { ledger, from: request.from, to: until, sql: select(quoted(ledger), literal) };
}

function bindSelection(relation: string, inputs: readonly Bound[], select: ReturnType<typeof selectionFor>) {
	const params = [...inputs];
	const sql = select(relation, (value) => { params.push(value); return '?'; });
	return { sql, params };
}

/** A held file, the days it owns, and its columns. */
export type OwnedParquet = { name: string; spans: readonly DaySpan[]; columns: ReadonlySet<string> };
export type HeldParquet = { keeper: PageKeeper; file: WantedFile; name: string };

/** Extract each Parquet file's top-level column names from `parquet_schema(...)` rows. */
function topLevelColumnsByFile(rows: readonly Record<string, unknown>[]): Map<string, ReadonlySet<string>> {
	const columnsByFile = new Map<string, Set<string>>();
	const stacks = new Map<string, number[]>();
	for (const row of rows) {
		const file = String(row.file_name);
		const name = String(row.name);
		const children = row.num_children == null ? 0 : Number(row.num_children);
		let stack = stacks.get(file);
		if (stack === undefined) {
			columnsByFile.set(file, new Set());
			stacks.set(file, children > 0 ? [children] : []);
			continue;
		}
		if (stack.length === 0) continue;
		const topLevel = stack.length === 1;
		stack[stack.length - 1] -= 1;
		if (topLevel) columnsByFile.get(file)!.add(name);
		if (children > 0) {
			stack.push(children);
		} else {
			while (stack.length > 0 && stack[stack.length - 1] === 0) stack.pop();
		}
	}
	return columnsByFile;
}

async function readParquetColumns(
	engine: QueryEngine,
	names: readonly string[]
): Promise<Map<string, ReadonlySet<string>>> {
	const rows = await engine.rows(
		`SELECT file_name, name, num_children FROM parquet_schema(${listOf(names)})`,
		[]
	);
	return topLevelColumnsByFile(rows);
}

function schemaOf(byName: ReadonlyMap<string, ReadonlySet<string>>, name: string): ReadonlySet<string> {
	const columns = byName.get(name);
	if (columns === undefined) throw new Error(`parquet_schema returned no schema for ${name}`);
	return columns;
}

/** The cell each named file is cut on, read from its footer. */
export async function dayCellsOf(engine: QueryEngine, names: readonly string[]): Promise<Map<string, string>> {
	if (names.length === 0) return new Map();
	const byName = await readParquetColumns(engine, names);
	return new Map(names.map((name) => [name, dayCell(filedDayColumn(schemaOf(byName, name)))]));
}

/** Each held file's top-level columns by its engine name, and their union,
 *  reading only uncached schemas. */
export async function presentColumns(
	engine: QueryEngine,
	entries: readonly HeldParquet[]
): Promise<{ present: ReadonlySet<string>; byName: ReadonlyMap<string, ReadonlySet<string>> }> {
	const present = new Set<string>();
	const byName = new Map<string, ReadonlySet<string>>();
	const add = (name: string, columns: ReadonlySet<string>) => {
		byName.set(name, columns);
		for (const column of columns) present.add(column);
	};
	const waiting: { entry: HeldParquet; pending: Promise<ReadonlySet<string> | null> }[] = [];
	const uncached: HeldParquet[] = [];
	for (const entry of entries) {
		const cached = entry.keeper.cachedColumns(entry.file);
		if (cached === undefined) {
			uncached.push(entry);
		} else if (cached instanceof Promise) {
			waiting.push({ entry, pending: cached });
		} else {
			add(entry.name, cached);
		}
	}
	if (waiting.length > 0) {
		const settled = await Promise.all(waiting.map(({ pending }) => pending));
		for (const [at, cols] of settled.entries()) {
			if (cols === null) uncached.push(waiting[at]!.entry);
			else add(waiting[at]!.entry.name, cols);
		}
	}
	if (uncached.length > 0) {
		const names = [...new Set(uncached.map((entry) => entry.name))];
		const batch = readParquetColumns(engine, names);
		for (const entry of uncached) {
			entry.keeper.rememberColumns(entry.file, batch.then((read) => schemaOf(read, entry.name)));
		}
		const read = await batch;
		for (const entry of uncached) add(entry.name, schemaOf(read, entry.name));
	}
	return { present, byName };
}

/** Cut each file at its indexed boundary before unioning. An archive month can
 * contain days already owned by staged files. */
function ownedRows(files: readonly (string | OwnedParquet)[]): { sql: string; params: Bound[] } {
	const params: Bound[] = [];
	const parts = files.map((file) => {
		if (typeof file === 'string') return `SELECT * FROM ${source(listOf([file]))}`;
		const day = dayCell(filedDayColumn(file.columns));
		const windows = file.spans.map(({ from, to }) => {
			params.push(from, to);
			return `${day} BETWEEN ? AND ?`;
		});
		return `SELECT * FROM ${source(listOf([file.name]))} WHERE ${windows.join(' OR ')}`;
	});
	return { sql: `(${parts.join(' UNION ALL BY NAME ')})`, params };
}

/** One engine value as a `Row` holds it, or a `SliceValueError` naming the column. */
export function cellOf(column: string, value: unknown): Row[string] {
	if (value === null || value === undefined) return null;
	if (typeof value === 'bigint') {
		if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
			throw new SliceValueError(`${column} holds ${value}, which is outside the range a number holds exactly`);
		}
		return Number(value);
	}
	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
	throw new SliceValueError(`${column} holds a value of type ${typeof value}, and a row holds strings, numbers, booleans and nulls`);
}

/** Columns that store a list or a struct, which a row holds as JSON text. */
const JSON_COLUMNS: Partial<Record<LedgerName, readonly string[]>> = {
	'feed-health-state': ['links', 'article_request_outcomes'],
	'item-health': ['section_ids', 'tags'],
	'selected-articles': ['ratings'],
	'task-performance': ['task_cgroup', 'process_measurements'],
	'thinkle-runs': ['picks', 'stories']
};

/** Every row the files the engine holds under `names` hold for this request,
 *  each keyed by the requested columns in order. */
export async function rowsFor(
	engine: QueryEngine,
	inputs: readonly (string | OwnedParquet)[],
	request: Required<SliceOptions>,
	until: DateStamp,
	warn: (message: string) => void,
	tokenHistory?: { options: TokenDeviationOptions; complete: boolean },
	jsonColumn?: 'recovered',
	knownPresent?: ReadonlySet<string>,
	ledger?: LedgerName,
	reportQuery?: (query: PanelReadQuery) => void
): Promise<Row[]> {
	const fileNames = inputs.map((input) => typeof input === 'string' ? input : input.name);
	const files = listOf(fileNames);
	let present: ReadonlySet<string>;
	if (knownPresent !== undefined) {
		present = knownPresent;
	} else {
		const described = await engine.rows(`DESCRIBE SELECT * FROM ${source(files)}`, []);
		present = new Set(described.map((row) => String(row.column_name)));
	}
	const owned = inputs.some((input) => typeof input !== 'string');
	const relation = owned ? ownedRows(inputs) : { sql: source(files), params: [] };
	if (ledger === 'task-performance') {
		const native = nativeServingColumns(relation.sql, present);
		relation.sql = native.source;
		present = native.columns;
	}
	const named = new Set([...request.columns, ...request.where.map((p) => p.column)]);
	for (const column of named) {
		if (!present.has(column)) warn(`no file in this span holds the column ${column}, so it reads as null`);
	}
	if (dayColumn(present) === null) {
		warn(`no file in this span holds the column ${DATE_COLUMN} or ${FILED_DAY_COLUMN}, so no row is placed in the span`);
	}
	const jsonColumns = [...(ledger === undefined ? [] : JSON_COLUMNS[ledger] ?? []), ...(jsonColumn ? [jsonColumn] : [])];
	const select = selectionFor(present, request, until, jsonColumns, owned ? filedDayColumn(present) : dayColumn(present));
	const sourceQuery = bindSelection(relation.sql, relation.params, select);
	const { sql, params } = tokenHistory === undefined ? sourceQuery
		: tokenDeviationStatement(sourceQuery, tokenHistory.options, tokenHistory.complete);
	const raw = await engine.rows(sql, params);
	const rows = raw.map((cells) => Object.fromEntries(
		(tokenHistory === undefined ? request.columns : Object.keys(cells))
			.map((column) => [column, cellOf(column, cells[column])])
	));
	if (reportQuery !== undefined && ledger !== undefined && tokenHistory === undefined &&
		!(ledger === 'host-fingerprint' && named.has('job_seconds')) &&
		!params.some((value) => typeof value === 'string' && value.includes('\0'))) {
		reportQuery(panelSliceQuery(ledger, present, request, until, jsonColumns, owned));
	}
	return rows;
}

/** Bind panel reads to staged files and explorer questions to one compact session. */

import { base } from '$app/paths';
import { configuredCatalog } from './configured-catalog';
import { compactBytes, fetchedBytes, liveBytes } from './fetched-bytes';
import { compactWriteReader, type CompactWriteRequest } from './compact-file-writes';
import type { Period } from './compact-index';
import { dropOwnedViews, readAsk, readAskCost, serial } from './ask-reader';
import { readColumns } from './ledger-columns';
import { readReach, type LedgerReach } from './ledger-reach';
import { pageKeeper, type PageKeeper } from './page-keeper';
import { panelHandoff } from './panel-handoff';
import { renewReadSession } from './read-session';
import { readSlice } from './slice-reader';
import { questionReader } from './question-reader';
import { TOKEN_HISTORY_COLUMNS, type TokenDeviationOptions } from './token-deviation-query';
import { fetchLedgerCatalog, type LedgerCatalog } from './ledger-catalog';
import type { QueryEngine } from './slice-query';
import type { AskOptions, AskResult, Column, DateStamp, LedgerName, SliceOptions, SliceResult, SpanCost } from './slice-shapes';

export type { LedgerReach } from './ledger-reach';
export { readSession } from './read-session';
export type { AskFault, AskOptions, AskRefusal, AskResult, Column, DateStamp, FetchCost, LedgerFault, LedgerName, Predicate, Row, SetAsideFiles, SliceOptions, SliceResult, SpanCost, SpanGap } from './slice-shapes';

/** Only the explicit empty test switch may override the committed archive destination. */
function archiveBaseUrl(): string {
	const runtime = (globalThis as typeof globalThis & { __ARCHIVE_BASE_URL__?: unknown }).__ARCHIVE_BASE_URL__;
	return runtime === '' ? '' : __ARCHIVE_BASE_URL__;
}

export function explorerBaseUrl(): string {
	return archiveBaseUrl() || __ASSET_BASE_URL__ || base;
}

/** Optional live telemetry prefix; disabled automatically in offline fixture mode unless explicitly set. */
export function explorerLiveBaseUrl(): string {
	const globals = globalThis as typeof globalThis & {
		__ARCHIVE_BASE_URL__?: unknown;
		__LIVE_BASE_URL__?: unknown;
	};
	if (typeof globals.__LIVE_BASE_URL__ === 'string') return globals.__LIVE_BASE_URL__;
	if (globals.__ARCHIVE_BASE_URL__ === '') return '';
	return typeof __LIVE_BASE_URL__ === 'string' ? __LIVE_BASE_URL__ : '';
}

export interface LedgerReader {
	question: ReturnType<typeof questionReader>;
	compactWrites(request: CompactWriteRequest): ReturnType<ReturnType<typeof compactWriteReader>['activity']>;
	compactPeriod(ledger: LedgerName, period: Period, covers: string, limits: Pick<CompactWriteRequest, 'maxFiles' | 'maxBytes'>): ReturnType<ReturnType<typeof compactWriteReader>['period']>;
	slice(ledger: LedgerName, options: SliceOptions, live?: boolean): Promise<SliceResult>;
	tokenDeviations(from: DateStamp, to: DateStamp, options: TokenDeviationOptions): Promise<SliceResult>;
	ledgerReach(ledger: LedgerName, live?: boolean): Promise<LedgerReach>;
	ask(options: AskOptions): Promise<AskResult>;
	askCost(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp): Promise<SpanCost>;
	askColumns(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp, maxFetchBytes: number, maxFiles: number): Promise<Column[]>;
	startAfresh(): Promise<void>;
	pageHeldBytes(): number;
}

/** One catalog, one compact source, and one optional live overlay live and expire together. */
export function createLedgerReader(
	catalog: LedgerCatalog,
	compactPrefix = explorerBaseUrl(),
	livePrefix = explorerLiveBaseUrl()
): LedgerReader {
	let kept: PageKeeper | null = null;
	let compact: PageKeeper | null = null;
	let live: PageKeeper | null = null;
	let archive: PageKeeper | null = null;
	let archiveRegistry: Promise<LedgerCatalog> | null = null;
	let panels: ReturnType<typeof panelHandoff> | null = null;
	let writes: ReturnType<typeof compactWriteReader> | null = null;
	let engine: Promise<QueryEngine> | null = null;
	let closed = false;
	const pending = new Set<Promise<void>>();
	function keepUntilSettled<T>(read: Promise<T>): Promise<T> {
		const done = read.then(() => { pending.delete(done); }, () => { pending.delete(done); });
		pending.add(done);
		return read;
	}
	function openEngine(): Promise<QueryEngine> {
		engine ??= import('./engine').then((module) => module.browserEngine(__ENGINE_EXTENSION_REPOSITORY__));
		return engine;
	}
	function checkOpen(): void {
		if (closed) throw new Error('This read session ended. Refresh the registry before reading again.');
	}
	function keeper(): PageKeeper {
		checkOpen();
		kept ??= pageKeeper(fetchedBytes(__ASSET_BASE_URL__ || base, (url, init) => fetch(url, init)), openEngine, catalog);
		return kept;
	}
	function compactKeeper(): PageKeeper {
		checkOpen();
		compact ??= pageKeeper(compactBytes(compactPrefix, (url, init) => fetch(url, init)), openEngine, catalog);
		return compact;
	}
	function liveKeeper(): PageKeeper | undefined {
		checkOpen();
		if (!livePrefix) return undefined;
		live ??= pageKeeper(liveBytes(livePrefix, (url, init) => fetch(url, init)), openEngine, catalog);
		return live;
	}
	function panelReader() {
		const prefix = archiveBaseUrl();
		async function openArchive() {
			const registry = await (archiveRegistry ??= fetchLedgerCatalog(fetch, prefix));
			checkOpen();
			return archive ??= pageKeeper(compactBytes(prefix, fetch), openEngine, registry);
		}
		return panels ??= panelHandoff(keeper(), {
			live: liveKeeper(),
			archive: prefix === '' ? undefined : openArchive,
			maxTailDays: __LIVE_MAX_TAIL_DAYS__,
			maxFiles: __EXPLORER_CONFIG__.max_files,
			maxBytes: __EXPLORER_CONFIG__.max_fetch_bytes
		});
	}
	const question = questionReader(compactKeeper, openEngine, liveKeeper);
	function writeReader() {
		checkOpen();
		return writes ??= compactWriteReader(keeper(), true);
	}
	return {
		question,
		compactWrites(request) {
			const tracks = writeReader().activity(request);
			keepUntilSettled(Promise.allSettled(Object.values(tracks)));
			return tracks;
		},
		compactPeriod: (ledger, period, covers, limits) => keepUntilSettled(writeReader().period(ledger, period, covers, limits)),
		slice: (ledger, options, live = false) => keepUntilSettled(live
			? panelReader().slice(ledger, options) : readSlice(keeper(), ledger, options)),
		tokenDeviations: (from, to, options) => keepUntilSettled(readSlice(keeper(), 'item-health', {
			columns: TOKEN_HISTORY_COLUMNS, from, to
		}, options)),
		ledgerReach: (ledger, live = false) => keepUntilSettled(live ? panelReader().reach(ledger) : readReach(keeper(), ledger)),
		ask: (options) => readAsk(compactKeeper(), options, liveKeeper()),
		askCost: (ledgers, from, to) => readAskCost(compactKeeper(), ledgers, from, to, false, liveKeeper()),
		askColumns: (ledgers, from, to, maxFetchBytes, maxFiles) => keepUntilSettled(readColumns(compactKeeper(), ledgers, from, to, maxFetchBytes, maxFiles, liveKeeper())),
		async startAfresh() {
			closed = true;
			question.close();
			// A slice still holding bytes can register them after its HTTP read settles.
			await Promise.all(pending);
			return serial(async () => {
				if (engine !== null) await dropOwnedViews(await engine);
				await Promise.all([kept?.release(), compact?.release(), live?.release(), archive?.release()]);
				kept = null;
				compact = null;
				live = null;
				archive = null;
				archiveRegistry = null;
				panels = null;
				writes = null;
			});
		},
		pageHeldBytes: () => (kept?.heldBytes() ?? 0) + (compact?.heldBytes() ?? 0) + (live?.heldBytes() ?? 0) + (archive?.heldBytes() ?? 0)
	};
}

let configuredReader: LedgerReader | null = null;
function panelReader(): LedgerReader { return configuredReader ??= createLedgerReader(configuredCatalog); }
export function slice(ledger: LedgerName, options: SliceOptions, live = false): Promise<SliceResult> {
	return panelReader().slice(ledger, options, live);
}
export function compactWrites(request: CompactWriteRequest) { return panelReader().compactWrites(request); }
export function compactPeriod(ledger: LedgerName, period: Period, covers: string, limits: Pick<CompactWriteRequest, 'maxFiles' | 'maxBytes'>) {
	return panelReader().compactPeriod(ledger, period, covers, limits);
}
export function tokenDeviations(from: DateStamp, to: DateStamp, options: TokenDeviationOptions): Promise<SliceResult> {
	return panelReader().tokenDeviations(from, to, options);
}
export function ledgerReach(ledger: LedgerName, live = false): Promise<LedgerReach> {
	return panelReader().ledgerReach(ledger, live);
}
export function ask(options: AskOptions): Promise<AskResult> { return panelReader().ask(options); }
export function askCost(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp): Promise<SpanCost> { return panelReader().askCost(ledgers, from, to); }
export function askColumns(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp, maxFetchBytes: number, maxFiles: number): Promise<Column[]> { return panelReader().askColumns(ledgers, from, to, maxFetchBytes, maxFiles); }
export async function startAfresh(): Promise<void> {
	const current = configuredReader;
	configuredReader = null;
	renewReadSession();
	await current?.startAfresh();
}
export function pageHeldBytes(): number { return configuredReader?.pageHeldBytes() ?? 0; }

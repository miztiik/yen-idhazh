/** Bind panel reads to staged files and explorer questions to one compact session. */

import { base } from '$app/paths';
import { configuredCatalog } from './configured-catalog';
import { compactBytes, fetchedBytes, liveBaseUrl, liveBytes } from './fetched-bytes';
import { COMPACT_PERIODS } from './compact-index';
import { compactWriteReader, type CompactWriteRequest } from './compact-file-writes';
import { dropOwnedViews, readAsk, readAskCost, serial } from './ask-reader';
import { readColumns } from './ledger-columns';
import type { LedgerReach } from './ledger-reach';
import { hasLiveLedger } from './live-overlay';
import { pageKeeper, type PageKeeper } from './page-keeper';
import { panelHandoff } from './panel-handoff';
import { checkPanelLiveIndex, openPanelLiveCache, type PanelLiveCache } from './panel-live-cache';
import { renewLiveReadSession, renewReadSession } from './read-session';
import { questionReader } from './question-reader';
import { indexPath } from './slice-reader';
import type { TokenDeviationOptions } from './token-deviation-query';
import { fetchLedgerCatalog, type LedgerCatalog } from './ledger-catalog';
import type { QueryEngine } from './slice-query';
import type { AskOptions, AskResult, Column, DateStamp, LedgerName, SliceOptions, SliceResult, SpanCost } from './slice-shapes';

export type { LedgerReach } from './ledger-reach';
export { readSession } from './read-session';
export type { AskFault, AskOptions, AskRefusal, AskResult, Column, DateStamp, FetchCost, LedgerFault, LedgerName, PanelReadQuery, Predicate, Row, SetAsideFiles, SliceOptions, SliceResult, SpanCost, SpanGap } from './slice-shapes';

/** Only the explicit empty test switch may override the committed archive destination. */
function archiveBaseUrl(): string {
	const runtime = (globalThis as typeof globalThis & { __ARCHIVE_BASE_URL__?: unknown }).__ARCHIVE_BASE_URL__;
	return runtime === '' ? '' : __ARCHIVE_BASE_URL__;
}

export function explorerBaseUrl(): string {
	return archiveBaseUrl() || __ASSET_BASE_URL__ || base;
}

type LiveRefresh =
	| { state: 'unavailable'; detail: string }
	| { state: 'unchanged' | 'disabled' }
	| { state: 'changed'; retired: Promise<void> };

export interface LedgerReader {
	question: ReturnType<typeof questionReader>;
	compactWrites(request: CompactWriteRequest): ReturnType<ReturnType<typeof compactWriteReader>['activity']>;
	packedThrough(): ReturnType<ReturnType<typeof compactWriteReader>['packedThrough']>;
	slice(ledger: LedgerName, options: SliceOptions): Promise<SliceResult>;
	tokenDeviations(from: DateStamp, to: DateStamp, options: TokenDeviationOptions): Promise<SliceResult>;
	ledgerReach(ledger: LedgerName): Promise<LedgerReach>;
	ask(options: AskOptions): Promise<AskResult>;
	askCost(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp): Promise<SpanCost>;
	askColumns(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp, maxFetchBytes: number, maxFiles: number): Promise<Column[]>;
	refreshPanelLive(): Promise<LiveRefresh>;
	recheckPanelInputs(ledgers: readonly LedgerName[]): Promise<boolean>;
	startAfresh(): Promise<void>;
	pageHeldBytes(): number;
}

/** One catalog, one compact source, and one optional live overlay live and expire together. */
export function createLedgerReader(
	catalog: LedgerCatalog,
	compactPrefix = explorerBaseUrl(),
	livePrefix = liveBaseUrl()
): LedgerReader {
	let kept: PageKeeper | null = null;
	let compact: PageKeeper | null = null;
	let live: PanelLiveCache | null = null;
	const liveSource = livePrefix ? liveBytes(livePrefix, (url, init) => fetch(url, init)) : undefined;
	let liveCheck: Promise<LiveRefresh> | null = null;
	let routeLiveCheck: Promise<LiveRefresh> | null = null;
	let unannouncedLiveChange: Promise<void> | null = null;
	const panelChecks = new Map<LedgerName, Promise<boolean>>();
	let archive: ReturnType<typeof pageKeeper> | null = null;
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
		if (liveSource === undefined) return undefined;
		live ??= openPanelLiveCache(liveSource, openEngine, catalog);
		return live.keeper;
	}
	function panelReader() {
		const prefix = archiveBaseUrl();
		async function openArchive() {
			const pendingRegistry = archiveRegistry ??= fetchLedgerCatalog(fetch, prefix);
			let registry: LedgerCatalog;
			try {
				registry = await pendingRegistry;
			} catch (error) {
				if (archiveRegistry === pendingRegistry) archiveRegistry = null;
				throw error;
			}
			checkOpen();
			return archive ??= pageKeeper(compactBytes(prefix, fetch), openEngine, registry);
		}
		if (panels === null) {
			const keeperOfLive = liveKeeper();
			panels = panelHandoff(keeper(), {
				live: keeperOfLive,
				retryLive: live?.needsRetry,
				archive: prefix === '' ? undefined : openArchive,
				recordQueries: true,
				maxTailDays: __LIVE_MAX_TAIL_DAYS__,
				maxFiles: __EXPLORER_CONFIG__.max_files,
				maxBytes: __EXPLORER_CONFIG__.max_fetch_bytes
			});
		}
		return panels;
	}
	async function replaceLive(): Promise<LiveRefresh> {
		checkOpen();
		if (liveSource === undefined) return { state: 'disabled' };
		const previous = (live ??= openPanelLiveCache(liveSource, openEngine, catalog));
		const check = await checkPanelLiveIndex(liveSource, previous);
		checkOpen();
		if (check.state === 'unavailable') previous.keeper.warn(`[ledger] ${check.detail}`);
		if (check.state !== 'changed') return check;
		const oldReads = [...pending];
		live = openPanelLiveCache(liveSource, openEngine, catalog, check);
		// Compaction may have taken over a live day. Verify its inventory without evicting packed files.
		archive = archive?.freshIndexes() ?? null;
		panels = null;
		renewLiveReadSession();
		const retired = keepUntilSettled(Promise.all(oldReads).then(() => serial(() => previous.keeper.release())));
		return { state: 'changed', retired };
	}
	function checkLive(): Promise<LiveRefresh> {
		return liveCheck ??= replaceLive().then((check) => {
			if (check.state === 'changed') {
				// A panel only updates its own answer. The next route refresh still has to publish this generation.
				unannouncedLiveChange = check.retired;
				void check.retired.catch((error: unknown) => kept?.warn(`[ledger] Previous live files could not be released (${String(error)})`));
			}
			return check;
		}).finally(() => { liveCheck = null; });
	}
	function recheckLedger(ledger: LedgerName): Promise<boolean> {
		const existing = panelChecks.get(ledger);
		if (existing !== undefined) return existing;
		function recheck(held: PageKeeper) {
			const entry = held.catalog.get(ledger);
			if (entry !== undefined) held.recheck(COMPACT_PERIODS.map((period) => indexPath(held.catalog, ledger, period)),
				`compact/${entry.prefix}/`);
		}
		const checking = Promise.resolve().then(async () => {
			if (hasLiveLedger(catalog, ledger) && (await checkLive()).state === 'unavailable') return false;
			recheck(keeper());
			if (archive !== null) recheck(archive);
			panels?.forgetLedger(ledger);
			return true;
		}).finally(() => { panelChecks.delete(ledger); });
		panelChecks.set(ledger, checking);
		return checking;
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
		packedThrough: () => keepUntilSettled(writeReader().packedThrough()),
		slice: (ledger, options) => keepUntilSettled(panelReader().slice(ledger, options)),
		tokenDeviations: (from, to, options) => keepUntilSettled(panelReader().tokenDeviations(from, to, options)),
		ledgerReach: (ledger) => keepUntilSettled(panelReader().reach(ledger)),
		ask: (options) => readAsk(compactKeeper(), options, liveKeeper()),
		askCost: (ledgers, from, to) => readAskCost(compactKeeper(), ledgers, from, to, false, liveKeeper()),
		askColumns: (ledgers, from, to, maxFetchBytes, maxFiles) => keepUntilSettled(readColumns(compactKeeper(), ledgers, from, to, maxFetchBytes, maxFiles, liveKeeper())),
		refreshPanelLive() {
			return routeLiveCheck ??= checkLive().then<LiveRefresh>((checked) => {
				if (checked.state === 'unavailable' || checked.state === 'disabled') return checked;
				const retired = unannouncedLiveChange;
				unannouncedLiveChange = null;
				return retired === null ? { state: 'unchanged' } : { state: 'changed', retired };
			}).finally(() => { routeLiveCheck = null; });
		},
		async recheckPanelInputs(ledgers) {
			return (await Promise.all(ledgers.map(recheckLedger))).every(Boolean);
		},
		async startAfresh() {
			closed = true;
			question.close();
			// A slice still holding bytes can register them after its HTTP read settles.
			await Promise.all(pending);
			return serial(async () => {
				if (engine !== null) await dropOwnedViews(await engine);
				await Promise.all([kept?.release(), compact?.release(), live?.keeper.release(), archive?.release()]);
				kept = null;
				compact = null;
				live = null;
				archive = null;
				archiveRegistry = null;
				panels = null;
				writes = null;
			});
		},
		pageHeldBytes: () => (kept?.heldBytes() ?? 0) + (compact?.heldBytes() ?? 0) + (live?.keeper.heldBytes() ?? 0) + (archive?.heldBytes() ?? 0)
	};
}

let configuredReader: LedgerReader | null = null;
function panelReader(): LedgerReader { return configuredReader ??= createLedgerReader(configuredCatalog); }
export function slice(ledger: LedgerName, options: SliceOptions): Promise<SliceResult> {
	return panelReader().slice(ledger, options);
}
export function compactWrites(request: CompactWriteRequest) { return panelReader().compactWrites(request); }
export function packedThrough() { return panelReader().packedThrough(); }
export function tokenDeviations(from: DateStamp, to: DateStamp, options: TokenDeviationOptions): Promise<SliceResult> {
	return panelReader().tokenDeviations(from, to, options);
}
export function ledgerReach(ledger: LedgerName): Promise<LedgerReach> {
	return panelReader().ledgerReach(ledger);
}
export function ask(options: AskOptions): Promise<AskResult> { return panelReader().ask(options); }
export function askCost(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp): Promise<SpanCost> { return panelReader().askCost(ledgers, from, to); }
export function askColumns(ledgers: readonly LedgerName[], from: DateStamp, to: DateStamp, maxFetchBytes: number, maxFiles: number): Promise<Column[]> { return panelReader().askColumns(ledgers, from, to, maxFetchBytes, maxFiles); }
export function refreshLiveTelemetry(): Promise<LiveRefresh> { return panelReader().refreshPanelLive(); }
export function recheckPanelInputs(ledgers: readonly LedgerName[]): Promise<boolean> {
	return panelReader().recheckPanelInputs(ledgers);
}
export async function startAfresh(): Promise<void> {
	const current = configuredReader;
	configuredReader = null;
	renewReadSession();
	await current?.startAfresh();
}
export function pageHeldBytes(): number { return configuredReader?.pageHeldBytes() ?? 0; }

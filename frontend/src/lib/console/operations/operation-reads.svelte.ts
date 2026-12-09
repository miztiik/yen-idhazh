/** Keep the independent Operations reads under one route status and retry, scoped to the active tab. */
import { onMount, untrack } from 'svelte';
import { COMPACT_PERIODS, type Period } from '../../data/compact-index';
import type { CompactWriteRequest, CompactWriteTrack } from '../../data/compact-file-writes';
import { compactWrites } from '../../data/ledger';
import { readSession } from '../../data/read-session';
import { partialCoverage } from '../../data/slice-shapes';
import type { QueryStanding } from '../query-state';
import {
	councilRunsQuery,
	gardenerWakeQuery,
	harvestCorpusRunsQuery,
	liveTelemetryRunsQuery,
	pagesPublicationsQuery
} from '../queries/operations';
import { heldSlice, rangeFor, retryAsks, routeReach, sliceOnce, type Range } from '../queries/window';
import type { Answer } from '../voices/record';
import { useTelemetryGeneration } from '../window-slot';
import type { OperationsTabId } from './tabs';

export interface OperationReading { answer: Answer; range: Range | null }
const pending: OperationReading = { answer: 'pending', range: null };
export type PackTracks = Partial<Record<Period, CompactWriteTrack>>;
interface PackReading {
	state: 'ok' | 'unreachable';
	track: CompactWriteTrack;
}
type ReportSlot = 'pages' | 'liveTelemetry' | 'council' | 'gardener' | 'corpus';
type ReportQuery =
	| typeof councilRunsQuery
	| typeof gardenerWakeQuery
	| typeof harvestCorpusRunsQuery
	| typeof pagesPublicationsQuery
	| typeof liveTelemetryRunsQuery;
const reportReaders = {
	[councilRunsQuery.name]: (range: Range) => sliceOnce(councilRunsQuery, range),
	[gardenerWakeQuery.name]: (range: Range) => sliceOnce(gardenerWakeQuery, range),
	[harvestCorpusRunsQuery.name]: (range: Range) => sliceOnce(harvestCorpusRunsQuery, range),
	[pagesPublicationsQuery.name]: (range: Range) => sliceOnce(pagesPublicationsQuery, range),
	[liveTelemetryRunsQuery.name]: (range: Range) => sliceOnce(liveTelemetryRunsQuery, range)
};

function needsRetry(answer: Answer): boolean {
	return answer !== 'pending' && (answer.state === 'unreachable' || ('coverage' in answer && partialCoverage(answer.coverage)));
}

function standingOf(answer: Answer): QueryStanding {
	return needsRetry(answer) ? { state: 'unreachable' } : answer;
}

export interface OperationReadOptions extends Omit<CompactWriteRequest, 'days'> {
	days: () => number;
	activeTab: () => OperationsTabId;
}

export function useOperationReads(request: OperationReadOptions) {
	let pages = $state.raw(pending);
	let liveTelemetry = $state.raw(pending);
	let council = $state.raw(pending);
	let gardener = $state.raw(pending);
	let corpus = $state.raw(pending);
	let corpusConfirmed = $state.raw(pending);
	let packs = $state.raw<Partial<Record<Period, PackReading>>>({});
	let retryingPacks = $state(false);
	let mounted = $state(false);
	const slotLoadedDays: Partial<Record<ReportSlot, number>> = {};
	const slotLoadedGen: Partial<Record<ReportSlot, number>> = {};
	let packLoadedDays: number | null = null;
	let lastPackGen = -1;
	let packTicket = 0;
	const reportTickets = new Map<string, number>();
	const telemetryGeneration = useTelemetryGeneration();
	const packedGeneration = useTelemetryGeneration(false);
	const tracks: PackTracks = $derived(Object.fromEntries(COMPACT_PERIODS.flatMap((period) => {
		const reading = packs[period];
		return reading ? [[period, reading.track] as const] : [];
	})));
	const writeAnswers = $derived(COMPACT_PERIODS.map((period): QueryStanding => packs[period] ?? 'pending'));
	const answers = $derived.by((): QueryStanding[] => {
		const tab = request.activeTab();
		if (tab === 'publication') return [standingOf(pages.answer), standingOf(liveTelemetry.answer)];
		if (tab === 'corpus') return [standingOf(corpus.answer)];
		if (tab === 'council') return [standingOf(council.answer)];
		return [standingOf(gardener.answer), ...writeAnswers];
	});
	const busy = $derived(answers.includes('pending'));

	function sameSpan(a: Range | null, b: Range): boolean {
		return a !== null && (a.readFrom ?? a.from) === (b.readFrom ?? b.from) && a.to === b.to;
	}

	function readReport(
		query: ReportQuery,
		days: number,
		publish: (next: OperationReading) => void,
		existing?: OperationReading
	) {
		const session = readSession(query.ledger);
		const ticket = (reportTickets.get(query.name) ?? 0) + 1;
		reportTickets.set(query.name, ticket);
		const current = () => mounted && session === readSession(query.ledger) && reportTickets.get(query.name) === ticket;
		if (existing === undefined || existing.answer === 'pending') publish(pending);
		async function read(): Promise<OperationReading | null> {
			const reach = await routeReach([query.ledger]);
			if (!current()) return null;
			const requestRange = rangeFor(query, days, reach, request.presets);
			if ('from' in requestRange) {
				if (existing !== undefined && existing.answer !== 'pending' && sameSpan(existing.range, requestRange)) {
					return { range: requestRange, answer: existing.answer };
				}
				const held = heldSlice(query, requestRange);
				if (held === null) publish(pending);
				return { range: requestRange, answer: held ?? await reportReaders[query.name](requestRange) };
			}
			return { range: null, answer: requestRange };
		}
		void read().then((reading) => {
			if (reading !== null && current()) publish(reading);
		}, (error: unknown) => {
			if (!current()) return;
			console.warn(`[operations] The ${query.ledger} record could not be read.`, error);
			publish({ range: null, answer: { state: 'unreachable' } });
		});
	}

	function readPacks(periods: readonly Period[], days: number, retry = false, preserveOther = false) {
		if (periods.length === 0 || (retry && retryingPacks)) return;
		const session = readSession();
		const ticket = ++packTicket;
		const current = () => mounted && session === readSession() && packTicket === ticket;
		retryingPacks = retry;
		if (!retry) {
			if (preserveOther) {
				const kept = { ...packs };
				for (const period of periods) delete kept[period];
				packs = kept;
			} else {
				packs = {};
			}
		}
		const packRequest: CompactWriteRequest = {
			days, presets: request.presets, maxFiles: request.maxFiles, maxBytes: request.maxBytes
		};
		const work = Promise.resolve().then(() => current() ? compactWrites(packRequest) : null);
		const settled = COMPACT_PERIODS.map((period) =>
			work.then((all) => all?.[period]).then((track) => {
				if (track !== undefined && current() && periods.includes(period)) {
					packs = { ...packs, [period]: { state: 'ok', track } };
				}
			}, (error: unknown) => {
				if (!current() || !periods.includes(period)) return;
				console.warn(`[operations] ${period} pack evidence could not be read.`, error);
				packs = { ...packs, [period]: {
					state: 'unreachable',
					track: {
						period, candidates: 0, writes: [], undated: 0, notPacked: [],
						spans: [], days, omitted: false,
						...packs[period]?.track,
						issues: [{ message: `The ${period} packs could not be read.`, retryable: true }]
					}
				} };
			})
		);
		if (retry) void Promise.all(settled).then(() => {
			if (current()) retryingPacks = false;
		});
	}

	const readPages = (days: number, reuse = false) => readReport(pagesPublicationsQuery, days, (next) => { pages = next; }, reuse ? pages : undefined);
	const readLiveTelemetry = (days: number, reuse = false) => readReport(liveTelemetryRunsQuery, days, (next) => { liveTelemetry = next; }, reuse ? liveTelemetry : undefined);
	const readCouncil = (days: number, reuse = false) => readReport(councilRunsQuery, days, (next) => { council = next; }, reuse ? council : undefined);
	const readGardener = (days: number, reuse = false) => readReport(gardenerWakeQuery, days, (next) => { gardener = next; }, reuse ? gardener : undefined);
	const readCorpus = (days: number, reuse = false) => readReport(harvestCorpusRunsQuery, days, (next) => {
		corpus = next;
		if (next.answer !== 'pending' && next.answer.state === 'ok' && 'rows' in next.answer) {
			const held = needsRetry(next.answer) && corpusConfirmed.answer !== 'pending' &&
				'rows' in corpusConfirmed.answer ? corpusConfirmed.answer.rows : [];
			const rows = new Map([...held, ...next.answer.rows].map((row) =>
				[`${row.date}/${row.run_id}/${row.attempt}`, row]));
			corpusConfirmed = { ...next, answer: { ...next.answer, rows: [...rows.values()].filter((row) =>
				next.range !== null && String(row.date) >= next.range.from && String(row.date) <= next.range.to) } };
		}
	}, reuse ? corpus : undefined);
	const slotReaders: Record<ReportSlot, (days: number, reuse?: boolean) => void> = {
		pages: readPages,
		liveTelemetry: readLiveTelemetry,
		council: readCouncil,
		gardener: readGardener,
		corpus: readCorpus
	};

	onMount(() => {
		mounted = true;
		return () => { mounted = false; };
	});
	$effect(() => {
		const gen = telemetryGeneration();
		const activeDays = request.days();
		const tab = request.activeTab();
		if (!mounted) return;
		const slots: readonly ReportSlot[] =
			tab === 'publication' ? ['pages', 'liveTelemetry']
				: tab === 'corpus' ? ['corpus']
					: tab === 'council' ? ['council']
						: ['gardener'];
		untrack(() => {
			for (const slot of slots) {
				const refreshed = slotLoadedGen[slot] !== gen;
				const loaded = slotLoadedDays[slot];
				if (!refreshed && loaded !== undefined && activeDays <= loaded) continue;
				slotLoadedGen[slot] = gen;
				slotLoadedDays[slot] = activeDays;
				slotReaders[slot](activeDays, !refreshed);
			}
		});
	});
	$effect(() => {
		const gen = packedGeneration();
		const activeDays = request.days();
		const tab = request.activeTab();
		if (!mounted || tab !== 'gardener') return;
		const refreshed = gen !== lastPackGen;
		if (!refreshed && packLoadedDays !== null && activeDays <= packLoadedDays) return;
		const widening = !refreshed && packLoadedDays !== null;
		lastPackGen = gen;
		packLoadedDays = activeDays;
		untrack(() => readPacks(widening ? ['daily'] : COMPACT_PERIODS, activeDays, false, widening));
	});

	return {
		get pages() { return pages; },
		get liveTelemetry() { return liveTelemetry; },
		get council() { return council; },
		get gardener() { return gardener; },
		get corpus() { return corpus; },
		get corpusConfirmed() { return corpusConfirmed; },
		get tracks() { return tracks; },
		get answers() { return answers; },
		get busy() { return busy; },
		get retryingPacks() { return retryingPacks; },
		retryPacks() {
			const days = packLoadedDays ?? request.days();
			readPacks(COMPACT_PERIODS.filter((period) => tracks[period]?.issues.some((issue) => issue.retryable)), days, true);
		},
		retry() {
			const tab = request.activeTab();
			const fallbackDays = request.days();
			if (tab === 'publication') {
				if (needsRetry(pages.answer)) {
					retryAsks([pagesPublicationsQuery]);
					readPages(slotLoadedDays.pages ?? fallbackDays);
				}
				if (needsRetry(liveTelemetry.answer)) {
					retryAsks([liveTelemetryRunsQuery]);
					readLiveTelemetry(slotLoadedDays.liveTelemetry ?? fallbackDays);
				}
			} else if (tab === 'corpus') {
				if (needsRetry(corpus.answer)) {
					retryAsks([harvestCorpusRunsQuery]);
					readCorpus(slotLoadedDays.corpus ?? fallbackDays);
				}
			} else if (tab === 'council') {
				if (needsRetry(council.answer)) {
					retryAsks([councilRunsQuery]);
					readCouncil(slotLoadedDays.council ?? fallbackDays);
				}
			} else {
				if (needsRetry(gardener.answer)) {
					retryAsks([gardenerWakeQuery]);
					readGardener(slotLoadedDays.gardener ?? fallbackDays);
				}
				readPacks(COMPACT_PERIODS.filter((period) => packs[period]?.state === 'unreachable'), packLoadedDays ?? fallbackDays, true);
			}
		}
	};
}

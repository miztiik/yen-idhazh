/** Keep the independent Operations reads under one route status and retry, scoped to the active tab. */
import { onMount, untrack } from 'svelte';
import { COARSE_PERIODS, type CoarsePeriod, type CompactWriteRequest, type CompactWriteTrack } from '../../data/compact-file-writes';
import { compactWrites, packedThrough } from '../../data/ledger';
import { readSession } from '../../data/read-session';
import { partialCoverage } from '../../data/slice-shapes';
import { panelReadQueries, providePanelControls } from '../panel-controls';
import type { QueryStanding } from '../query-state';
import { refreshPanelQueries } from '../refresh-panel-queries';
import {
	councilRunsQuery,
	gardenerWakeQuery,
	harvestCorpusRunsQuery,
	liveTelemetryRunsQuery,
	pagesPublicationsQuery
} from '../queries/operations';
import { thinkleRunsQuery } from '../queries/thinkle';
import { heldSlice, rangeFor, retryAsks, routeReach, sliceOnce, type Range } from '../queries/window';
import type { Answer } from '../voices/record';
import { useTelemetryGeneration } from '../window-slot';
import type { OperationsTabId } from './tabs';

export interface OperationReading { answer: Answer; range: Range | null }
const pending: OperationReading = { answer: 'pending', range: null };
export type PackTracks = Partial<Record<CoarsePeriod, CompactWriteTrack>>;
export type PackedThrough = 'pending' | 'unreachable' | Awaited<ReturnType<typeof packedThrough>>;
interface PackReading {
	state: 'ok' | 'unreachable';
	track: CompactWriteTrack;
}
type ReportSlot = 'pages' | 'liveTelemetry' | 'council' | 'gardener' | 'corpus' | 'thinkle';
type ReportQuery =
	| typeof councilRunsQuery
	| typeof gardenerWakeQuery
	| typeof harvestCorpusRunsQuery
	| typeof pagesPublicationsQuery
	| typeof liveTelemetryRunsQuery
	| typeof thinkleRunsQuery;
const reportReaders = {
	[councilRunsQuery.name]: (range: Range) => sliceOnce(councilRunsQuery, range),
	[gardenerWakeQuery.name]: (range: Range) => sliceOnce(gardenerWakeQuery, range),
	[harvestCorpusRunsQuery.name]: (range: Range) => sliceOnce(harvestCorpusRunsQuery, range),
	[pagesPublicationsQuery.name]: (range: Range) => sliceOnce(pagesPublicationsQuery, range),
	[liveTelemetryRunsQuery.name]: (range: Range) => sliceOnce(liveTelemetryRunsQuery, range),
	[thinkleRunsQuery.name]: (range: Range) => sliceOnce(thinkleRunsQuery, range)
};

function needsRetry(answer: Answer): boolean {
	return answer !== 'pending' && (answer.state === 'unreachable' || ('coverage' in answer && partialCoverage(answer.coverage)));
}

function standingOf(answer: Answer): QueryStanding {
	return needsRetry(answer) ? { state: 'unreachable' } : answer;
}

export interface OperationReadOptions extends CompactWriteRequest {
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
	let thinkle = $state.raw(pending);
	let packs = $state.raw<Partial<Record<CoarsePeriod, PackReading>>>({});
	let packing = $state.raw<PackedThrough>('pending');
	let retryingPacks = $state(false);
	let mounted = $state(false);
	const slotLoadedDays: Partial<Record<ReportSlot, number>> = {};
	const slotLoadedGen: Partial<Record<ReportSlot, number>> = {};
	let lastPackGen = -1;
	let packTicket = 0;
	let packingTicket = 0;
	let selectionEpoch = 0;
	const reportTickets = new Map<string, number>();
	const telemetryGeneration = useTelemetryGeneration();
	const packedGeneration = useTelemetryGeneration(false);
	const tracks: PackTracks = $derived(Object.fromEntries(COARSE_PERIODS.flatMap((period) => {
		const reading = packs[period];
		return reading ? [[period, reading.track] as const] : [];
	})));
	const writeAnswers = $derived(COARSE_PERIODS.map((period): QueryStanding => packs[period] ?? 'pending'));
	const answers = $derived.by((): QueryStanding[] => {
		const tab = request.activeTab();
		if (tab === 'publication') return [standingOf(pages.answer), standingOf(liveTelemetry.answer)];
		if (tab === 'corpus') return [standingOf(corpus.answer)];
		if (tab === 'council') return [standingOf(council.answer)];
		if (tab === 'thinkle') return [standingOf(thinkle.answer)];
		return [standingOf(gardener.answer), ...writeAnswers,
			packing === 'pending' ? 'pending' : { state: packing === 'unreachable' ? 'unreachable' : 'ok' }];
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
		const session = readSession();
		const generation = telemetryGeneration();
		const ticket = (reportTickets.get(query.name) ?? 0) + 1;
		reportTickets.set(query.name, ticket);
		const current = () => mounted && session === readSession() && generation === telemetryGeneration() &&
			reportTickets.get(query.name) === ticket;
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

	function readPacks(periods: readonly CoarsePeriod[], retry = false) {
		if (periods.length === 0 || (retry && retryingPacks)) return;
		const session = readSession();
		const ticket = ++packTicket;
		const current = () => mounted && session === readSession() && packTicket === ticket;
		retryingPacks = retry;
		if (!retry) packs = {};
		const widest = Math.max(...request.presets);
		const packRequest: CompactWriteRequest = {
			presets: request.presets, maxFiles: request.maxFiles, maxBytes: request.maxBytes
		};
		const work = Promise.resolve().then(() => current() ? compactWrites(packRequest) : null);
		const settled = COARSE_PERIODS.map((period) =>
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
						spans: [], days: widest, omitted: false,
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

	function readPacking() {
		const session = readSession();
		const ticket = ++packingTicket;
		const current = () => mounted && session === readSession() && packingTicket === ticket;
		packing = 'pending';
		void Promise.resolve().then(() => current() ? packedThrough() : null).then((ledgers) => {
			if (ledgers !== null && current()) packing = ledgers;
		}, (error: unknown) => {
			if (!current()) return;
			console.warn('[operations] The compact indexes could not be read.', error);
			packing = 'unreachable';
		});
	}

	const readPages = (days: number, reuse = false) => readReport(pagesPublicationsQuery, days, (next) => { pages = next; }, reuse ? pages : undefined);
	const readLiveTelemetry = (days: number, reuse = false) => readReport(liveTelemetryRunsQuery, days, (next) => { liveTelemetry = next; }, reuse ? liveTelemetry : undefined);
	const readCouncil = (days: number, reuse = false) => readReport(councilRunsQuery, days, (next) => { council = next; }, reuse ? council : undefined);
	const readGardener = (days: number, reuse = false) => readReport(gardenerWakeQuery, days, (next) => { gardener = next; }, reuse ? gardener : undefined);
	function publishCorpus(next: OperationReading) {
		corpus = next;
		if (next.answer !== 'pending' && next.answer.state === 'ok' && 'rows' in next.answer) {
			const held = needsRetry(next.answer) && corpusConfirmed.answer !== 'pending' &&
				'rows' in corpusConfirmed.answer ? corpusConfirmed.answer.rows : [];
			const rows = new Map([...held, ...next.answer.rows].map((row) =>
				[`${row.date}/${row.run_id}/${row.attempt}`, row]));
			corpusConfirmed = { ...next, answer: { ...next.answer, rows: [...rows.values()].filter((row) =>
				next.range !== null && String(row.date) >= next.range.from && String(row.date) <= next.range.to) } };
		}
	}
	const readCorpus = (days: number, reuse = false) => readReport(harvestCorpusRunsQuery, days, publishCorpus, reuse ? corpus : undefined);
	const readThinkle = (days: number, reuse = false) => readReport(thinkleRunsQuery, days, (next) => { thinkle = next; }, reuse ? thinkle : undefined);
	const slotReaders: Record<ReportSlot, (days: number, reuse?: boolean) => void> = {
		pages: readPages,
		liveTelemetry: readLiveTelemetry,
		council: readCouncil,
		gardener: readGardener,
		corpus: readCorpus,
		thinkle: readThinkle
	};
	const gardenerControls = { slot: 'gardener' as const, query: gardenerWakeQuery, read: () => gardener,
		publish: (next: OperationReading) => { gardener = next; } };
	const reportControls: Partial<Record<string, {
		slot: ReportSlot; query: ReportQuery; read(): OperationReading; publish(next: OperationReading): void
	}>> = {
		'pages-publication': { slot: 'pages', query: pagesPublicationsQuery, read: () => pages,
			publish: (next: OperationReading) => { pages = next; } },
		'live-telemetry': { slot: 'liveTelemetry', query: liveTelemetryRunsQuery, read: () => liveTelemetry,
			publish: (next: OperationReading) => { liveTelemetry = next; } },
		'council-runs': { slot: 'council', query: councilRunsQuery, read: () => council,
			publish: (next: OperationReading) => { council = next; } },
		'gardener-activity': gardenerControls,
		'ledger-storage': gardenerControls,
		'ledger-ranking': gardenerControls,
		'corpus-harvester': { slot: 'corpus', query: harvestCorpusRunsQuery, read: () => corpus, publish: publishCorpus },
		'thinkle-runs-by-day': { slot: 'thinkle', query: thinkleRunsQuery, read: () => thinkle,
			publish: (next: OperationReading) => { thinkle = next; } }
	};
	providePanelControls((id) => {
		if (!mounted || !Object.hasOwn(reportControls, id)) return undefined;
		const report = reportControls[id];
		if (report === undefined) return undefined;
		const { slot, query, read, publish } = report;
		const reading = read();
		if (reading.answer === 'pending') return undefined;
		return {
			queries: panelReadQueries([reading.answer]),
			refresh() {
				const tab = request.activeTab();
				const days = request.days();
				const epoch = selectionEpoch;
				const generation = telemetryGeneration();
				const ticket = reportTickets.get(query.name);
				let range = reading.range;
				return refreshPanelQueries({
					ledgers: [query.ledger],
					async plan() {
						if (range === null || slot === 'gardener') {
							const reach = await routeReach([query.ledger]);
							const planned = rangeFor(query, slotLoadedDays[slot] ?? days, reach, request.presets);
							if ('from' in planned) range = planned;
							else if (planned.state === 'quiet') return 'unchanged';
							else return [];
						}
						return range === null ? [] : [{ id: slot, query, range, displayed: reading.answer }];
					}
				}, () => mounted && epoch === selectionEpoch && tab === request.activeTab() && days === request.days() &&
					generation === telemetryGeneration() && ticket === reportTickets.get(query.name) && read() === reading,
				(next) => {
					const answer = next.get(slot);
					if (answer === undefined || range === null) return false;
					publish({ answer, range });
				});
			}
		};
	});

	onMount(() => {
		mounted = true;
		return () => { mounted = false; };
	});
	$effect(() => {
		const gen = telemetryGeneration();
		const activeDays = request.days();
		const tab = request.activeTab();
		if (!mounted) return;
		selectionEpoch += 1;
		const slots: readonly ReportSlot[] =
			tab === 'publication' ? ['pages', 'liveTelemetry']
				: tab === 'corpus' ? ['corpus']
					: tab === 'council' ? ['council']
						: tab === 'thinkle' ? ['thinkle']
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
		const tab = request.activeTab();
		if (!mounted || tab !== 'gardener' || gen === lastPackGen) return;
		lastPackGen = gen;
		untrack(() => {
			readPacks(COARSE_PERIODS);
			readPacking();
		});
	});

	return {
		get pages() { return pages; },
		get liveTelemetry() { return liveTelemetry; },
		get council() { return council; },
		get gardener() { return gardener; },
		get corpus() { return corpus; },
		get corpusConfirmed() { return corpusConfirmed; },
		get thinkle() { return thinkle; },
		get tracks() { return tracks; },
		get packing() { return packing; },
		get answers() { return answers; },
		get busy() { return busy; },
		get retryingPacks() { return retryingPacks; },
		retryPacks() {
			readPacks(COARSE_PERIODS.filter((period) => tracks[period]?.issues.some((issue) => issue.retryable)), true);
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
			} else if (tab === 'thinkle') {
				if (needsRetry(thinkle.answer)) {
					retryAsks([thinkleRunsQuery]);
					readThinkle(slotLoadedDays.thinkle ?? fallbackDays);
				}
			} else {
				if (needsRetry(gardener.answer)) {
					retryAsks([gardenerWakeQuery]);
					readGardener(slotLoadedDays.gardener ?? fallbackDays);
				}
				readPacks(COARSE_PERIODS.filter((period) => packs[period]?.state === 'unreachable'), true);
				if (packing === 'unreachable') readPacking();
			}
		}
	};
}

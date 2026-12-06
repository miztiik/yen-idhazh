/** Keep the independent Operations reads under one route status and retry. */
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

export interface OperationReading { answer: Answer; range: Range | null }
const pending: OperationReading = { answer: 'pending', range: null };
export type PackTracks = Partial<Record<Period, CompactWriteTrack>>;
interface PackReading {
	state: 'ok' | 'unreachable';
	track: CompactWriteTrack;
}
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

export function useOperationReads(request: CompactWriteRequest) {
	let pages = $state.raw(pending);
	let liveTelemetry = $state.raw(pending);
	let council = $state.raw(pending);
	let gardener = $state.raw(pending);
	let corpus = $state.raw(pending);
	let corpusConfirmed = $state.raw(pending);
	let packs = $state.raw<Partial<Record<Period, PackReading>>>({});
	let retryingPacks = $state(false);
	let mounted = $state(false);
	const telemetryGeneration = useTelemetryGeneration();
	const packedGeneration = useTelemetryGeneration(false);
	const tracks: PackTracks = $derived(Object.fromEntries(COMPACT_PERIODS.flatMap((period) => {
		const reading = packs[period];
		return reading ? [[period, reading.track] as const] : [];
	})));
	const writeAnswers = $derived(COMPACT_PERIODS.map((period): QueryStanding => packs[period] ?? 'pending'));
	const answers = $derived([
		...[pages.answer, liveTelemetry.answer, council.answer, gardener.answer, corpus.answer].map((answer): QueryStanding =>
			needsRetry(answer) ? { state: 'unreachable' } : answer),
		...writeAnswers
	]);
	const busy = $derived(answers.includes('pending'));

	function readReport(query: ReportQuery, publish: (next: OperationReading) => void) {
		const session = readSession(query.ledger);
		publish(pending);
		async function read(): Promise<OperationReading | null> {
			const reach = await routeReach([query.ledger]);
			if (!mounted || session !== readSession(query.ledger)) return null;
			const requestRange = rangeFor(query, request.days, reach, request.presets);
			if ('from' in requestRange) {
				const held = heldSlice(query, requestRange);
				return { range: requestRange, answer: held ?? await reportReaders[query.name](requestRange) };
			}
			return { range: null, answer: requestRange };
		}
		void read().then((reading) => {
			if (reading !== null && mounted && session === readSession(query.ledger)) publish(reading);
		}, (error: unknown) => {
			if (!mounted || session !== readSession(query.ledger)) return;
			console.warn(`[operations] The ${query.ledger} record could not be read.`, error);
			publish({ range: null, answer: { state: 'unreachable' } });
		});
	}

	function readPacks(periods: readonly Period[], retry = false) {
		if (periods.length === 0 || (retry && retryingPacks)) return;
		const session = readSession();
		retryingPacks = retry;
		if (!retry) packs = {};
		const work = Promise.resolve().then(() => mounted && session === readSession() ? compactWrites(request) : null);
		const settled = COMPACT_PERIODS.map((period) =>
			work.then((all) => all?.[period]).then((track) => {
				if (track !== undefined && mounted && session === readSession() && periods.includes(period)) {
					packs = { ...packs, [period]: { state: 'ok', track } };
				}
			}, (error: unknown) => {
				if (!mounted || session !== readSession() || !periods.includes(period)) return;
				console.warn(`[operations] ${period} pack evidence could not be read.`, error);
				packs = { ...packs, [period]: {
					state: 'unreachable',
					track: {
						period, candidates: 0, writes: [], undated: 0, notPacked: [],
						spans: [], days: request.days, omitted: false,
						...packs[period]?.track,
						issues: [{ message: `The ${period} packs could not be read.`, retryable: true }]
					}
				} };
			})
		);
		if (retry) void Promise.all(settled).then(() => {
			if (mounted && session === readSession()) retryingPacks = false;
		});
	}

	const readPages = () => readReport(pagesPublicationsQuery, (next) => { pages = next; });
	const readLiveTelemetry = () => readReport(liveTelemetryRunsQuery, (next) => { liveTelemetry = next; });
	const readCouncil = () => readReport(councilRunsQuery, (next) => { council = next; });
	const readGardener = () => readReport(gardenerWakeQuery, (next) => { gardener = next; });
	const readCorpus = () => readReport(harvestCorpusRunsQuery, (next) => {
		corpus = next;
		if (next.answer !== 'pending' && next.answer.state === 'ok' && 'rows' in next.answer) {
			const held = needsRetry(next.answer) && corpusConfirmed.answer !== 'pending' &&
				'rows' in corpusConfirmed.answer ? corpusConfirmed.answer.rows : [];
			const rows = new Map([...held, ...next.answer.rows].map((row) =>
				[`${row.date}/${row.run_id}/${row.attempt}`, row]));
			corpusConfirmed = { ...next, answer: { ...next.answer, rows: [...rows.values()].filter((row) =>
				next.range !== null && String(row.date) >= next.range.from && String(row.date) <= next.range.to) } };
		}
	});
	onMount(() => {
		mounted = true;
		return () => { mounted = false; };
	});
	$effect(() => {
		telemetryGeneration();
		if (!mounted) return;
		untrack(() => {
			readPages();
			readLiveTelemetry();
			readCouncil();
			readGardener();
			readCorpus();
		});
	});
	$effect(() => {
		packedGeneration();
		if (mounted) untrack(() => readPacks(COMPACT_PERIODS));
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
			readPacks(COMPACT_PERIODS.filter((period) => tracks[period]?.issues.some((issue) => issue.retryable)), true);
		},
		retry() {
			if (needsRetry(pages.answer)) {
				retryAsks([pagesPublicationsQuery]);
				readPages();
			}
			if (needsRetry(liveTelemetry.answer)) {
				retryAsks([liveTelemetryRunsQuery]);
				readLiveTelemetry();
			}
			if (needsRetry(council.answer)) {
				retryAsks([councilRunsQuery]);
				readCouncil();
			}
			if (needsRetry(gardener.answer)) {
				retryAsks([gardenerWakeQuery]);
				readGardener();
			}
			if (needsRetry(corpus.answer)) {
				retryAsks([harvestCorpusRunsQuery]);
				readCorpus();
			}
			readPacks(COMPACT_PERIODS.filter((period) => packs[period]?.state === 'unreachable'), true);
		}
	};
}

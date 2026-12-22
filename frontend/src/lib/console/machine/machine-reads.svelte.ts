/** Settle one Hardware tab's bounded reads and ignore work from an older tab, UTC window or refresh. */
import { onMount, untrack } from 'svelte';
import { coalesceLedgerQueries } from '../coalesce-ledger-queries';
import { retryAsks, routeReach, type PanelQuery, type Range } from '../queries/window';
import { tokenDeviationsOnce, type TokenHistory } from '../queries/token-deviations';
import { panelSourceNotes } from '../source-notes';
import { useTelemetryGeneration } from '../window-slot';
import { evidenceOf, type Answer } from '../voices/record';
import { readSession } from '../../data/read-session';
import type { SliceResult } from '../../data/slice-shapes';
import type { TokenDeviationOptions } from '../../data/token-deviation-query';
import { machineReadPlan } from './machine-read-plan';
import { matchingHardwareRange } from './query-groups';
import { PANEL_QUERIES } from './records';
import { hardwareReadingFault, settleHardwareReading, type RetainedReading } from './retained-reading';
import type { MachineTabId } from './tabs';

interface MachineReadOptions {
	tab(): MachineTabId;
	window(): Range | null;
	widest(): Range | null;
	tokenOptions(): TokenDeviationOptions;
}

const failed = { state: 'unreachable' } as const;
type History = { result: TokenHistory; range: Range | null };
const historyFault = ({ result }: History) =>
	result.state === 'missing' || result.state === 'unreachable' || result.incomplete;

export function useMachineReads(request: MachineReadOptions) {
	let mounted = $state(false);
	let retryRequest = $state(0);
	let settled = $state.raw<Readonly<Partial<Record<string, RetainedReading<Answer>>>>>({});
	let tokenHistory = $state.raw<RetainedReading<History> | undefined>(undefined);
	let busy = $state(false);
	let epoch = 0, priorGeneration = -1, priorRetry = 0;
	let priorView = '';
	const generation = useTelemetryGeneration();
	const asks = $derived.by(() => {
		const span = request.window(), widest = request.widest();
		return span === null || widest === null ? [] : machineReadPlan(request.tab(), span, widest);
	});
	const byName = $derived(new Map(asks.map((ask) => [ask.id, ask])));
	const answer = (query: PanelQuery): Answer => settled[query.name]?.displayed ?? 'pending';
	const lastHistory = $derived(tokenHistory?.failedAttempt ?? tokenHistory?.displayed);
	const historyStanding = $derived(lastHistory === undefined ? 'pending' as const : historyFault(lastHistory)
		? { state: lastHistory.result.state === 'missing' ? 'missing' as const : 'unreachable' as const } : lastHistory.result);
	const standing = $derived(asks.length === 0 ? ['pending' as const] : asks.map((ask) => {
		const found = settled[ask.id]?.failedAttempt ?? answer(ask.query);
		return found !== 'pending' && found.state !== 'missing' && hardwareReadingFault(found) ? failed : found;
	}));
	const answers = $derived(request.tab() === 'model-performance' ? [...standing, historyStanding] : standing);
	const sourceNotes = $derived(asks.flatMap(({ query, range }) => panelSourceNotes(query.ledger, answer(query), range))
		.concat(request.tab() === 'model-performance' ? tokenHistory?.displayed.result.sourceNotes ?? [] : []));
	const stale = $derived(asks.some(({ id }) => settled[id]?.failedAttempt != null) ||
		(request.tab() === 'model-performance' && tokenHistory?.failedAttempt != null));

	onMount(() => {
		mounted = true;
		return () => { mounted = false; epoch++; };
	});

	$effect(() => {
		const tab = request.tab(), span = request.window(), widest = request.widest(), active = asks;
		const refresh = generation(), retry = retryRequest;
		const options = tab === 'model-performance' ? request.tokenOptions() : null;
		if (!mounted || span === null || widest === null) return;
		const ticket = ++epoch;
		const view = `${tab}:${span.from}:${span.to}:${widest.from}:${widest.to}`;
		const sameView = priorView === view;
		const retryOnly = sameView && refresh === priorGeneration && retry !== priorRetry;
		priorView = view;
		priorGeneration = refresh;
		priorRetry = retry;
		const held = untrack(() => settled);
		const heldHistory = untrack(() => tokenHistory);
		if (!sameView) {
			settled = {};
			tokenHistory = undefined;
		}
		const selected = retryOnly ? active.filter(({ id }) => {
			const prior = held[id];
			return prior === undefined || prior.failedAttempt !== null || hardwareReadingFault(prior.displayed);
		}) : active;
		const readHistory = options !== null && (!retryOnly || heldHistory === undefined ||
			heldHistory.failedAttempt !== null || historyFault(heldHistory.displayed));
		busy = selected.length > 0 || readHistory;
		if (retryOnly) retryAsks(selected.map((ask) => ask.query));
		const current = () => mounted && ticket === epoch && request.tab() === tab && request.window() === span &&
			request.widest() === widest && generation() === refresh;
		const sessions = new Map(selected.map((ask) => [ask.query.ledger, readSession(ask.query.ledger)]));
		const publish = (id: string, result: Answer) => {
			settled = { ...settled, [id]: settleHardwareReading(sameView ? held[id] : undefined, result, hardwareReadingFault) };
		};
		const publishHistory = (result: History) => {
			tokenHistory = settleHardwareReading(sameView ? heldHistory : undefined, result, historyFault);
		};
		const failedHistory = { result: { ...failed, readings: [], incomplete: false }, range: null };
		const read = async () => {
			const batch = coalesceLedgerQueries(selected);
			const reads = selected.map(async ({ id, query }) => {
				const owns = () => current() && sessions.get(query.ledger) === readSession(query.ledger);
				try {
					const input = batch.get(id);
					if (input === undefined) throw new Error('The Hardware read was not queued.');
					const result: SliceResult = input.held ?? await input.promise;
					if (owns()) publish(id, result);
				} catch (error) {
					if (!owns()) return;
					console.warn(`[machine] The ${query.name} record could not be read.`, error);
					publish(id, failed);
				}
			});
			if (readHistory && options !== null) {
				const session = readSession('item-health');
				const owns = () => current() && session === readSession('item-health');
				const earlier = async (): Promise<History | null> => {
					const found = await routeReach(['item-health']);
					if (!owns()) return null;
					const range = matchingHardwareRange(widest, found.ledgers['item-health'] ?? failed);
					if ('state' in range) return { result: { state: range.state, readings: [], incomplete: false }, range: null };
					return { result: await tokenDeviationsOnce(range, options), range };
				};
				reads.push(earlier().then((result) => {
					if (result !== null && owns()) publishHistory(result);
				}, (error: unknown) => {
					if (!owns()) return;
					console.warn('[machine] Earlier token history did not arrive.', error);
					publishHistory(failedHistory);
				}));
			}
			await Promise.all(reads);
		};
		void read().then(() => { if (current()) busy = false; }, (error: unknown) => {
			if (!current()) return;
			console.warn('[machine] The active Hardware reads could not start.', error);
			for (const { id } of selected) publish(id, failed);
			if (readHistory) publishHistory(failedHistory);
			busy = false;
		});
	});

	return {
		answer,
		get busy() { return busy; },
		get answers() { return answers; },
		get sourceNotes() { return sourceNotes; },
		get stale() { return stale; },
		get history() { return tokenHistory?.displayed.result ?? null; },
		get historyRange() { return tokenHistory?.displayed.range ?? null; },
		retry() { retryRequest++; },
		notes(panelId: string) {
			const records = (PANEL_QUERIES[panelId] ?? []).flatMap((query) => {
				const range = byName.get(query.name)?.range ?? null;
				const latest = settled[query.name]?.failedAttempt;
				const notes = evidenceOf(answer(query), range);
				if (latest != null) {
					notes.push(`Could not refresh ${query.ledger}; showing the last verified reading.`, ...evidenceOf(latest, range));
				}
				return notes;
			});
			if (panelId === 'read-against-written') {
				records.push(...(tokenHistory?.displayed.result.gaps ?? []));
				if (tokenHistory?.failedAttempt != null) {
					records.push('Could not refresh earlier token history; showing the last verified assessment.',
						...(tokenHistory.failedAttempt.result.gaps ?? []));
				}
			}
			return [...new Set(records)];
		}
	};
}

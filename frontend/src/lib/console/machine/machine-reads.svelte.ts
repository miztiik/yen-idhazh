/** Settle one Hardware tab's bounded reads and ignore work from an older tab, UTC window or refresh. */
import { onMount, untrack } from 'svelte';
import { coalesceLedgerQueries } from '../coalesce-ledger-queries';
import { retryAsks, routeReach, type PanelQuery, type Range } from '../queries/window';
import { tokenDeviationsOnce, type TokenHistory } from '../queries/token-deviations';
import { panelSourceNotes } from '../source-notes';
import { useTelemetryGeneration } from '../window-slot';
import { evidenceOf, type Answer } from '../voices/record';
import { readSession } from '../../data/read-session';
import { partialCoverage, type SliceResult } from '../../data/slice-shapes';
import type { TokenDeviationOptions } from '../../data/token-deviation-query';
import { machineReadPlan } from './machine-read-plan';
import { matchingHardwareRange } from './query-groups';
import { PANEL_QUERIES } from './records';
import type { MachineTabId } from './tabs';

interface MachineReadOptions {
	tab(): MachineTabId;
	window(): Range | null;
	widest(): Range | null;
	tokenOptions(): TokenDeviationOptions;
}

const failed = { state: 'unreachable' } as const;
const isFault = (answer: Answer): boolean => answer !== 'pending' && (
	answer.state === 'missing' || answer.state === 'unreachable' || ('coverage' in answer && partialCoverage(answer.coverage)) ||
	('lostDays' in answer && (answer.lostDays.length > 0 || Object.keys(answer.setAside).length > 0))
);
const complete = (answer: Answer): boolean => answer !== 'pending' && !isFault(answer);
const historyFault = (history: TokenHistory | null) => history === null || (
	history.state === 'missing' || history.state === 'unreachable' || history.incomplete
);

export function useMachineReads(request: MachineReadOptions) {
	let mounted = $state(false);
	let retryRequest = $state(0);
	let settled = $state.raw<Readonly<Partial<Record<string, Answer>>>>({});
	let tokenHistory = $state.raw<TokenHistory | null>(null);
	let historyRange = $state.raw<Range | null>(null);
	let busy = $state(false);
	let epoch = 0, priorGeneration = -1, priorRetry = 0;
	let priorView = '';
	const generation = useTelemetryGeneration();
	const asks = $derived.by(() => {
		const span = request.window(), widest = request.widest();
		return span === null || widest === null ? [] : machineReadPlan(request.tab(), span, widest);
	});
	const byName = $derived(new Map(asks.map((ask) => [ask.id, ask])));
	const answer = (query: PanelQuery): Answer => settled[query.name] ?? 'pending';
	const historyStanding = $derived(tokenHistory === null ? 'pending' as const : historyFault(tokenHistory)
		? { state: tokenHistory.state === 'missing' ? 'missing' as const : 'unreachable' as const } : tokenHistory);
	const standing = $derived(asks.length === 0 ? ['pending' as const] : asks.map((ask) => {
		const found = answer(ask.query);
		return found !== 'pending' && found.state === 'ok' && isFault(found) ? failed : found;
	}));
	const answers = $derived(request.tab() === 'model-performance' ? [...standing, historyStanding] : standing);
	const sourceNotes = $derived(asks.flatMap(({ query, range }) => panelSourceNotes(query.ledger, answer(query), range))
		.concat(tokenHistory?.sourceNotes ?? []));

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
			tokenHistory = null;
		}
		if (!sameView) historyRange = null;
		const selected = retryOnly ? active.filter((ask) => !complete(held[ask.id] ?? 'pending')) : active;
		const readHistory = options !== null && (!retryOnly || historyFault(heldHistory));
		busy = selected.length > 0 || readHistory;
		if (retryOnly) retryAsks(selected.map((ask) => ask.query));
		const current = () => mounted && ticket === epoch && request.tab() === tab && request.window() === span &&
			request.widest() === widest && generation() === refresh;
		const sessions = new Map(selected.map((ask) => [ask.query.ledger, readSession(ask.query.ledger)]));
		const publish = (id: string, result: Answer) => {
			if (sameView && complete(held[id] ?? 'pending') && isFault(result)) return;
			settled = { ...settled, [id]: result };
		};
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
				const earlier = async (): Promise<TokenHistory | null> => {
					const found = await routeReach(['item-health']);
					if (!owns()) return null;
					const range = matchingHardwareRange(widest, found.ledgers['item-health'] ?? failed);
					if ('state' in range) return { state: range.state, readings: [], incomplete: false };
					const result = await tokenDeviationsOnce(range, options);
					if (owns() && (!sameView || historyFault(heldHistory) || !historyFault(result))) historyRange = range;
					return result;
				};
				reads.push(earlier().then((result) => {
					if (result === null) return;
					if (owns() && (!sameView || historyFault(heldHistory) || !historyFault(result))) tokenHistory = result;
				}, (error: unknown) => {
					if (!owns()) return;
					console.warn('[machine] Earlier token history did not arrive.', error);
					if (!sameView || historyFault(heldHistory)) tokenHistory = { ...failed, readings: [], incomplete: false };
				}));
			}
			await Promise.all(reads);
		};
		void read().then(() => { if (current()) busy = false; }, (error: unknown) => {
			if (!current()) return;
			console.warn('[machine] The active Hardware reads could not start.', error);
			for (const { id } of selected) publish(id, failed);
			if (readHistory && (!sameView || historyFault(heldHistory))) tokenHistory = { ...failed, readings: [], incomplete: false };
			busy = false;
		});
	});

	return {
		answer,
		get busy() { return busy; },
		get answers() { return answers; },
		get sourceNotes() { return sourceNotes; },
		get history() { return tokenHistory; },
		get historyRange() { return historyRange; },
		retry() { retryRequest++; },
		notes(panelId: string) {
			const records = (PANEL_QUERIES[panelId] ?? []).flatMap((query) =>
				evidenceOf(answer(query), byName.get(query.name)?.range ?? null));
			if (panelId === 'read-against-written') records.push(...(tokenHistory?.gaps ?? []));
			return [...new Set(records)];
		}
	};
}

/** Settle one Hardware tab's bounded reads and ignore work from an older tab, UTC window or refresh. */
import { onMount, untrack } from 'svelte';
import { coalesceLedgerQueries } from '../coalesce-ledger-queries';
import { panelReadQueries, type PanelControls } from '../panel-controls';
import { refreshPanelQueries } from '../refresh-panel-queries';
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
const failedHistory: TokenHistory = { ...failed, readings: [], incomplete: false };
const historyFault = ({ state, incomplete }: TokenHistory) =>
	state === 'missing' || state === 'unreachable' || incomplete;

/** Assess the fixed token history as far back as the item record reaches; null once nothing owns it. */
async function readTokenHistory(
	widest: Range, options: TokenDeviationOptions, owns: () => boolean, fresh = false
): Promise<TokenHistory | null> {
	const found = await routeReach(['item-health']);
	if (!owns()) return null;
	const range = matchingHardwareRange(widest, found.ledgers['item-health'] ?? failed);
	if ('state' in range) return { state: range.state, readings: [], incomplete: false };
	return tokenDeviationsOnce(range, options, fresh);
}

export function useMachineReads(request: MachineReadOptions) {
	let mounted = $state(false);
	let retryRequest = $state(0);
	let settled = $state.raw<Readonly<Partial<Record<string, RetainedReading<Answer>>>>>({});
	let tokenHistory = $state.raw<RetainedReading<TokenHistory> | undefined>(undefined);
	let unavailablePanels = $state.raw<ReadonlySet<string>>(new Set());
	let plotting = $state(false), checking = $state(false);
	// Only the newest token-warning read may publish.
	let epoch = 0, historyTurn = 0, priorGeneration = -1, priorRetry = 0;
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
		? { state: lastHistory.state === 'missing' ? 'missing' as const : 'unreachable' as const } : lastHistory);
	const standing = $derived(asks.length === 0 ? ['pending' as const] : asks.map((ask) => {
		const found = settled[ask.id]?.failedAttempt ?? answer(ask.query);
		return found !== 'pending' && found.state !== 'missing' && hardwareReadingFault(found) ? failed : found;
	}));
	const answers = $derived(request.tab() === 'model-performance' ? [...standing, historyStanding] : standing);
	const sourceNotes = $derived(asks.flatMap(({ query, range }) => panelSourceNotes(query.ledger, answer(query), range))
		.concat(request.tab() === 'model-performance' ? tokenHistory?.displayed.sourceNotes ?? [] : []));
	const stale = $derived(asks.some(({ id }) => settled[id]?.failedAttempt != null) ||
		(request.tab() === 'model-performance' && tokenHistory?.failedAttempt != null) || unavailablePanels.size > 0);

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
		const priorUnavailable = untrack(() => unavailablePanels);
		if (!sameView) {
			settled = {};
			tokenHistory = undefined;
			unavailablePanels = new Set();
		}
		const failedNames = new Set([...priorUnavailable].flatMap((panel) =>
			(PANEL_QUERIES[panel] ?? []).map((query) => query.name)));
		const selected = retryOnly ? active.filter(({ id }) => {
			const prior = held[id];
			return failedNames.has(id) || prior === undefined || prior.failedAttempt !== null || hardwareReadingFault(prior.displayed);
		}) : active;
		const readHistory = options !== null && (!retryOnly || heldHistory === undefined ||
			heldHistory.failedAttempt !== null || historyFault(heldHistory.displayed));
		plotting = selected.length > 0;
		checking = readHistory;
		if (retryOnly) retryAsks(selected.map((ask) => ask.query));
		const current = () => mounted && ticket === epoch && request.tab() === tab && request.window() === span &&
			request.widest() === widest && generation() === refresh;
		const sessions = new Map(selected.map((ask) => [ask.query.ledger, readSession(ask.query.ledger)]));
		const recovered = new Set<string>();
		const publish = (id: string, result: Answer) => {
			if (!hardwareReadingFault(result)) recovered.add(id);
			settled = { ...settled, [id]: settleHardwareReading(sameView ? held[id] : undefined, result, hardwareReadingFault) };
		};
		const publishHistory = (result: TokenHistory) => {
			tokenHistory = settleHardwareReading(sameView ? heldHistory : undefined, result, historyFault);
		};
		const read = async () => {
			if (!current()) return;
			const batch = coalesceLedgerQueries(selected);
			const historySession = readSession('item-health');
			await Promise.all(selected.map(async ({ id, query }) => {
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
			}));
			if (!current()) return;
			if (sameView) unavailablePanels = new Set([...priorUnavailable].filter((panel) =>
				!(PANEL_QUERIES[panel] ?? []).every((query) => recovered.has(query.name))));
			plotting = false;
			// The token warnings read the whole item record, so they follow the plotted values and hold nothing back.
			if (!readHistory || options === null || historySession !== readSession('item-health')) return;
			const turn = ++historyTurn;
			const owns = () => current() && turn === historyTurn && historySession === readSession('item-health');
			await readTokenHistory(widest, options, owns).then((result) => {
				if (result !== null && owns()) publishHistory(result);
			}, (error: unknown) => {
				if (!owns()) return;
				console.warn('[machine] Earlier token history did not arrive.', error);
				publishHistory(failedHistory);
			});
		};
		// Held slices can finish synchronously. Publish them outside this tracking effect.
		void Promise.resolve().then(read).then(() => {
			if (current()) checking = false;
		}, (error: unknown) => {
			if (!current()) return;
			console.warn('[machine] The active Hardware reads could not start.', error);
			for (const { id } of selected) publish(id, failed);
			if (readHistory) publishHistory(failedHistory);
			plotting = checking = false;
		});
	});

	function controls(panelId: string): PanelControls | undefined {
		const displayRange = request.window();
		if (displayRange === null) return undefined;
		const panelAsks = (PANEL_QUERIES[panelId] ?? []).flatMap((query) => byName.get(query.name) ?? []);
		if (panelAsks.length === 0) return undefined;
		const queries = panelReadQueries(panelAsks.map(({ query }) => answer(query)), panelAsks.map(() => displayRange));
		if (plotting || panelAsks.some(({ id }) => settled[id] === undefined)) return { queries };
		return {
			queries,
			refresh: () => {
				const ticket = epoch, tab = request.tab(), span = request.window(), widest = request.widest();
				const fresh = generation();
				const session = readSession();
				const owned = new Map(panelAsks.map(({ id }) => [id, settled[id]]));
				const inView = () => mounted && ticket === epoch && tab === request.tab() &&
					span === request.window() && widest === request.widest() && fresh === generation() && session === readSession();
				const stillCurrent = () => inView() && [...owned].every(([id, reading]) => settled[id] === reading);
				return refreshPanelQueries(panelAsks.map((ask) => ({
					...ask, displayed: owned.get(ask.id)?.displayed
				})), stillCurrent, (complete) => {
					if (!stillCurrent()) return false;
					if ([...complete.values()].some(hardwareReadingFault)) return false;
					const next = { ...settled };
					for (const [id, result] of complete) {
						next[id] = settleHardwareReading(owned.get(id), result, hardwareReadingFault);
					}
					settled = next;
					unavailablePanels = new Set([...unavailablePanels].filter((id) => id !== panelId &&
						!(PANEL_QUERIES[id] ?? []).every((query) => complete.has(query.name))));
				}).then(async (outcome) => {
					if (outcome === 'unavailable' && stillCurrent()) {
						unavailablePanels = new Set([...unavailablePanels, panelId]);
					}
					// The token warnings come from a second read of the item record, outside the plotted values.
					if (panelId !== 'read-against-written' || outcome !== 'refreshed' || widest === null) return outcome;
					const turn = ++historyTurn;
					const history = await readTokenHistory(widest, request.tokenOptions(), inView, true).catch((error: unknown) => {
						console.warn('[machine] Earlier token history could not be reread.', error);
						return failedHistory;
					});
					if (history === null || !inView() || turn !== historyTurn) return 'superseded';
					tokenHistory = settleHardwareReading(tokenHistory, history, historyFault);
					return historyFault(history) ? 'unavailable' : outcome;
				});
			}
		};
	}

	return {
		answer,
		controls,
		get busy() { return plotting || checking; },
		get answers() { return answers; },
		get sourceNotes() { return sourceNotes; },
		get stale() { return stale; },
		get history() { return tokenHistory?.displayed ?? null; },
		retry() { retryRequest++; },
		notes(panelId: string) {
			const records = (PANEL_QUERIES[panelId] ?? []).flatMap((query) => {
				const range = byName.get(query.name)?.range ?? null;
				const latest = settled[query.name]?.failedAttempt;
				// A lost day is permanent: the chart shows its gap, so no list of dates sits under it.
				const notes = evidenceOf(answer(query), range, { listLost: false });
				if (latest != null) {
					notes.push(`Could not refresh ${query.ledger}; showing the last verified reading.`,
						...evidenceOf(latest, range, { listLost: false }));
				}
				return notes;
			});
			if (unavailablePanels.has(panelId)) records.push('This panel could not refresh. Its prior reading is unchanged.');
			if (panelId === 'read-against-written') {
				records.push(...(tokenHistory?.displayed.gaps ?? []));
				if (tokenHistory?.failedAttempt != null) {
					records.push('Could not refresh earlier token history; showing the last verified assessment.',
						...(tokenHistory.failedAttempt.gaps ?? []));
				}
			}
			return [...new Set(records)];
		}
	};
}

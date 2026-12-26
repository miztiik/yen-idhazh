/** Read one declared query for the window on display, once the route reveals its panels. */
import { onMount, untrack } from 'svelte';
import { readSession } from '../data/read-session';
import { coalesceLedgerQueries } from './coalesce-ledger-queries';
import { panelReadQueries, providePanelControls } from './panel-controls';
import { rangeFor, retryAsks, routeReach, type PanelQuery, type Range, type RouteReach } from './queries/window';
import { refreshPanelQueries } from './refresh-panel-queries';
import { consoleKnobs } from './route-console';
import { panelSourceNotes } from './source-notes';
import type { Answer } from './voices/record';
import { useTelemetryGeneration, useWindowChoice } from './window-slot';

/** Call during component setup; it also answers Query and Refresh for the panels named. */
export function usePanelRead(query: PanelQuery, panelIds: readonly string[]) {
	const knobs = consoleKnobs();
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	let ready = $state(false);
	let revealed = $state(false);
	let reach = $state.raw<RouteReach | null>(null);
	let answer = $state.raw<Answer>('pending');
	let range = $state.raw<Range | null>(null);
	let ticket = 0;

	onMount(() => {
		ready = true;
		return () => { ticket++; };
	});
	$effect(() => {
		const days = choice.days;
		telemetryGeneration();
		if (ready && revealed) untrack(() => { void ask(days); });
	});

	async function ask(days: number) {
		const session = readSession();
		const mine = ++ticket;
		const current = () => mine === ticket && session === readSession();
		answer = 'pending';
		try {
			const found = await routeReach([query.ledger]);
			if (!current()) return;
			reach = found;
			const next = rangeFor(query, days, found, knobs.window_presets);
			range = 'from' in next ? next : null;
			if (!('from' in next)) {
				answer = next;
				return;
			}
			const read = coalesceLedgerQueries([{ id: query.name, query, range: next }]).get(query.name)!;
			const result = read.held ?? await read.promise;
			if (current()) answer = result;
		} catch (error) {
			if (!current()) return;
			console.warn(`[console] The ${query.ledger} record could not be read.`, error);
			answer = { state: 'unreachable' };
		}
	}

	function retry() {
		retryAsks([query]);
		void ask(choice.days);
	}

	providePanelControls((id) => {
		if (!ready || !panelIds.includes(id)) return undefined;
		const displayed = answer;
		const span = range;
		const refresh = span !== null && displayed !== 'pending'
			? () => {
				const requested = ticket;
				const days = choice.days;
				const generation = telemetryGeneration();
				return refreshPanelQueries([{ id: query.name, query, range: span, displayed }],
					() => requested === ticket && days === choice.days &&
						generation === telemetryGeneration() && answer === displayed,
					(next) => { answer = next.get(query.name)!; });
			} : undefined;
		return { refresh, queries: panelReadQueries([displayed], [span]) };
	});

	// The route frame reads an empty list as quiet, so an unrevealed group answers ok.
	const answers = $derived(revealed ? [answer] : [{ state: 'ok' } as const]);

	return {
		get answer() { return answer; },
		get answers() { return answers; },
		get range() { return range; },
		get sourceNotes() { return revealed ? panelSourceNotes(query.ledger, answer, range) : []; },
		get days() { return choice.days; },
		get ready() { return ready; },
		get busy() { return revealed && answer === 'pending'; },
		get through() { return reach?.through ?? null; },
		selectWindow: choice.select,
		retry,
		reveal() { revealed = true; }
	};
}

/** Read declared queries over one shared window, once the route reveals their panels. */
import { onMount, untrack } from 'svelte';
import { readSession } from '../data/read-session';
import { coalesceLedgerQueries, type CoalescedAsk } from './coalesce-ledger-queries';
import { panelReadQueries, providePanelControls } from './panel-controls';
import { rangeFor, retryAsks, routeReach, type PanelQuery, type Range, type RouteReach } from './queries/window';
import { refreshPanelQueries } from './refresh-panel-queries';
import { consoleKnobs } from './route-console';
import { panelSourceNotes } from './source-notes';
import type { Answer } from './voices/record';
import { useTelemetryGeneration, useWindowChoice } from './window-slot';

export interface PanelReading { readonly answer: Answer; readonly range: Range | null }

/** Call during component setup; it also answers Query and Refresh for the panels named.
 * `lookbackDays` reads that many earlier days too, for a comparison with history. */
export function usePanelReads<K extends string>(queries: Readonly<Record<K, PanelQuery>>,
	panelIds: readonly string[], lookbackDays = 0) {
	const keys = Object.keys(queries) as K[];
	const ledgers = keys.map((key) => queries[key].ledger);
	const knobs = consoleKnobs();
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const unread = (held?: Record<K, PanelReading>) => Object.fromEntries(keys.map((key) =>
		[key, { answer: 'pending', range: held?.[key].range ?? null } satisfies PanelReading])) as Record<K, PanelReading>;
	let ready = $state(false);
	let revealed = $state(false);
	let reach = $state.raw<RouteReach | null>(null);
	let reads = $state.raw(unread());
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
		reads = unread(reads);
		try {
			const found = await routeReach(ledgers);
			if (!current()) return;
			reach = found;
			const asks: CoalescedAsk<K>[] = [];
			for (const key of keys) {
				const query = queries[key];
				const next = rangeFor(query, days + lookbackDays, found, knobs.window_presets);
				if ('from' in next) {
					asks.push({ id: key, query, range: next });
					reads = { ...reads, [key]: { answer: 'pending', range: next } };
				} else reads = { ...reads, [key]: { answer: next, range: null } };
			}
			const answers = coalesceLedgerQueries(asks);
			await Promise.all(asks.map(async ({ id, range }) => {
				const read = answers.get(id)!;
				const answer = read.held ?? await read.promise;
				if (current()) reads = { ...reads, [id]: { answer, range } };
			}));
		} catch (error) {
			if (!current()) return;
			console.warn(`[console] The ${ledgers.join(' and ')} record could not be read.`, error);
			for (const key of keys) if (reads[key].answer === 'pending') {
				reads = { ...reads, [key]: { ...reads[key], answer: { state: 'unreachable' } } };
			}
		}
	}

	function retry() {
		retryAsks(Object.values<PanelQuery>(queries));
		void ask(choice.days);
	}

	providePanelControls((id) => {
		if (!ready || !panelIds.includes(id)) return undefined;
		const displayed = reads;
		const asks = keys.flatMap((key) => {
			const { answer, range } = displayed[key];
			return range === null ? [] : [{ id: key, query: queries[key], range, displayed: answer }];
		});
		const refresh = asks.length > 0 && keys.every((key) => displayed[key].answer !== 'pending')
			? () => {
				const requested = ticket;
				const days = choice.days;
				const generation = telemetryGeneration();
				return refreshPanelQueries(asks,
					() => requested === ticket && days === choice.days &&
						generation === telemetryGeneration() && keys.every((key) => reads[key] === displayed[key]),
					(next) => {
						for (const [key, answer] of next) reads = { ...reads, [key]: { ...reads[key], answer } };
					});
			} : undefined;
		return {
			refresh,
			queries: panelReadQueries(keys.map((key) => displayed[key].answer), keys.map((key) => displayed[key].range))
		};
	});

	// The route frame reads an empty list as quiet, so an unrevealed group answers ok.
	const answers = $derived(revealed ? keys.map((key) => reads[key].answer) : [{ state: 'ok' } as const]);

	return {
		get reads() { return reads; },
		get answers() { return answers; },
		get sourceNotes() {
			return revealed ? keys.flatMap((key) =>
				panelSourceNotes(queries[key].ledger, reads[key].answer, reads[key].range)) : [];
		},
		get days() { return choice.days; },
		get ready() { return ready; },
		get busy() { return revealed && keys.some((key) => reads[key].answer === 'pending'); },
		get through() { return reach?.through ?? null; },
		selectWindow: choice.select,
		retry,
		reveal() { revealed = true; }
	};
}

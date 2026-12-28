/** Give each curation panel the native Query Door's answer and refresh action. */
import { onMount, untrack } from 'svelte';
import { readSession } from '../../../data/read-session';
import { coalesceLedgerQueries, type CoalescedAsk } from '../../coalesce-ledger-queries';
import { panelReadQueries, providePanelControls } from '../../panel-controls';
import { curationFeedQuery, curationPublicationQuery, curationRejectionsQuery, curationSelectionQuery } from '../../queries/curation';
import { rangeFor, retryAsks, routeReach, type Range } from '../../queries/window';
import { refreshPanelQueries } from '../../refresh-panel-queries';
import { consoleKnobs } from '../../route-console';
import { panelSourceNotes } from '../../source-notes';
import { useConsoleUtcDay, useTelemetryGeneration, useWindowChoice } from '../../window-slot';
import type { Answer } from '../record';

const queries = {
	feeds: curationFeedQuery, selection: curationSelectionQuery, rejected: curationRejectionsQuery, published: curationPublicationQuery
};
type Key = keyof typeof queries;
const keys = ['feeds', 'selection', 'rejected', 'published'] as const;
const owners: Readonly<Record<string, readonly Key[]>> = {
	'feed-health': ['feeds'], 'feeds-failed': ['feeds'], 'feed-recovery': ['feeds'],
	'feed-recovery-failures': ['feeds'],
	'publisher-selections': ['selection'], 'selection-scores': ['selection'], 'why-chosen': ['selection'],
	'article-failure-reasons': ['rejected'], 'article-requests': ['feeds'],
	'zero-publications': ['feeds', 'published'],
	'article-loss-publishers': ['feeds', 'published', 'rejected'],
	'article-publication': ['feeds', 'selection', 'published', 'rejected']
};
type Reading = { readonly answer: Answer; readonly range: Range | null };
const pending: Reading = { answer: 'pending', range: null };
const initial = (): Record<Key, Reading> => ({ feeds: pending, selection: pending, rejected: pending, published: pending });

export function useCurationReads() {
	const presets = consoleKnobs().window_presets;
	const choice = useWindowChoice();
	const today = useConsoleUtcDay();
	const generation = useTelemetryGeneration();
	let ready = $state(false);
	let reads = $state.raw(initial());
	let epoch = 0;

	onMount(() => { ready = true; return () => { epoch++; }; });
	$effect(() => {
		const days = choice.days, utc = today();
		generation();
		if (ready && utc !== null) untrack(() => { void load(days, utc); });
	});

	async function load(days: number, utc: string) {
		const turn = ++epoch;
		const session = readSession();
		const current = () => turn === epoch && session === readSession();
		reads = initial();
		try {
			const reach = await routeReach(keys.map((key) => queries[key].ledger));
			if (!current()) return;
			const asks: CoalescedAsk<Key>[] = [];
			for (const key of keys) {
				const query = queries[key];
				const ledger = reach.ledgers[query.ledger]!;
				// Publication outcomes use closed accounting dates; the planner may already have activity today.
				const cap = key === 'published' ? new Date(Date.parse(`${utc}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : utc;
				const through = ledger.state === 'ok' && ledger.through < cap ? ledger.through : cap;
				const range = rangeFor(query, days, { through, ledgers: reach.ledgers }, presets);
				if ('from' in range) {
					asks.push({ id: key, query, range });
					reads = { ...reads, [key]: { answer: 'pending', range } };
				} else reads = { ...reads, [key]: { answer: range, range: null } };
			}
			const answers = coalesceLedgerQueries(asks);
			await Promise.all(asks.map(async ({ id, range }) => {
				const read = answers.get(id)!;
				const answer = read.held ?? await read.promise;
				if (current()) reads = { ...reads, [id]: { answer, range } };
			}));
		} catch (error) {
			if (!current()) return;
			console.warn('[console] Curation ledger evidence did not arrive.', error);
			for (const key of keys) if (reads[key].answer === 'pending') {
				reads = { ...reads, [key]: { ...reads[key], answer: { state: 'unreachable' } } };
			}
		}
	}

	function retry() {
		const utc = today();
		if (utc === null) return;
		retryAsks(Object.values(queries));
		void load(choice.days, utc);
	}

	providePanelControls((id) => {
		const used = owners[id] ?? [];
		if (!ready || used.length === 0) return undefined;
		const captured = reads;
		const asks = used.flatMap((key) => {
			const { answer, range } = captured[key];
			return range === null ? [] : [{ id: key, range, query: queries[key], displayed: answer }];
		});
		const turn = epoch, days = choice.days, live = generation();
		const current = () => turn === epoch && days === choice.days && live === generation() && used.every((key) => reads[key] === captured[key]);
		return {
			queries: panelReadQueries(used.map((key) => captured[key].answer), used.map((key) => captured[key].range)),
			refresh: asks.length && used.every((key) => captured[key].answer !== 'pending')
				? () => refreshPanelQueries(asks, current, (next) => {
					for (const [key, answer] of next) reads = { ...reads, [key]: { ...reads[key], answer } };
				}) : undefined
		};
	});

	return {
		get reads() { return reads; },
		get days() { return choice.days; },
		get ready() { return ready; },
		get busy() { return keys.some((key) => reads[key].answer === 'pending'); },
		get answers() { return keys.map((key) => reads[key].answer); },
		get through() { return reads.feeds.range?.to ?? reads.selection.range?.to ?? null; },
		get sourceNotes() { return keys.flatMap((key) => panelSourceNotes(queries[key].ledger, reads[key].answer, reads[key].range)); },
		selectWindow: choice.select, retry
	};
}

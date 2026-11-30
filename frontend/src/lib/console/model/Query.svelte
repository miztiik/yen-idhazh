<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Row, LedgerReach, SliceResult } from '../../data/ledger';
	import { rangeFor, type PanelQuery, type Range, type RouteReach } from '../queries/window';
	import EmptyState from '../../charts/d3/EmptyState.svelte';
	import { recordEmptyState } from '../../charts/d3/empty';
	import { modelSlice } from './slice';
	import { noRecordSentence, setAsideSentence } from '../recording';
	import type { TimeWindow } from '$lib/charts/viewport';
	import { rangeBounds } from '../window-coverage';
	import { panelSourceNotes, type SourceNote } from '../source-notes';
	import { registerSourceNotes } from '../window-slot';
	import { readSession } from '../../data/read-session';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';

	let { queries, reach, common, preset, presets, retry, height, width, name, onAnswer, children }: {
		queries: readonly PanelQuery[]; reach: RouteReach | null; preset: number; presets: readonly number[];
		common: TimeWindow | null;
		retry: number; height: number; width: number; name: string;
		onAnswer: (name: string, answer: SliceResult | LedgerReach | 'pending') => void;
		children: Snippet<[readonly Row[][], Range]>;
	} = $props();
	let rows = $state.raw<Row[][]>([]);
	let range = $state<Range | null>(null);
	let panelState = $state<'loading' | 'ready' | 'quiet' | 'missing' | 'unreachable'>('loading');
	let notes = $state<string[]>([]);
	let sourceNotes = $state.raw<SourceNote[]>([]);
	registerSourceNotes('model', () => sourceNotes);
	$effect(() => {
		const currentReach = reach;
		const currentPreset = preset;
		const revision = retry;
		const asked = queries;
		void revision;
		let current = true;
		const session = readSession();
		panelState = 'loading';
		rows = [];
		range = null;
		notes = [];
		sourceNotes = [];
		onAnswer(name, 'pending');
		if (currentReach === null) return;
		void Promise.all(asked.map(async (query) => {
			const selected = rangeFor(query, currentPreset, currentReach, presets);
			return { selected, answer: 'from' in selected ? await modelSlice(query, selected) : selected };
		})).then((results) => {
			if (!current || session !== readSession()) return;
			const answers = results.map(({ answer }) => answer);
			const worst = answers.find((a) => a.state === 'unreachable') ?? answers.find((a) => a.state === 'missing') ??
				answers.find((a) => a.state === 'ok') ?? answers[0];
			onAnswer(name, worst);
			panelState = worst.state === 'ok' ? 'ready' : worst.state;
			const selected = results.find((r) => 'from' in r.selected)?.selected;
			range = selected !== undefined && 'from' in selected ? selected : null;
			rows = answers.map((answer) => 'rows' in answer ? answer.rows : []);
			sourceNotes = results.flatMap(({ answer, selected }, index) =>
				panelSourceNotes(asked[index].ledger, answer, 'from' in selected ? selected : null));
			notes = results.flatMap(({ answer, selected }, index) => {
				if ((answer.state !== 'ok' && answer.state !== 'quiet') || !('rows' in answer) || !('from' in selected)) return [];
				const lines: string[] = [];
				if (answer.lostDays.length) lines.push(noRecordSentence('This record', answer.lostDays, (days) => `these figures do not show ${days}`));
				const aside = setAsideSentence('This record', asked[index].ledger, answer.setAside, 'these figures');
				if (aside !== null) lines.push(aside);
				return lines;
			});
		});
		return () => { current = false; };
	});
</script>

<div data-readout-fetched={queries.map((query) => query.ledger).join(' ')} data-model-query={name}
	data-query-state={panelState} data-query-asked={range?.asked} data-window-days={range?.days}
	data-range-from={range?.from} data-range-to={range?.to}>
	{#if panelState === 'ready' || panelState === 'quiet'}
		<WindowCoverage span={rangeBounds(range)} {common} />
	{/if}
	{#if panelState === 'ready'}
		{#if range !== null}
			{@render children(rows, range)}
		{/if}
	{:else}
		<EmptyState drawing={recordEmptyState(panelState)} {height} {width} {name} label={name} />
	{/if}
	{#each notes as note}<p data-record-note>{note}</p>{/each}
</div>

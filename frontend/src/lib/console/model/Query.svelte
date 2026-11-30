<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Row, LedgerReach, SliceResult } from '../../data/ledger';
	import { rangeFor, type PanelQuery, type Range, type RouteReach } from '../queries/window';
	import EmptyState from '../../charts/d3/EmptyState.svelte';
	import { recordEmptyState } from '../../charts/d3/empty';
	import { modelSlice } from './slice';
	import { evidenceOf } from '../voices/record';
	import type { TimeWindow } from '$lib/charts/viewport';
	import { rangeBounds } from '../window-coverage';
	import { panelSourceNotes, type SourceNote } from '../source-notes';
	import { registerSourceNotes } from '../window-slot';
	import { readSession } from '../../data/read-session';
	import { partialCoverage } from '../../data/slice-shapes';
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
	let servedWindow = $state<TimeWindow | null>(null);
	let panelState = $state<'loading' | 'ready' | 'quiet' | 'missing' | 'unreachable'>('loading');
	let partial = $state(false);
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
		servedWindow = null;
		partial = false;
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
			const coverage = 'coverage' in worst ? worst.coverage : undefined;
			const start = coverage?.served[0]?.from;
			const end = coverage?.served.at(-1)?.to;
			servedWindow = coverage === undefined ? rangeBounds(range)
				: start === undefined || end === undefined ? null : { start, end };
			partial = partialCoverage(coverage);
			rows = answers.map((answer) => 'rows' in answer ? answer.rows : []);
			sourceNotes = results.flatMap(({ answer, selected }, index) =>
				panelSourceNotes(asked[index].ledger, answer, 'from' in selected ? selected : null));
			notes = results.flatMap(({ answer, selected }) =>
				evidenceOf(answer, 'from' in selected ? selected : null));
		});
		return () => { current = false; };
	});
</script>

<div data-readout-fetched={queries.map((query) => query.ledger).join(' ')} data-model-query={name}
	data-query-state={panelState} data-query-asked={range?.asked} data-window-days={range?.days}
	data-range-from={range?.from} data-range-to={range?.to}>
	{#if panelState === 'ready' || panelState === 'quiet'}
		<WindowCoverage span={servedWindow} {common} />
	{/if}
	{#if partial}
		<p data-record-note data-model-partial><strong>Partial record.</strong> {notes.join(' ')}</p>
	{/if}
	{#if panelState === 'ready'}
		{#if range !== null}
			{@render children(rows, range)}
		{/if}
	{:else}
		<EmptyState drawing={recordEmptyState(panelState)} {height} {width} {name} label={name} />
	{/if}
	{#if !partial}
		{#each notes as note}<p data-record-note>{note}</p>{/each}
	{/if}
</div>

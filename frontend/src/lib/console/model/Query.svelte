<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Row, LedgerReach, SliceResult } from '../../data/ledger';
	import { rangeFor, type PanelQuery, type Range, type RouteReach } from '../queries/window';
	import EmptyState from '../../charts/d3/EmptyState.svelte';
	import { recordEmptyState } from '../../charts/d3/empty';
	import { modelSlice } from './slice';
	import { evidenceOf, type Answer } from '../voices/record';
	import type { TimeWindow } from '$lib/charts/viewport';
	import { rangeBounds } from '../window-coverage';
	import { panelSourceNotes, type SourceNote } from '../source-notes';
	import { registerSourceNotes } from '../window-slot';
	import { readSession } from '../../data/read-session';
	import { partialCoverage } from '../../data/slice-shapes';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';

	let { queries, reach, common, preset, presets, retry, height, width, name, onAnswer,
		requested, wholeWindow = false, active = true, readSlice = modelSlice, evidence, children }: {
		queries: readonly PanelQuery[]; reach: RouteReach | null; preset: number; presets: readonly number[];
		common: TimeWindow | null;
		retry: number; height: number; width: number; name: string;
		onAnswer: (name: string, answer: SliceResult | LedgerReach | 'pending') => void;
		requested?: Range;
		/** Give sibling charts the same UTC columns, including a ledger's unrecorded days. */
		wholeWindow?: boolean;
		/** Defer ledger reads and chart mounts while this panel's group is below the fold. */
		active?: boolean;
		readSlice?: (query: PanelQuery, range: Range) => Promise<SliceResult>;
		evidence?: Snippet<[Answer, Range | null, readonly Answer[]]>;
		children?: Snippet<[readonly Row[][], Range]>;
	} = $props();
	let rows = $state.raw<Row[][]>([]);
	let range = $state<Range | null>(null);
	let servedWindow = $state<TimeWindow | null>(null);
	let panelState = $state<'loading' | 'ready' | 'quiet' | 'missing' | 'unreachable'>('loading');
	let partial = $state(false);
	let notes = $state<string[]>([]);
	let sourceNotes = $state.raw<SourceNote[]>([]);
	let answer = $state.raw<Answer>('pending');
	let allAnswers = $state.raw<readonly Answer[]>([]);
	registerSourceNotes('model', () => sourceNotes);
	$effect(() => {
		const isActive = active;
		const currentReach = reach;
		const requestedRange = requested;
		const currentPreset = preset;
		const align = wholeWindow;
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
		answer = 'pending';
		allAnswers = asked.map(() => 'pending');
		if (!isActive) return;
		onAnswer(name, 'pending');
		if (currentReach === null && requestedRange === undefined) return;
		type Selection = Range | LedgerReach;
		type Result = { selected: Selection; answer: Answer };
		const selectedFor = (query: PanelQuery): Selection =>
			requestedRange ?? (currentReach === null ? { state: 'quiet' } :
				rangeFor(query, currentPreset, currentReach, presets));
		const update = (completed: readonly Result[]) => {
			if (!current || session !== readSession()) return;
			const answers = completed.map(({ answer }) => answer);
			allAnswers = answers;
			const selected = completed.find((r) => 'from' in r.selected)?.selected;
			range = selected !== undefined && 'from' in selected ? selected : null;
			sourceNotes = completed.flatMap(({ answer, selected }, index) =>
				panelSourceNotes(asked[index].ledger, answer, 'from' in selected ? selected : null));
			notes = completed.flatMap(({ answer, selected }) =>
				evidenceOf(answer, 'from' in selected ? selected : null));
			if (answers.some((a) => a === 'pending')) return;
			const settled = answers.filter((a): a is Exclude<Answer, 'pending'> => a !== 'pending');
			const failed = settled.find((a) => a.state === 'unreachable');
			const partialAnswer = align ? settled.find((a) => 'coverage' in a && partialCoverage(a.coverage)) : undefined;
			const worst = failed ?? partialAnswer ?? settled.find((a) => a.state === 'missing') ??
				settled.find((a) => a.state === 'ok') ?? settled[0];
			answer = worst;
			onAnswer(name, worst);
			panelState = worst.state === 'ok' ? 'ready' : worst.state;
			const coverage = 'coverage' in worst ? worst.coverage : undefined;
			const served = coverage?.served.filter(({ to }) => range === null || to >= range.from);
			const start = served?.[0] === undefined || range === null ? undefined :
				served[0].from < range.from ? range.from : served[0].from;
			const end = served?.at(-1)?.to;
			servedWindow = coverage === undefined ? rangeBounds(range)
				: start === undefined || end === undefined ? null : { start, end };
			partial = partialCoverage(coverage);
			rows = settled.map((answer) => 'rows' in answer ? answer.rows : []);
		};
		async function read(query: PanelQuery, selected: Selection): Promise<Result> {
			const reader = readSlice;
			if ('from' in selected && requestedRange !== undefined && align && currentReach !== null) {
				const ledger = currentReach.ledgers[query.ledger];
				if (ledger !== undefined && ledger.state !== 'ok') return { selected, answer: ledger };
				if (ledger?.state === 'ok' && (ledger.first > selected.to || ledger.through < selected.from)) {
					return { selected, answer: { state: 'quiet' } as const };
				}
				const served = ledger?.state === 'ok' ? {
					...selected, from: ledger.first > selected.from ? ledger.first : selected.from,
					to: ledger.through < selected.to ? ledger.through : selected.to
				} : selected;
				return { selected, answer: await reader(query, served) };
			}
			return { selected, answer: 'from' in selected ? await reader(query, selected) : selected };
		}
		void Promise.resolve().then(async () => {
			const pending = asked.map((query): Result => ({ selected: selectedFor(query), answer: 'pending' }));
			await Promise.all(asked.map(async (query, index) => {
				try {
					pending[index] = await read(query, pending[index].selected);
				} catch (error: unknown) {
					if (current && session === readSession()) console.warn(`[console] ${name} could not read ${query.ledger}.`, error);
					pending[index] = { selected: pending[index].selected, answer: { state: 'unreachable' } };
				}
				if (align) update([...pending]);
			}));
			if (!align) update(pending);
		}).catch((error: unknown) => {
			if (!current || session !== readSession()) return;
			console.warn(`[console] ${name} could not read its ledger.`, error);
			range = requestedRange ?? null;
			answer = { state: 'unreachable' };
			allAnswers = asked.map(() => ({ state: 'unreachable' }));
			panelState = 'unreachable';
			onAnswer(name, answer);
		});
		return () => { current = false; };
	});
</script>

<div data-readout-fetched={queries.map((query) => query.ledger).join(' ')} data-model-query={name}
	data-query-state={panelState} data-query-asked={range?.asked} data-window-days={range?.days}
	data-range-from={range?.from} data-range-to={range?.to}>
	{#if evidence !== undefined}
		{@render evidence(answer, range ?? requested ?? null, allAnswers)}
	{:else}
	{#if panelState === 'ready' || panelState === 'quiet'}
		<WindowCoverage span={servedWindow} {common} />
	{/if}
	{#if partial}
		<p data-record-note data-model-partial><strong>Partial record.</strong> {notes.join(' ')}</p>
	{/if}
	{#if panelState === 'ready'}
		{#if range !== null && children !== undefined}
			{@render children(rows, range)}
		{/if}
	{:else}
		<EmptyState drawing={recordEmptyState(panelState)} {height} {width} {name} label={name} />
	{/if}
	{#if !partial}
		{#each notes as note}<p data-record-note>{note}</p>{/each}
	{/if}
	{/if}
</div>

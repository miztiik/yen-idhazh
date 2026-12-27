<script lang="ts">
	import type { whyChosen } from './why-chosen';
	import type { PanelState } from '../waiting';
	import Panel from '../../components/Panel.svelte';
	import PartsOfOne from '../../charts/d3/PartsOfOne.svelte';
	import { recordEmptyState } from '../../charts/d3/empty';
	let { view, panelState, width, height, readoutMaxShare, notes }: {
		view: ReturnType<typeof whyChosen>; panelState: PanelState; width: number; height: number; readoutMaxShare: number; notes: string[];
	} = $props();
</script>
{#snippet total(index: number)}{view.totals[index]}{/snippet}
<Panel id="why-chosen" title="Why the newest day's articles were chosen" heading="h3" question="what happened"
	comparison="authority against the other score parts"
	note="Comparison: authority against the other score parts - newest day."
	modelRule={{ name: 'why-chosen', reason: "one day's choice, not a model trend" }}
	state={panelState}
	reserved={{ width, height, name: 'why-chosen', label: 'Parts of selection scores', kind: 'partsOfOne', emptyStyle: 'empty' }}
	partialNotes={notes}>
	<p data-lede>{view.finding}</p>
	<div class="evidence" data-chart-type={view.geometry === null ? 'partsOfOne' : undefined} data-chart-name="why-chosen"
		data-readout-none={view.geometry === null ? 'No filled selection part is available for a chart readout; agreed with Susan' : undefined}>
		{#if view.geometry !== null}
			<PartsOfOne geometry={view.geometry} empty={recordEmptyState('quiet')} name="why-chosen" label="Selection score parts" {width} {height} readout={view.records} {readoutMaxShare} rowTotal={total}/>
		{:else if view.scored > 0}
			<p class="notes">Every recorded score part is zero, so no filled score bar is drawn.</p>
			{#each view.records as record}<h4>{record.subject}</h4><dl>{#each record.facts as fact}<dt>{fact.label}</dt><dd>{fact.value}</dd>{/each}</dl>{/each}
		{:else}
			<p class="notes">No readable score parts were recorded, so no score bar is drawn.</p>
		{/if}
	</div>
	<p class="notes">{view.drawn} of {view.scored} chosen articles with readable score parts are drawn; {view.hidden} more lie below this list. {view.unreadable} of {view.count} identified articles have unreadable score parts. {view.unidentified} newest-day rows lack an article key or a numbered run. Bars show what adds to a score; penalties come off the total.</p>
</Panel>

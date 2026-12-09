<script lang="ts">
	import type { rankingDiscount } from './ranking-discount';
	import Panel from '../../components/Panel.svelte';
	import RankedList from '../../components/RankedList.svelte';
	let { discount, width, height }: { discount: ReturnType<typeof rankingDiscount>; width: number; height: number } = $props();
	const panelState = $derived(discount === null ? 'missing' : discount.snapshot.counted === 0 ? 'quiet' : 'ready');
</script>
<Panel id="ranking-discount" title="Saved feed ranking discounts" heading="h3" question="what happened"
	comparison="discount against the former ranking limit"
	note="Comparison: discount against the former ranking limit - saved legacy run."
	modelRule={{ name: 'ranking-discount', reason: "one run's ranking setting, not a model trend" }}
	state={panelState}
	reserved={{ width, height, name: 'ranking-discount', label: 'Ranking discounts', kind: 'rankedList', emptyStyle: 'empty', missingNote: 'No saved ranking discounts are available.' }}>
	{#if discount !== null && discount.snapshot.counted > 0}
		<p data-lede>{discount.lede}</p>
		<p class="notes" data-window-exempt="ranking-discount">The former planner applied these factors in run {discount.snapshot.runId}, using {discount.snapshot.windowDays} days of evidence. A feed it did not read kept full weight; that is not a measured perfect record.</p>
		<div class="evidence discount-evidence"><RankedList caption="Ranking discounts" geometry={discount.geometry} maxText={discount.maxText} unmeasuredNote="The ranking factor was not recorded." emptyNote="No feed was discounted by this run." tail={discount.tail}/></div>
	{/if}
</Panel>
<style>
	.discount-evidence :global(.ranked-rule > span) { inset-inline-end: 0; }
</style>

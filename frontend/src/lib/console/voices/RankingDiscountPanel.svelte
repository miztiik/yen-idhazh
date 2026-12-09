<script lang="ts">
	import type { rankingDiscount } from './ranking-discount';
	import VoicesPanel from './VoicesPanel.svelte';
	import RankedList from '../../components/RankedList.svelte';
	import RecordFrame from './RecordFrame.svelte';
	let { discount, width, height }: { discount: ReturnType<typeof rankingDiscount>; width: number; height: number } = $props();
</script>
<VoicesPanel id="ranking-discount" title="Saved feed ranking discounts" question="what happened"
	comparison="discount against the former ranking limit" reason="one run's ranking setting, not a model trend" snapshot="saved legacy run">
	{#if discount === null}<RecordFrame panelState="missing" missingNote="No saved ranking discounts are available." {width} {height} name="ranking-discount" label="Ranking discounts" kind="rankedList">{#snippet children()}{/snippet}</RecordFrame>
	{:else if discount.snapshot.counted === 0}<RecordFrame panelState="quiet" {width} {height} name="ranking-discount" label="Ranking discounts" kind="rankedList">{#snippet children()}{/snippet}</RecordFrame>
	{:else}
		<p data-lede>{discount.lede}</p>
		<p class="notes" data-window-exempt="ranking-discount">The former planner applied these factors in run {discount.snapshot.runId}, using {discount.snapshot.windowDays} days of evidence. A feed it did not read kept full weight; that is not a measured perfect record.</p>
		<div class="evidence discount-evidence"><RankedList caption="Ranking discounts" geometry={discount.geometry} maxText={discount.maxText} unmeasuredNote="The ranking factor was not recorded." emptyNote="No feed was discounted by this run." tail={discount.tail}/></div>
	{/if}
</VoicesPanel>
<style>
	.discount-evidence :global(.ranked-rule > span) { inset-inline-end: 0; }
</style>

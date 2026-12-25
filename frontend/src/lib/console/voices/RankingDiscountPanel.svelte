<script lang="ts">
	import type { rankingDiscount } from './ranking-discount';
	import Panel from '../../components/Panel.svelte';
	import RankedList from '../../components/RankedList.svelte';
	let { discount, width, height }: { discount: ReturnType<typeof rankingDiscount>; width: number; height: number } = $props();
	const panelState = $derived(discount === null ? 'missing' : discount.snapshot.counted === 0 ? 'quiet' : 'ready');
</script>
<Panel id="ranking-discount" title="Feed ranking discounts" heading="h3" question="what happened"
	comparison="discount against the ranking limit"
	note="Comparison: discount against the ranking limit - as of the last publication."
	modelRule={{ name: 'ranking-discount', reason: "the planner's ranking setting, not a model trend" }}
	state={panelState}
	reserved={{ width, height, name: 'ranking-discount', label: 'Ranking discounts', kind: 'rankedList', emptyStyle: 'empty', missingNote: 'No ranking discounts are available.' }}>
	{#if discount !== null && discount.snapshot.counted > 0}
		<p data-lede>{discount.lede}</p>
		<p class="notes" data-window-exempt="ranking-discount">The planner ranks a feed by the share of its article checks that passed over {discount.snapshot.windowDays} days, never below the floor. An article seen by several runs is checked each time. A feed with no measured share keeps full weight; that is not a measured perfect record.</p>
		<div class="evidence discount-evidence"><RankedList caption="Ranking discounts" geometry={discount.geometry} maxText={discount.maxText} unmeasuredNote="The ranking factor was not recorded." emptyNote="No feed was discounted by this run." tail={discount.tail}/></div>
	{/if}
</Panel>
<style>
	.discount-evidence :global(.ranked-rule > span) { inset-inline-end: 0; }
</style>

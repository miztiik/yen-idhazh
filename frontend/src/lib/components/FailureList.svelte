<script lang="ts">
	/** Rank recorded failure reasons at the selected stage, without item identities. */
	import FailureRuleRanking from './FailureRuleRanking.svelte';
	import ShapeSwitch from './ShapeSwitch.svelte';
	import type { FailureRuleRow } from '$lib/console/failure-rules';
	import { failureStageToken } from '$lib/console/pipelines/failure-mix';
	import type { TimeWindow } from '$lib/charts/viewport';

	let {
		window,
		max,
		readoutMaxShare,
		stages,
		ranking
	}: {
		ranking: readonly FailureRuleRow[];
		stages: { options: readonly string[]; chosen: string };
		window: TimeWindow;
		max: number;
		readoutMaxShare: number;
	} = $props();

	let chosenStage = $state<string | null>(null);
	const stageName = $props.id();
	const stage = $derived.by(() => {
		const picked = chosenStage !== null && stages.options.includes(chosenStage)
			? chosenStage : stages.chosen;
		if (stages.options.length === 0 || new Set(stages.options).size !== stages.options.length ||
			!stages.options.includes(picked)) {
			throw new Error('An identity-free failure ranking needs distinct stages and a chosen stage in that list.');
		}
		return picked;
	});
	const choices = $derived(stages.options.map((option) => ({
		value: option, text: option, paint: `var(${failureStageToken(option)})`
	})));
</script>

<section>
	<h3>Failure reasons</h3>
	{#if stages.options.length > 1}
		<div data-failure-stages>
			<ShapeSwitch name={stageName} label="Stage" options={choices}
				bind:shape={() => stage, (choice) => { chosenStage = choice; }} />
		</div>
	{/if}
	<FailureRuleRanking rows={ranking} {window} {stage} {max} {readoutMaxShare} />
</section>

<style>
	h3 { margin: 0; font-size: var(--console-panel-title-size); font-weight: var(--console-panel-title-weight); }
</style>

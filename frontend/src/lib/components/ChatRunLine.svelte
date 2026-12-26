<script lang="ts">
	/** How was this answer made: which model, how many tokens, and how fast? */
	import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { describeAnswerRun } from '../../../../packages/curious-chat/src/describe-answer-run';

	let {
		model,
		timings,
		totalMs = null
	}: { model: LadderStep | null; timings: ExportedTurn['timings']; totalMs?: number | null } = $props();

	const run = $derived(describeAnswerRun(model, timings, totalMs));
</script>

<p class="run">
	<span>{#if run.model}<span class="model">{run.model}</span>{'\u00a0\u00b7 '}{/if}{run.first}</span>
	{#if run.second}<span>{run.second}</span>{/if}
</p>

<style>
	.run {
		display: flex;
		flex-direction: column;
		margin-block-start: calc(-1 * var(--space-1));
		padding-inline: var(--space-4);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-variant-numeric: tabular-nums;
	}
	.model {
		color: var(--color-text-secondary);
		font-weight: 600;
	}
</style>

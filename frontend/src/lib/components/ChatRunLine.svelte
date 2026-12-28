<script lang="ts">
	/** How was this answer made: which model, how long, how many tokens, and how fast? */
	import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { describeAnswerRun } from '../../../../packages/curious-chat/src/describe-answer-run';

	let {
		model,
		timings,
		rewrite,
		totalMs
	}: {
		model: LadderStep | null;
		timings: ExportedTurn['timings'];
		rewrite: ExportedTurn['timings'] | null;
		totalMs: number | null;
	} = $props();

	const run = $derived(describeAnswerRun(model, timings, totalMs, rewrite));
</script>

<p class="run">
	{#if run.model}<span class="model">{run.model}</span>{'\u00a0\u00b7 '}{/if}{run.facts}
</p>

<style>
	/* Beside the buttons where there is room, on a line of its own where there is not. */
	.run {
		flex: 1 1 20rem;
		min-inline-size: 0;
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

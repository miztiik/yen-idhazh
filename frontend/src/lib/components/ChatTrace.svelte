<script lang="ts">
	/** What did each stage do to make this answer, and how did it score? */
	import ChatStepLines from '$lib/components/ChatStepLines.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { plural } from '$lib/format';
	import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
	import { STAGES, type Stage } from '../../../../packages/curious-chat/src/declare-turn-trace';

	/** `read` is the number of stories the answer was written from; `steps` are the lines shown while it was made. */
	let { trace, read, steps }: { trace: NonNullable<ExportedTurn['trace']>; read: number; steps: string[] } =
		$props();

	const STAGE_NAMES: Record<Stage, string> = {
		query: 'understanding',
		retrieve: 'searching',
		rerank: 'ranking',
		reason: 'writing',
		respond: 'checking',
		score: 'scoring'
	};

	const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
	const measured = (share: number | null, meaning: string) =>
		share === null ? 'not measured' : `${Math.round(share * 100)}% ${meaning}`;

	// Only the verdicts that happened, so an answer with no doubts reads as one.
	const verdicts = $derived.by(() => {
		const claims = trace.sentences.filter((sentence) => sentence.claim);
		const counted = [
			['supported', 'shown'],
			['contradicted', 'contradicted by a story'],
			['unconfirmed', 'not confirmed']
		].map(([verdict, words]) => [claims.filter((claim) => claim.verdict === verdict).length, words] as const);
		return counted.filter(([count]) => count > 0).map(([count, words]) => `${count} ${words}`).join(', ');
	});
	// Scoring runs after the answer is shown, so it is not part of the wait.
	const times = $derived.by(() => {
		const waited = STAGES.filter((stage) => stage !== 'score' && trace.stage_ms[stage] != null)
			.map((stage) => `${STAGE_NAMES[stage]} ${seconds(trace.stage_ms[stage]!)}`)
			.join(', ');
		const scoring = trace.stage_ms.score;
		return scoring == null ? waited : `${waited}; then scoring ${seconds(scoring)}`;
	});
</script>

<details class="chat-disclosure trace">
	<summary>
		{#if read > 0}
			<span class="mark" aria-hidden="true"><Icon id="check" size={12} /></span>
			{plural(steps.length, 'step', 'steps')} &middot; read {plural(read, 'story', 'stories')}{trace.outcome ===
			'answered'
				? ' \u00b7 checked'
				: ''}
		{:else}
			How this answer was made
		{/if}
		<span class="chevron" aria-hidden="true"><Icon id="choice-list" size={12} /></span>
	</summary>
	<div class="steps"><ChatStepLines lines={steps} /></div>
	<dl>
		{#if verdicts}
			<dt>Draft claims</dt>
			<dd>{verdicts}</dd>
		{/if}
		<dt>Time</dt>
		<dd>{times}</dd>
		{#if trace.metrics}
			<dt>Faithfulness</dt>
			<dd>{measured(trace.metrics.faithfulness, "of the draft's claims held up")}</dd>
			<dt>Context precision</dt>
			<dd>{measured(trace.metrics.context_precision, 'for useful stories ranked first')}</dd>
			<dt>Answer relevancy</dt>
			<dd>{measured(trace.metrics.answer_relevancy, 'for staying on your question')}</dd>
			<dt>Turn score</dt>
			<dd>{trace.metrics.score === null ? 'not measured' : `${trace.metrics.score.toFixed(2)} of 1`}</dd>
		{/if}
	</dl>
</details>

<style>
	.trace {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
	}
	summary:hover {
		color: var(--color-text);
	}
	.mark {
		display: inline-flex;
		color: var(--color-done);
	}
	.steps {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin-block-start: var(--space-1);
		padding-inline: var(--space-2);
	}
	dl {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: var(--space-1) var(--space-3);
		margin-block-start: var(--space-1);
		padding-inline: var(--space-2);
		font-variant-numeric: tabular-nums;
	}
	dt {
		color: var(--color-text-secondary);
	}
</style>

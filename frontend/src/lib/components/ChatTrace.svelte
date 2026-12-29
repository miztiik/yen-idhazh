<script lang="ts">
	/** Which steps made this answer? Folded above it. */
	import ChatStepLines from '$lib/components/ChatStepLines.svelte';
	import { plural } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';

	/** `read` is the number of stories the answer was written from. */
	let { steps, read }: { steps: string[]; read: number } = $props();
</script>

<details class="chat-disclosure trace">
	<summary>
		<span class="mark" aria-hidden="true"><Icon id="check" size={12} /></span>
		{plural(steps.length, 'step', 'steps')} &middot; read {plural(read, 'story', 'stories')}
		<span class="chevron" aria-hidden="true"><Icon id="choice-list" size={12} /></span>
	</summary>
	<div class="steps"><ChatStepLines lines={steps} /></div>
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
</style>

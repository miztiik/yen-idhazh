<script lang="ts">
	/** What shows for a question that has no words of answer yet? */
	import ChatDots from '$lib/components/ChatDots.svelte';
	import ChatStepLines from '$lib/components/ChatStepLines.svelte';
	import { downloadSize } from '$lib/format';

	/** `download` is what is on its way down, if anything is; `percent` is null while it starts. */
	let {
		download,
		openedAt,
		stillAfterSeconds,
		steps
	}: {
		download: { percent: number | null; mb: number } | null;
		openedAt: number;
		stillAfterSeconds: number;
		/** The stages already finished. */
		steps: string[];
	} = $props();

	let now = $state(performance.now());
	$effect(() => {
		const timer = setInterval(() => (now = performance.now()), 1000);
		return () => clearInterval(timer);
	});
	const percent = $derived(download?.percent ?? null);
	const words = $derived(
		download && percent !== null
			? `Downloading once: ${percent}% of ${downloadSize(download.mb)}`
			: now - openedAt < stillAfterSeconds * 1000
				? 'Reading the news'
				: 'Still thinking'
	);
</script>

<div role="status" class="waiting">
	<ChatStepLines lines={steps} />
	<p class="current"><span class="mark"><ChatDots /></span>{words}</p>
	{#if percent !== null}
		<span class="bar" aria-hidden="true"><span style:inline-size="{percent}%"></span></span>
	{/if}
</div>

<style>
	.waiting {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		color: var(--color-text-tertiary);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	p {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.current {
		color: var(--color-text-secondary);
	}
	/* The same slot as a finished line's tick, so every line's words start in one column. */
	.mark {
		display: inline-flex;
		justify-content: center;
		inline-size: 0.75rem;
	}
	/* Under the words, not under the dots. */
	.bar {
		display: block;
		inline-size: min(calc(100% - 0.75rem - var(--space-2)), 22rem);
		block-size: 0.25rem;
		margin-inline-start: calc(0.75rem + var(--space-2));
		overflow: hidden;
		border-radius: var(--radius-full);
		background: var(--color-rule);
	}
	.bar span {
		display: block;
		block-size: 100%;
		background: var(--gradient-wordmark);
	}
</style>

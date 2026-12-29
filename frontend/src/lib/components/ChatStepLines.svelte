<script lang="ts">
	/** How are a turn's finished stages listed, each ticked? */
	import Icon from '$lib/icons/Icon.svelte';

	let { lines }: { lines: string[] } = $props();
</script>

{#each lines as line (line)}
	<p><span class="mark"><Icon id="check" size={12} /></span>{line}</p>
{/each}

<style>
	p {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* The same slot as the stage under way, so every line's words start in one column. */
	.mark {
		display: inline-flex;
		justify-content: center;
		inline-size: 0.75rem;
		color: var(--color-done);
	}
</style>

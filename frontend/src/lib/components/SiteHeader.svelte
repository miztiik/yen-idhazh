<script lang="ts">
	import { base } from '$app/paths';
	import type { Snippet } from 'svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	/** With `pageName`, the header is an app bar: it sticks, and holds the page's own actions. */
	let {
		title,
		showTheme = true,
		pageName = '',
		actions
	}: { title: string; showTheme?: boolean; pageName?: string; actions?: Snippet } = $props();
</script>

<header
	class={['site-header flex items-center justify-between gap-4', pageName ? 'app' : 'py-5']}
	data-site-header
>
	<div class="identity">
		<a href={base || '/'} class="wordmark">
			{title}
		</a>
		{#if pageName}<h1>{pageName}</h1>{/if}
	</div>
	{#if pageName}
		<div class="controls">
			{@render actions?.()}
			<ThemeToggle compact />
		</div>
	{:else if showTheme}
		<ThemeToggle />
	{/if}
</header>

<style>
	.identity {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.app {
		position: sticky;
		inset-block-start: 0;
		z-index: 10;
		border-block-end: 1px solid var(--color-rule);
		background: var(--color-bg);
		padding-block: var(--space-2);
	}
	.app .wordmark {
		font-size: var(--text-lg);
		line-height: var(--leading-lg);
	}
	.app h1 {
		border-inline-start: 1px solid var(--color-rule-strong);
		padding-inline-start: var(--space-3);
		color: var(--color-text-secondary);
		font-family: var(--font-reading);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.controls {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* The bar's round buttons draw their circle only under the pointer. */
	.app .controls :global(button) {
		border-color: transparent;
		background: transparent;
	}
	.app .controls :global(button:hover) {
		border-color: var(--color-rule-strong);
		background: var(--color-surface-raised);
	}

	/* Identity, and the one place on a reading page a gradient appears above the
	   fold. It encodes nothing, so it is decoration and unconstrained - the
	   colour rule binds a tint that tells a reader something. It never goes
	   near an item: a page that looks confident and expensive while carrying a
	   "may not match the source" mark is a mixed message.

	   Weight 300, one weight at every width. The committed face is variable
	   across 100 to 900, so the weight axis costs nothing, and a lighter stem
	   through a clipped gradient shimmers on a low-DPI panel at 28px.

	   No animation. A cycling background-position is a loop rather than a
	   response to anything the reader did, and reduced motion is a hard
	   kill-switch, so the effect would have to be designed twice. What that
	   costs is the moving shimmer; what buys it back is the size, the five
	   stops and the wider angle, and those survive a screenshot, reduced
	   motion and a battery. */
	.wordmark {
		display: block;
		width: fit-content;
		font-family: var(--font-wordmark, var(--font-display));
		font-size: var(--wordmark-size);
		font-weight: 300;
		line-height: var(--wordmark-leading);
		letter-spacing: var(--wordmark-tracking);
		background: var(--gradient-wordmark);
		background-size: 100%;
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}

	/* A gradient clipped to text is invisible if the clip is unsupported, so the
	   fallback is a real colour rather than nothing. */
	@supports not (background-clip: text) {
		.wordmark {
			background: none;
			color: var(--color-text);
		}
	}
</style>

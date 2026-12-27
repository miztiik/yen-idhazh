<script lang="ts">
	import { base } from '$app/paths';
	import type { Snippet } from 'svelte';
	import ChatGlyph from './ChatGlyph.svelte';
	import SiteMenu from './SiteMenu.svelte';

	/** With `pageName`, the header is Curious chat's app bar: it sticks, and holds the page's own actions. */
	let {
		title,
		pageName = '',
		chatPage = false,
		actions
	}: { title: string; pageName?: string; chatPage?: boolean; actions?: Snippet } = $props();
</script>

<header
	class={['site-header flex items-center justify-between gap-2 sm:gap-3', pageName ? 'app' : 'py-5']}
	data-site-header
>
	<div class="identity">
		<SiteMenu />
		<a href={base || '/'} class="wordmark">
			{title}
		</a>
		{#if pageName}<h1><ChatGlyph /> {pageName}</h1>{/if}
	</div>
	{#if pageName}
		<div class="controls">
			{@render actions?.()}
		</div>
	{:else if chatPage}
		<a href="{base}/curious-chat/" class="chat-link">
			<ChatGlyph size={20} />
			<span class="wide">Curious chat</span><span class="narrow">Chat</span>
		</a>
	{/if}
</header>

<style>
	.identity {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	.app {
		position: sticky;
		inset-block-start: 0;
		z-index: 10;
		border-block-end: 1px solid var(--color-rule);
		background: var(--color-bg);
		padding-block: var(--space-2);
	}
	/* Only here does the wordmark move: its gradient drifts across, too slowly to pull the eye. */
	.app .wordmark {
		background-size: 250% 100%;
		font-size: var(--text-lg);
		line-height: var(--leading-lg);
		animation: wordmark-drift 14s ease-in-out infinite alternate;
	}
	@keyframes wordmark-drift {
		from {
			background-position: 0% 50%;
		}
		to {
			background-position: 100% 50%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.app .wordmark {
			animation: none;
		}
	}
	h1 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		border-inline-start: 1px solid var(--color-rule-strong);
		padding-inline-start: var(--space-1);
		color: var(--color-text-secondary);
		font-family: var(--font-reading);
		font-size: var(--text-sm);
		font-weight: 600;
		white-space: nowrap;
	}
	.chat-link {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.25rem;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		padding-inline: var(--space-1);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.chat-link:hover {
		border-color: var(--color-rule-strong);
		background: var(--color-tint-accent);
	}
	.wide {
		display: none;
	}
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. A
	   phone takes the tighter spacing so the bar stays on one line. */
	@media (min-width: 640px) {
		.identity {
			gap: var(--space-2);
		}
		h1 {
			margin-inline-start: var(--space-1);
			padding-inline-start: var(--space-3);
		}
		.chat-link {
			padding-inline: var(--space-3);
		}
		.wide {
			display: inline;
		}
		.narrow {
			display: none;
		}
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

	   It holds still on reading pages: a loop beside a story pulls the eye off
	   it, and size, five stops and a wide angle carry the colour without one. */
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

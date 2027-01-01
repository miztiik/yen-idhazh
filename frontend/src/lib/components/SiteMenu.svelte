<script lang="ts">
	/** Where else can a reader go from any page, and which theme do they read in? */
	import { afterNavigate } from '$app/navigation';
	import { base } from '$app/paths';
	import Icon from '$lib/icons/Icon.svelte';
	import ChatGlyph from './ChatGlyph.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import ThinkleGlyph from './ThinkleGlyph.svelte';

	let { chatName = null }: { chatName?: string | null } = $props();

	let menu: HTMLElement | undefined = $state();

	// The layout keeps this menu across pages, so following a link closes it.
	afterNavigate(() => {
		if (menu?.matches(':popover-open')) menu.hidePopover();
	});
</script>

<button type="button" class="menu-button" popovertarget="site-menu" aria-label="Menu" title="Menu">
	<span class="burger" aria-hidden="true"><i></i><i></i><i></i></span>
</button>

<nav id="site-menu" bind:this={menu} popover aria-label="Site menu">
	{#if chatName}
		<a href="{base}/curious-chat/"><ChatGlyph size={20} /> {chatName}</a>
	{/if}
	<a href="{base}/console/"><span class="console"><Icon id="console" size={20} /></span> Console</a>
	<a href="{base}/docs/" rel="external"><span class="docs"><Icon id="docs" size={20} /></span> Docs</a>
	<hr />
	<div class="group" role="group" aria-labelledby="site-menu-labs">
		<span id="site-menu-labs" class="group-name">Labs</span>
		<a href="{base}/lab/small-model-tests/" rel="external">
			<span class="lab"><Icon id="lab" size={20} /></span> Small model tests
		</a>
		{#if __THINKLE__.show_to_readers}
			<a href="{base}/lab/thinkle/"><ThinkleGlyph /> Thinkle</a>
		{/if}
	</div>
	<hr />
	<span class="theme"><ThemeToggle row /></span>
</nav>

<style>
	.menu-button {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.5rem;
		block-size: 2.5rem;
		margin-inline-start: -0.45rem;
		background: transparent;
		cursor: pointer;
	}
	/* The lines rest grey; the logo's colours sweep across them under the pointer. */
	.burger {
		display: grid;
		gap: 0.3rem;
		inline-size: 1.25rem;
	}
	.burger i {
		display: block;
		block-size: 2px;
		border-radius: var(--radius-full);
		background: linear-gradient(90deg, var(--chat-glyph-from) 0%, var(--chat-glyph-to) 33%, var(--color-text-tertiary) 33.5%) 100% 0 / 300% 100%;
		transition: background-position 0.5s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.menu-button:hover i,
	.menu-button:focus-visible i {
		background-position: 0 0;
	}
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.burger {
			gap: 0.375rem;
			inline-size: 1.4rem;
		}
	}
	/* Under the menu button, at the page's left edge. */
	nav {
		position: fixed;
		inset: 4rem auto auto var(--gutter);
		inline-size: 16rem;
		margin: 0;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-xl);
		background: var(--color-surface-raised);
		padding: var(--space-1);
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	nav:popover-open {
		display: flex;
		flex-direction: column;
	}
	nav a,
	nav :global([data-theme-toggle]) {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 2.75rem;
		border-radius: var(--radius-md);
		padding-inline: var(--space-3);
		text-align: start;
		inline-size: 100%;
	}
	nav a:hover,
	nav :global([data-theme-toggle]:hover) {
		background: var(--color-tint-accent);
	}
	.console {
		color: var(--glyph-tone-2);
	}
	.docs {
		color: var(--glyph-tone-0);
	}
	.lab {
		color: var(--glyph-tone-7);
	}
	.theme :global(.icon) {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		color: var(--color-accent);
	}
	.console,
	.docs,
	.lab {
		display: inline-flex;
	}
	.group {
		display: flex;
		flex-direction: column;
	}
	.group-name {
		padding: var(--space-1) var(--space-3);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	hr {
		margin-inline: var(--space-2);
		border-color: var(--color-rule);
	}
	@media (prefers-reduced-motion: reduce) {
		.burger i {
			transition: none;
		}
	}
</style>

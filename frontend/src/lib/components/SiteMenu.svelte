<script lang="ts">
	/** Where else can a reader go from any page, and which theme do they read in? */
	import { afterNavigate } from '$app/navigation';
	import { base } from '$app/paths';
	import Icon from '$lib/icons/Icon.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	let menu: HTMLElement | undefined = $state();

	// The layout keeps this menu across pages, so following a link closes it.
	afterNavigate(() => {
		if (menu?.matches(':popover-open')) menu.hidePopover();
	});
</script>

<button type="button" class="menu-button" popovertarget="site-menu" aria-label="Menu" title="Menu">
	<Icon id="menu" size={18} />
</button>

<nav id="site-menu" bind:this={menu} popover aria-label="Site menu">
	<a href="{base}/console/"><Icon id="console" size={16} /> Console</a>
	<hr />
	<a href="{base}/lab/small-model-tests/" rel="external">
		<Icon id="lab" size={16} /> Small model tests <span class="tag">Lab</span>
	</a>
	<hr />
	<ThemeToggle row />
</nav>

<style>
	.menu-button {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.menu-button:hover {
		border-color: var(--color-rule-strong);
		background: var(--color-surface);
		color: var(--color-text);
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
	}
	nav a:hover,
	nav :global([data-theme-toggle]:hover) {
		background: var(--color-tint-accent);
	}
	.tag {
		margin-inline-start: auto;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	hr {
		margin-inline: var(--space-2);
		border-color: var(--color-rule);
	}
</style>

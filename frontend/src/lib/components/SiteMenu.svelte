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

<nav id="site-menu" class="site-menu" bind:this={menu} popover aria-label="Site menu">
	{#if chatName}
		<a href="{base}/curious-chat/"><ChatGlyph size={20} /> {chatName}</a>
	{/if}
	<a href="{base}/console/"><span class="console"><Icon id="console" size={20} /></span> Console</a>
	<a href="{base}/docs/" rel="external"><span class="docs"><Icon id="docs" size={20} /></span> Docs</a>
	<a href="{base}/lab/small-model-tests/" rel="external"><span class="lab"><Icon id="lab" size={20} /></span> Labs</a>
	{#if __THINKLE__.show_to_readers}
		<a href="{base}/lab/thinkle/"><ThinkleGlyph /> Thinkle</a>
	{/if}
	<hr />
	<span class="theme"><ThemeToggle row /></span>
</nav>

<!-- The button, burger and menu box are styled in site-bar.css, which the docs and lab pages share. -->
<style>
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
	hr {
		margin-inline: var(--space-2);
		border-color: var(--color-rule);
	}
</style>

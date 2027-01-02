<script lang="ts">
	/** Where else can a reader go from any page, and which theme do they read in? */
	import { afterNavigate } from '$app/navigation';
	import { base } from '$app/paths';
	import Icon from '$lib/icons/Icon.svelte';
	import { listMenuEntries } from '$lib/menu/list-menu-entries';
	import ChatGlyph from './ChatGlyph.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import ThinkleGlyph from './ThinkleGlyph.svelte';

	let { chatName = null }: { chatName?: string | null } = $props();

	const entries = $derived(listMenuEntries({ chatName, thinkle: __THINKLE__.show_to_readers }));
	let menu: HTMLElement | undefined = $state();

	// The layout keeps this menu across pages, so following a link closes it.
	afterNavigate(() => {
		if (menu?.matches(':popover-open')) menu.hidePopover();
	});
</script>

<button type="button" class="menu-button" popovertarget="site-menu" aria-label="Menu" title="Menu">
	<span class="burger" aria-hidden="true"><i></i><i></i><i></i></span>
</button>

<!-- The docs and lab pages draw this same menu from the same list, styled by site-bar.css. -->
<nav id="site-menu" class="site-menu" bind:this={menu} popover aria-label="Site menu">
	{#each entries as entry (entry.path)}
		<a href="{base}/{entry.path}" rel={entry.external ? 'external' : undefined}>
			{#if entry.mark === 'chat'}
				<ChatGlyph size={20} />
			{:else if entry.mark === 'thinkle'}
				<ThinkleGlyph />
			{:else}
				<span class="mark" style:color="var(--glyph-tone-{entry.tone})"><Icon id={entry.mark} size={20} /></span>
			{/if}
			{entry.label}
		</a>
	{/each}
	<hr />
	<ThemeToggle row />
</nav>

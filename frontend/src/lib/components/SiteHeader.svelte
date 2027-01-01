<script lang="ts">
	/** What frames a page: the menu, the name, what the reader is on, and that page's own actions. */
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { dayStamp } from '$lib/day-stamp.svelte';
	import { hideOnScroll } from '$lib/hide-on-scroll';
	import type { Snippet } from 'svelte';
	import ChatGlyph from './ChatGlyph.svelte';
	import DayStamp from './DayStamp.svelte';
	import SiteMenu from './SiteMenu.svelte';

	/** `pageName` is the chat's own name, whose bar has its own actions; `pageLabel` names any other page that is not a day. */
	let {
		title,
		pageName = '',
		pageMark,
		pageLabel = null,
		chatName = null,
		actions
	}: {
		title: string;
		pageName?: string;
		/** The page's own mark, drawn before its name. */
		pageMark?: Snippet;
		pageLabel?: string | null;
		/** What readers call the chat; null when the site offers none. */
		chatName?: string | null;
		actions?: Snippet;
	} = $props();

	// The day on screen; until it is read, the one this document was built with.
	const seeded = $derived(
		(page.data.day ?? null) as { date: string; generated_at?: string | null } | null
	);
	const date = $derived(dayStamp.date ?? seeded?.date ?? null);
	const updatedAt = $derived(dayStamp.date ? dayStamp.updatedAt : (seeded?.generated_at ?? null));
</script>

<!-- Holds the bar's place in the flow, so "has the reader scrolled past the top?" stays answerable. -->
<div class="scroll-sentinel" data-scroll-sentinel aria-hidden="true"></div>
<header class="site-bar site-header" class:app={!!pageName} data-site-header use:hideOnScroll>
	<div class="identity">
		<SiteMenu {chatName} />
		<a href={base || '/'} class="wordmark">
			{title}
		</a>
		{#if pageName}
			<span class="bar-rule" aria-hidden="true"></span>
			<h1 class="bar-label">{@render pageMark?.()}<span class="page-name">{pageName}</span></h1>
		{:else if pageLabel}
			<span class="bar-rule" aria-hidden="true"></span>
			<span class="bar-label">{pageLabel}</span>
		{:else if date}
			<span class="bar-rule" aria-hidden="true"></span>
			<DayStamp {date} {updatedAt} />
		{/if}
	</div>
	<div class="controls">
		{@render actions?.()}
		{#if chatName && !pageName}
			<a href="{base}/curious-chat/" class="chat-link">
				<ChatGlyph size={22} />
				<span class="chat-name">{chatName}</span>
			</a>
		{/if}
	</div>
</header>

<style>
	.scroll-sentinel {
		block-size: var(--header-height);
		margin-block-end: calc(-1 * var(--header-height));
		visibility: hidden;
		pointer-events: none;
	}
	.site-header {
		position: sticky;
		inset-block-start: 0;
		z-index: 30;
		justify-content: space-between;
		block-size: var(--header-height);
		transition:
			transform var(--dur-base) var(--ease-standard),
			box-shadow var(--dur-base) var(--ease-standard);
	}
	.site-header:global([data-away]) {
		transform: translateY(-100%);
	}
	.site-header:focus-within {
		transform: none;
	}
	.app {
		border-block-end: 1px solid var(--color-rule);
	}
	@media (prefers-reduced-motion: reduce) {
		.site-header {
			transition: none;
		}
	}
	.identity {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	/* Only in the chat's bar does the wordmark move: its gradient drifts across, too slowly to pull the eye. */
	.app .wordmark {
		background-size: 250% 100%;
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
	h1 :global(.chat-glyph) {
		margin-inline-end: var(--space-1);
		vertical-align: -0.15em;
	}
	.controls {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-2);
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
	/* The bar's round buttons draw their circle only under the pointer. */
	.app .controls :global(button) {
		border-color: transparent;
		background: transparent;
	}
	.app .controls :global(button:hover) {
		border-color: var(--color-rule-strong);
		background: var(--color-surface-raised);
	}

	/* The name itself is styled in site-bar.css. It holds still on reading pages: a loop beside a
	   story pulls the eye off it. */

	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.chat-link {
			padding-inline: var(--space-3);
		}
	}
	/* The date and its update time, "UTC" included, need the name's room. */
	@media (max-width: 479px) {
		.chat-name {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
	/* Narrower than this, a page's name and its bar's buttons do not fit, so its mark stands alone. */
	@media (max-width: 389px) {
		.page-name {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
</style>

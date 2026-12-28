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

	/** `pageName` names a page that is not a day, such as Curious chat, whose bar has its own actions. */
	let {
		title,
		pageName = '',
		pageMark,
		chatPage = false,
		actions
	}: {
		title: string;
		pageName?: string;
		/** The page's own mark, drawn before its name. */
		pageMark?: Snippet;
		chatPage?: boolean;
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
<header class="site-header" class:app={!!pageName} data-site-header use:hideOnScroll>
	<div class="identity">
		<SiteMenu {chatPage} />
		<a href={base || '/'} class="wordmark">
			{title}
		</a>
		{#if pageName}
			<h1>{@render pageMark?.()}<span class="page-name">{pageName}</span></h1>
		{:else if date}
			<DayStamp {date} {updatedAt} />
		{/if}
	</div>
	<div class="controls">
		{@render actions?.()}
		{#if chatPage && !pageName}
			<a href="{base}/curious-chat/" class="chat-link">
				<ChatGlyph size={22} />
				<span class="wide">Curious chat</span><span class="narrow">Chat</span>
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
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		block-size: var(--header-height);
		background: var(--color-bg);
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
	h1 {
		overflow: hidden;
		border-inline-start: 1px solid var(--color-rule-strong);
		padding-inline-start: var(--space-2);
		color: var(--color-text-secondary);
		font-family: var(--font-reading);
		font-size: var(--text-sm);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	h1 :global(.chat-glyph) {
		margin-inline-end: var(--space-1);
		vertical-align: -0.2em;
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
	.wide {
		display: none;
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
	   it, and size, five stops and a wide angle carry the colour without one.
	   A phone takes a smaller step so the date fits beside it. */
	.wordmark {
		display: block;
		flex: none;
		width: fit-content;
		font-family: var(--font-wordmark, var(--font-display));
		font-size: var(--text-xl);
		font-weight: 300;
		line-height: var(--wordmark-leading);
		letter-spacing: var(--wordmark-tracking);
		white-space: nowrap;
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

	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.identity {
			gap: var(--space-3);
		}
		.wordmark {
			font-size: var(--wordmark-size);
		}
		h1 {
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
	/* The date and its update time, "UTC" included, need the label's room. */
	@media (max-width: 411px) {
		.narrow {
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
	@media (max-width: 374px) {
		.site-header,
		.identity {
			gap: var(--space-1);
		}
	}
</style>

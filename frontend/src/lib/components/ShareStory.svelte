<script lang="ts">
	/** Which button shares one story?
	 *
	 * It hands the story's share page to the device's share sheet, or copies the link where there is
	 * no sheet. A chat app draws its preview from that page; a person opening it lands on the story.
	 * Drawn only once mounted, so a page without script never shows a button that does nothing.
	 */
	import { base } from '$app/paths';
	import Icon from '$lib/icons/Icon.svelte';
	import { shareHref } from '$lib/links';
	import { onMount } from 'svelte';
	import Notice from './Notice.svelte';

	let { date, itemId, title }: { date: string; itemId: string; title: string } = $props();
	let mounted = $state(false);
	let notice = $state('');
	onMount(() => void (mounted = true));

	async function share() {
		const url = new URL(shareHref(base, date, itemId), location.href).href;
		if (typeof navigator.share === 'function') {
			try {
				await navigator.share({ title, url });
				return;
			} catch (error) {
				// Closing the sheet is an answer, not a failure to work around.
				if (error instanceof DOMException && error.name === 'AbortError') return;
			}
		}
		try {
			await navigator.clipboard.writeText(url);
			notice = 'Link copied';
		} catch {
			notice = `Copy this link: ${url}`;
		}
	}
</script>

{#if mounted}
	<button type="button" class="share-story" aria-label="Share" title="Share" onclick={share}>
		<Icon id="share" />
	</button>
{/if}
<Notice text={notice} onClose={() => (notice = '')} />

<style>
	.share-story {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text-secondary);
	}

	/* The circle stays small; the touch target does not. */
	.share-story::after {
		content: '';
		position: absolute;
		inset: -0.25rem;
	}

	.share-story:hover {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
</style>

<script lang="ts">
	/** What did the two friends say about the news, one day at a time? */
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { longDate } from '$lib/format';
	import { storyHref } from '$lib/links';

	let { data } = $props();
	let at = $state(0);
	// The page is prerendered; the turn buttons appear once the script can answer them.
	let ready = $state(false);
	const entry = $derived(data.entries[at] ?? null);

	onMount(() => {
		ready = true;
	});
</script>

<svelte:head><title>{data.words.title} &mdash; {data.ui.site_title}</title></svelte:head>

<section class="thinkle" data-surface="thinkle">
	<header>
		<h1 class="text-3xl font-semibold text-text">{data.words.title}</h1>
		{#if entry !== null}
			<p class="when">{longDate(entry.date)} UTC: {entry.title}</p>
		{/if}
		<p class="note">{data.words.footer}</p>
	</header>

	<figure style:--paper={`linear-gradient(to right, ${data.tones.paper.join(', ')})`}
		style:--balloon={data.tones.balloon} style:--ink={data.tones.ink}>
		{#if entry !== null}
			<div class="bubbles" data-thinkle-exchange>
				<p class="bubble first"><strong>{data.speakers[0]}</strong> {entry.a}</p>
				<p class="bubble second"><strong>{data.speakers[1]}</strong> {entry.b}</p>
			</div>
		{/if}
		<img src="{base}/thinkle/{data.drawing}" alt={data.words.drawing_alt}
			width={data.drawingSize[0]} height={data.drawingSize[1]} />
	</figure>

	{#if entry === null}
		<p class="note">{data.words.empty}</p>
	{:else}
		{#if entry.hidden}
			{#key entry.date}
				<details>
					<summary>{data.words.reveal}</summary>
					<p data-thinkle-hidden>{entry.hidden}</p>
				</details>
			{/key}
		{/if}
		<p><a class="story" href={storyHref(base, entry.date, entry.item_id)}>{data.words.story_link}</a></p>
		{#if ready && data.entries.length > 1}
			<nav class="turns" aria-label={data.words.title}>
				<button type="button" disabled={at === data.entries.length - 1} onclick={() => (at += 1)}>
					&larr; {data.words.older}
				</button>
				<button type="button" disabled={at === 0} onclick={() => (at -= 1)}>{data.words.newer} &rarr;</button>
			</nav>
		{/if}
	{/if}
</section>

<style>
	.thinkle {
		display: grid;
		gap: var(--space-4);
		max-inline-size: 44rem;
		margin-inline: auto;
		padding-block: var(--space-6) var(--space-8);
	}
	.when, .note { color: var(--color-text-secondary); font-size: var(--text-sm); }
	/* The lines and the drawing share one sheet of paper, so the words belong to the picture. */
	figure { margin: 0; overflow: hidden; border-radius: var(--radius-lg); background: var(--paper); }
	.bubbles { display: grid; grid-template-columns: 1fr 1fr; align-items: end; gap: var(--space-4); padding: var(--space-4) var(--space-4) 0; }
	.bubble {
		position: relative;
		margin-block-end: var(--space-4);
		border: 2px solid var(--ink);
		border-radius: var(--radius-xl);
		background: var(--balloon);
		padding: var(--space-3) var(--space-4);
		color: var(--ink);
		font-size: var(--text-lg);
		line-height: var(--leading-lg);
	}
	.bubble strong { display: block; font-size: var(--text-xs); letter-spacing: 0.04em; text-transform: uppercase; }
	/* The tail points down at whoever is speaking: the left chair, then the right. */
	.bubble::before, .bubble::after {
		content: '';
		position: absolute;
		inset-block-start: 100%;
		inset-inline-start: 30%;
		border: var(--space-2) solid transparent;
		border-block-start-color: var(--ink);
	}
	.bubble::after { border-block-start-color: var(--balloon); translate: 0 -3px; }
	.second::before, .second::after { inset-inline-start: 60%; }
	/* The drawing's top fades into the panel, so no edge shows where one ends and the other starts. */
	img { display: block; inline-size: 100%; block-size: auto; mask-image: linear-gradient(transparent, black 2%); }
	summary, .turns button, .story { color: var(--color-accent); min-block-size: 2.75rem; }
	summary { cursor: pointer; align-content: center; }
	.story { display: inline-flex; align-items: center; }
	.turns { display: flex; justify-content: space-between; }
	.turns button:disabled { color: var(--color-text-tertiary); }
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (max-width: 639px) {
		.bubbles { grid-template-columns: 1fr; gap: 0; padding-inline: var(--space-3); }
		.first { margin-inline-end: var(--space-6); }
		.first::before, .first::after { inset-inline-start: var(--space-4); }
		.second { margin-inline-start: var(--space-6); }
	}
</style>

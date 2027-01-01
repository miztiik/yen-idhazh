<script lang="ts">
	/** What does the chat offer before the first question? */
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import { dayMonth } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		tagline,
		suggestions,
		leads,
		onpick
	}: {
		tagline: string;
		suggestions: { text: string; icon: string }[];
		/** The newest day's leading stories; null when none are offered. */
		leads: { date: string; stories: { title: string; source_name: string }[] } | null;
		onpick: (text: string) => void;
	} = $props();
</script>

<div class="empty">
	<span aria-hidden="true"><ChatGlyph size={56} /></span>
	<p class="tagline">{tagline}</p>
	<h2>What would you like to know?</h2>
	<p>Answers cite their sources.</p>
	{#if leads}
		<section aria-labelledby="chat-leads">
			<h3 id="chat-leads">Top stories, {dayMonth(leads.date)}</h3>
			<ul class="leads">
				{#each leads.stories as story (story.title)}
					<li>
						<button type="button" class="lead" onclick={() => onpick(`What happened: ${story.title}`)}>
							<span class="title">{story.title}</span>
							<span class="from">{story.source_name}</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
	<ul class="chips">
		{#each suggestions as suggestion (suggestion.text)}
			<li>
				<button type="button" class="chip" onclick={() => onpick(suggestion.text)}>
					<Icon id={suggestion.icon} size={16} /> {suggestion.text}
				</button>
			</li>
		{/each}
	</ul>
</div>

<style>
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-3);
		margin-block: auto;
		text-align: center;
	}
	h2 {
		font-family: var(--font-reading);
		font-size: var(--text-2xl);
		line-height: var(--leading-2xl);
		font-weight: 700;
		text-wrap: balance;
	}
	p,
	h3 {
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	/* The brand line wears the wordmark's face and colours. */
	.tagline {
		background: var(--gradient-wordmark);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		font-family: var(--font-wordmark, var(--font-display));
		font-size: var(--text-lg);
		font-weight: var(--wordmark-weight);
		letter-spacing: var(--wordmark-tracking);
	}
	@supports not (background-clip: text) {
		.tagline {
			background: none;
			color: var(--color-text);
		}
	}
	section {
		inline-size: min(100%, 52rem);
		margin-block-start: var(--space-2);
		text-align: start;
	}
	h3 {
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}
	.leads {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: var(--space-2);
		margin-block-start: var(--space-2);
	}
	.lead {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		block-size: 100%;
		inline-size: 100%;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		padding: var(--space-3);
		text-align: start;
		cursor: pointer;
	}
	.lead:hover {
		border-color: var(--chat-dot-1);
	}
	.title {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		color: var(--color-text);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
	}
	.from {
		margin-block-start: auto;
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-2);
		margin-block-start: var(--space-2);
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.5rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding-inline: var(--space-4);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
	}
	.chip :global(.icon) {
		color: var(--color-accent);
	}
	/* A phone keeps the suggestions within reach: a smaller heading and shorter story cards. */
	@media (max-width: 639px) {
		.empty {
			gap: var(--space-2);
		}
		h2 {
			font-size: var(--text-xl);
			line-height: var(--leading-xl);
		}
		.lead {
			gap: 0;
			padding-block: var(--space-2);
		}
		.title {
			-webkit-line-clamp: 2;
			line-clamp: 2;
		}
	}
</style>

<script lang="ts">
	/** The pills at the trailing edge of one story's card: hot topic, outcome sentiment and live stances.
	 *
	 * Inspectable pills rendered in the card eyebrow with a viewport-clamped hover,
	 * focus, and tap tooltip. Sentiment and stance words come from
	 * config/taxonomy.json; the hot-topic pill comes first and only the home page
	 * passes one. Older stories with no recorded classification render nothing and
	 * reserve no space.
	 */
	import type { HotPill } from '$lib/data/load-hot-stories';
	import Icon from '$lib/icons/Icon.svelte';
	import { classifierPills, type ClassifierPill } from '$lib/payload/classifiers';
	import { classifierTone } from '$lib/reader-tones';
	import type { DigestStance } from '$lib/payload/types';
	import HotTopicDetail from './HotTopicDetail.svelte';
	import InfoPopover from './InfoPopover.svelte';

	let {
		sentiment = null,
		stances = null,
		hot = null
	}: {
		sentiment?: string | null;
		stances?: readonly DigestStance[] | null;
		hot?: HotPill | null;
	} = $props();

	const HOT_KEY = 'hot';
	const pills = $derived(classifierPills({ sentiment, stances }));

	const pillKey = (pill: ClassifierPill): string => `${pill.group}:${pill.axis ?? ''}:${pill.id}`;
	const pillOf = (key: string) => pills.find((pill) => pillKey(pill) === key)!;
</script>

{#if pills.length || hot}
	<InfoPopover
		tooltipAttributes={(key): Record<string, string> =>
			key === HOT_KEY
				? { 'data-hot-tooltip': '' }
				: { 'data-classifier-tooltip': pillOf(key).id, 'data-classifier-tooltip-group': pillOf(key).group }}
	>
		{#snippet triggers(trigger)}
			<div class="classifiers" data-item-classifiers>
				{#if hot}
					<button type="button" class="classifier-pill hot-pill" data-hot-pill {...trigger(HOT_KEY)}>
						<Icon id="flame" size={14} /> Hot topic
					</button>
				{/if}
				{#each pills as pill (pillKey(pill))}
					{@const tone = classifierTone(pill)}
					<button
						type="button"
						class="classifier-pill"
						data-classifier-group={pill.group}
						data-classifier-id={pill.id}
						data-classifier-axis={pill.axis}
						style:--pill-bg={tone.bg}
						style:--pill-text={tone.text}
						style:--pill-border={tone.border}
						{...trigger(pillKey(pill))}
					>
						<span class="sr-only">{`${pill.groupLabel}: `}</span>{pill.label}
					</button>
				{/each}
			</div>
		{/snippet}
		{#snippet content(key)}
			{#if key === HOT_KEY}
				{#if hot}<HotTopicDetail pill={hot} />{/if}
			{:else}
				{@const pill = pillOf(key)}
				{#if pill.group === 'stance' && pill.groupLabel}
					<span class="tooltip-axis">{pill.groupLabel}</span>
				{/if}
				<strong class="tooltip-label">{pill.label}</strong>
				<p class="tooltip-definition">{pill.definition ?? pill.detail}</p>
			{/if}
		{/snippet}
	</InfoPopover>
{/if}

<style>
	.classifiers {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		min-inline-size: 0;
	}

	.classifier-pill {
		display: inline-block;
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--pill-border, var(--color-rule));
		border-radius: var(--radius-full);
		background: var(--pill-bg, var(--tint-neutral));
		color: var(--pill-text, var(--color-text-secondary));
		font-family: inherit;
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-weight: 500;
		letter-spacing: 0;
		white-space: nowrap;
		cursor: default;
		transition:
			color var(--dur-fast) var(--ease-standard),
			border-color var(--dur-fast) var(--ease-standard);
	}

	.classifier-pill:hover,
	.classifier-pill:focus-visible {
		border-color: var(--pill-text, var(--color-rule-strong));
		color: var(--pill-text, var(--color-text));
	}

	.classifier-pill:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}

	.hot-pill {
		--pill-bg: var(--pill-hot-bg);
		--pill-text: var(--pill-hot-text);
		--pill-border: var(--pill-hot-bg);
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-weight: 600;
	}

	.tooltip-axis {
		color: var(--color-text-tertiary);
		font-weight: 500;
	}

	.tooltip-label {
		color: var(--color-text);
		font-weight: 600;
	}

	.tooltip-definition {
		margin: 0;
		color: var(--color-text-secondary);
	}
</style>

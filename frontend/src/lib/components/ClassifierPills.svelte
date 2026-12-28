<script lang="ts">
	/** Editorial classification pills for one story: outcome sentiment and live stances.
	 *
	 * Tinted inspectable pills rendered in the card eyebrow with a viewport-clamped
	 * hover, focus, and tap tooltip sourced from config/taxonomy.json. Older stories
	 * with no recorded classification render nothing and reserve no space.
	 */
	import { classifierPills, type ClassifierPill } from '$lib/payload/classifiers';
	import { classifierTone } from '$lib/reader-tones';
	import type { DigestStance } from '$lib/payload/types';
	import InfoPopover from './InfoPopover.svelte';

	let {
		sentiment = null,
		stances = null
	}: {
		sentiment?: string | null;
		stances?: readonly DigestStance[] | null;
	} = $props();

	const pills = $derived(classifierPills({ sentiment, stances }));

	const pillKey = (pill: ClassifierPill): string => `${pill.group}:${pill.axis ?? ''}:${pill.id}`;
	const pillOf = (key: string) => pills.find((pill) => pillKey(pill) === key)!;
</script>

{#if pills.length}
	<InfoPopover
		tooltipAttributes={(key) => ({
			'data-classifier-tooltip': pillOf(key).id,
			'data-classifier-tooltip-group': pillOf(key).group
		})}
	>
		{#snippet triggers(trigger)}
			<div class="classifiers" data-item-classifiers>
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
			{@const pill = pillOf(key)}
			{#if pill.group === 'stance' && pill.groupLabel}
				<span class="tooltip-axis">{pill.groupLabel}</span>
			{/if}
			<strong class="tooltip-label">{pill.label}</strong>
			<p class="tooltip-definition">{pill.definition ?? pill.detail}</p>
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

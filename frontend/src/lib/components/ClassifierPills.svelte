<script lang="ts">
	/** Editorial classification pills for one story: format, outcome, and live stances.
	 *
	 * Inert tinted labels, never outlined controls: these communicate what Turn 1
	 * read in the story without competing with the interactive links below or
	 * inventing status colours for editorial categories. Older stories with no
	 * recorded classification render nothing and reserve no vertical space.
	 */
	import { classifierPills } from '$lib/payload/classifiers';
	import type { DigestStance } from '$lib/payload/types';

	let {
		articleKind = null,
		sentiment = null,
		stances = null
	}: {
		articleKind?: string | null;
		sentiment?: string | null;
		stances?: readonly DigestStance[] | null;
	} = $props();

	const pills = $derived(
		classifierPills({ article_kind: articleKind, sentiment, stances })
	);
</script>

{#if pills.length}
	<div class="classifiers" data-item-classifiers>
		{#each pills as pill (`${pill.group}:${pill.axis ?? ''}:${pill.id}`)}
			<span
				class="classifier-pill"
				data-classifier-group={pill.group}
				data-classifier-id={pill.id}
				data-classifier-axis={pill.axis}
				title={pill.detail}
			>
				<span class="sr-only">{`${pill.groupLabel}: `}</span>{pill.label}
			</span>
		{/each}
	</div>
{/if}

<style>
	.classifiers {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		margin-block-start: var(--space-3);
	}

	.classifier-pill {
		display: inline-block;
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-full);
		background: var(--tint-neutral);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-weight: 500;
		letter-spacing: 0;
		white-space: nowrap;
	}
</style>

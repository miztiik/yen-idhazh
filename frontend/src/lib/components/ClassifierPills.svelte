<script module lang="ts">
	let nextTooltipId = 0;
</script>

<script lang="ts">
	/** Editorial classification pills for one story: format, outcome, and live stances.
	 *
	 * Tinted info pills with a viewport-clamped hover, focus, and tap tooltip
	 * sourced from config/taxonomy.json. Older stories with no recorded
	 * classification render nothing and reserve no vertical space.
	 */
	import { onMount } from 'svelte';
	import { classifierPills, type ClassifierPill } from '$lib/payload/classifiers';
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

	interface ActiveTooltip {
		key: string;
		pill: ClassifierPill;
		anchor: { left: number; top: number; bottom: number; width: number };
	}

	const tooltipId = `classifier-tooltip-${++nextTooltipId}`;
	let active = $state.raw<ActiveTooltip | null>(null);
	let tooltip = $state<HTMLElement | null>(null);
	let size = $state({ width: 0, height: 0, gap: 0 });
	let viewport = $state({ width: 0, height: 0 });

	const pillKey = (pill: ClassifierPill): string => `${pill.group}:${pill.axis ?? ''}:${pill.id}`;

	const position = $derived.by(() => {
		if (active === null) return { left: 0, top: 0 };
		const gap = size.gap;
		const maxLeft = Math.max(gap, viewport.width - size.width - gap);
		const centered = active.anchor.left + (active.anchor.width - size.width) / 2;
		const left = Math.max(gap, Math.min(centered, maxLeft));
		const above = active.anchor.top - size.height - gap;
		const below = active.anchor.bottom + gap;
		const maxTop = Math.max(gap, viewport.height - size.height - gap);
		const top = above >= gap ? above : Math.max(gap, Math.min(below, maxTop));
		return { left, top };
	});

	const clear = () => {
		active = null;
	};

	const show = (pill: ClassifierPill, element: HTMLElement) => {
		const rect = element.getBoundingClientRect();
		viewport = { width: window.innerWidth, height: window.innerHeight };
		active = {
			key: pillKey(pill),
			pill,
			anchor: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width }
		};
	};

	const hide = (pill: ClassifierPill) => {
		if (active?.key === pillKey(pill)) clear();
	};

	const toggle = (pill: ClassifierPill, element: HTMLElement) => {
		if (active?.key === pillKey(pill)) clear();
		else show(pill, element);
	};

	onMount(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') clear();
		};
		document.addEventListener('keydown', onKey);
		window.addEventListener('scroll', clear, true);
		window.addEventListener('resize', clear);
		return () => {
			document.removeEventListener('keydown', onKey);
			window.removeEventListener('scroll', clear, true);
			window.removeEventListener('resize', clear);
		};
	});

	$effect(() => {
		if (tooltip === null) return;
		const node = tooltip;
		if (typeof node.showPopover === 'function') node.showPopover();
		const measure = () => {
			const rect = node.getBoundingClientRect();
			size = {
				width: rect.width,
				height: rect.height,
				gap: parseFloat(getComputedStyle(node).paddingBlockStart)
			};
		};
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		measure();
		return () => observer.disconnect();
	});
</script>

{#if pills.length}
	<div class="classifiers" data-item-classifiers>
		{#each pills as pill (pillKey(pill))}
			{@const key = pillKey(pill)}
			<button
				type="button"
				class="classifier-pill"
				data-classifier-group={pill.group}
				data-classifier-id={pill.id}
				data-classifier-axis={pill.axis}
				aria-describedby={active?.key === key ? tooltipId : undefined}
				onpointerenter={(event) => {
					if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
						show(pill, event.currentTarget);
					}
				}}
				onpointerleave={() => hide(pill)}
				onfocus={(event) => show(pill, event.currentTarget)}
				onblur={() => hide(pill)}
				onclick={(event) => toggle(pill, event.currentTarget)}
			>
				<span class="sr-only">{`${pill.groupLabel}: `}</span>{pill.label}
			</button>
		{/each}
	</div>
{/if}

{#if active}
	<aside
		id={tooltipId}
		class="classifier-tooltip"
		role="tooltip"
		popover="manual"
		data-classifier-tooltip={active.pill.id}
		data-classifier-tooltip-group={active.pill.group}
		bind:this={tooltip}
		style:left="{position.left}px"
		style:top="{position.top}px"
	>
		<span class="tooltip-group">{active.pill.groupLabel}</span>
		<strong class="tooltip-label">{active.pill.label}</strong>
		{#if active.pill.question}
			<p class="tooltip-question">{active.pill.question}</p>
		{/if}
		<p class="tooltip-definition">{active.pill.definition ?? active.pill.detail}</p>
	</aside>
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
		border: 0;
		border-radius: var(--radius-full);
		background: var(--tint-neutral);
		color: var(--color-text-secondary);
		font-family: inherit;
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-weight: 500;
		letter-spacing: 0;
		white-space: nowrap;
		cursor: default;
		transition: color var(--dur-fast) var(--ease-standard);
	}

	.classifier-pill:hover,
	.classifier-pill:focus-visible {
		color: var(--color-text);
	}

	.classifier-pill:focus-visible {
		outline: none;
		box-shadow: var(--shadow-focus);
	}

	.classifier-tooltip {
		position: fixed;
		inset: auto;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		inline-size: max-content;
		max-inline-size: min(var(--zone-aside), calc(100dvw - 2 * var(--space-3)));
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-md);
		color: var(--color-text);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		pointer-events: none;
		overflow-wrap: anywhere;
	}

	.tooltip-group {
		color: var(--color-text-tertiary);
		text-transform: uppercase;
		letter-spacing: var(--tracking-label);
		font-weight: 600;
	}

	.tooltip-label {
		color: var(--color-text);
		font-weight: 600;
	}

	.tooltip-question {
		margin: 0;
		color: var(--color-text-tertiary);
	}

	.tooltip-definition {
		margin: 0;
		color: var(--color-text-secondary);
	}
</style>

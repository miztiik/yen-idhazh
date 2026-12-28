<script module lang="ts">
	let nextPopoverId = 0;

	/** What a trigger button spreads to open and close its popover. */
	export interface PopoverTrigger {
		'aria-describedby': string | undefined;
		onpointerenter: (event: PointerEvent) => void;
		onpointerleave: () => void;
		onfocus: (event: FocusEvent) => void;
		onblur: () => void;
		onclick: (event: MouseEvent) => void;
	}
</script>

<script lang="ts">
	/** One viewport-clamped tooltip for a group of triggers, opened by hover, focus or tap. */
	import { onMount, type Snippet } from 'svelte';

	let {
		triggers,
		content,
		tooltipAttributes = () => ({})
	}: {
		/** The buttons; each spreads `trigger(key)` with a key of its own. */
		triggers: Snippet<[(key: string) => PopoverTrigger]>;
		/** The tooltip's words for the open trigger. */
		content: Snippet<[string]>;
		/** Extra attributes on the open tooltip. */
		tooltipAttributes?: (key: string) => Record<string, string>;
	} = $props();

	interface OpenTooltip {
		key: string;
		anchor: { left: number; top: number; bottom: number; width: number };
	}

	const tooltipId = `info-popover-${++nextPopoverId}`;
	let active = $state.raw<OpenTooltip | null>(null);
	let tooltip = $state<HTMLElement | null>(null);
	let size = $state({ width: 0, height: 0, gap: 0 });
	let viewport = $state({ width: 0, height: 0 });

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

	const show = (key: string, element: HTMLElement) => {
		const rect = element.getBoundingClientRect();
		viewport = { width: window.innerWidth, height: window.innerHeight };
		active = {
			key,
			anchor: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width }
		};
	};

	const hide = (key: string) => {
		if (active?.key === key) clear();
	};

	const toggle = (key: string, element: HTMLElement) => {
		if (active?.key === key) clear();
		else show(key, element);
	};

	const trigger = (key: string): PopoverTrigger => ({
		'aria-describedby': active?.key === key ? tooltipId : undefined,
		onpointerenter: (event) => {
			if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
				show(key, event.currentTarget as HTMLElement);
			}
		},
		onpointerleave: () => hide(key),
		onfocus: (event) => show(key, event.currentTarget as HTMLElement),
		onblur: () => hide(key),
		onclick: (event) => toggle(key, event.currentTarget as HTMLElement)
	});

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

{@render triggers(trigger)}

{#if active}
	<aside
		id={tooltipId}
		class="info-popover"
		role="tooltip"
		popover="manual"
		{...tooltipAttributes(active.key)}
		bind:this={tooltip}
		style:left="{position.left}px"
		style:top="{position.top}px"
	>
		{@render content(active.key)}
	</aside>
{/if}

<style>
	.info-popover {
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
</style>

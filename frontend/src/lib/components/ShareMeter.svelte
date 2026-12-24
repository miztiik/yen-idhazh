<script lang="ts">
	/** Show one share of a whole as a rounded bar that ends in a knob. */
	import { percentOf } from '$lib/charts/rank';

	let {
		share,
		lead,
		value,
		scale,
		label,
		groupLabel,
		measure = null,
		fill,
		faint = false,
		compact = false
	}: {
		/** From 0 to 1; null draws an empty bar. */
		share: number | null;
		lead: string;
		value: string;
		/** Words under the bar, from the empty end to the full one. */
		scale: readonly string[];
		/** What the bar measures, for a reader who cannot see it. */
		label: string;
		/** Names the whole block where that differs from what the bar measures. */
		groupLabel?: string;
		/** The bar's own units, where percent is not what it counts. */
		measure?: { max: number; now: number; text: string } | null;
		fill: string;
		/** Shows the whole fill faintly behind the filled part, as a ramp needs. */
		faint?: boolean;
		compact?: boolean;
	} = $props();

	const at = $derived(share === null ? null : Math.min(1, Math.max(0, share)));
</script>

<div class="share-meter" class:compact role="group" aria-label={groupLabel ?? label}>
	<p class="reading"><span>{lead}</span><strong>{value}</strong></p>
	<div
		class="track"
		role={at === null ? undefined : 'meter'}
		aria-label={at === null ? undefined : label}
		aria-valuemin={at === null ? undefined : 0}
		aria-valuemax={at === null ? undefined : measure?.max ?? 100}
		aria-valuenow={at === null ? undefined : measure?.now ?? Math.round(at * 100)}
		aria-valuetext={measure?.text}
	>
		{#if faint}<span class="faint" style:background={fill} aria-hidden="true"></span>{/if}
		{#if at !== null}
			{#if at > 0}<span class="fill" style:background={fill} style:--unfilled={percentOf(1 - at)} aria-hidden="true"></span>{/if}
			<span class="marker" data-meter-knob style:--at={percentOf(at)} aria-hidden="true"></span>
		{/if}
	</div>
	<p class="scale">{#each scale as words}<span>{words}</span>{/each}</p>
</div>

<style>
	.share-meter {
		--knob: 20px;
		display: grid;
		gap: var(--console-control-padding-block);
		min-inline-size: 0;
		color: var(--color-text-secondary);
		font-family: var(--font-data);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-variant-numeric: tabular-nums;
		padding-block-start: var(--space-1);
	}
	p { margin: 0; }
	.reading, .scale {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 0 var(--console-control-gap);
	}
	.reading strong { color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	.track {
		position: relative;
		block-size: 10px;
		margin-block: 6px;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
		box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(0, 0, 0, 0.14);
	}
	:global([data-theme='light']) .track {
		box-shadow: inset 0 1px 3px rgba(37, 37, 31, 0.2), inset 0 0 0 1px rgba(37, 37, 31, 0.08);
	}
	.faint, .fill {
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	.faint { opacity: 0.28; }
	.fill { clip-path: inset(0 var(--unfilled) 0 0 round var(--radius-full)); }
	.marker {
		position: absolute;
		top: 50%;
		left: clamp(calc(var(--knob) / 2), var(--at), calc(100% - var(--knob) / 2));
		transform: translate(-50%, -50%);
		display: grid;
		place-items: center;
		inline-size: var(--knob);
		block-size: var(--knob);
		box-sizing: border-box;
		border-radius: var(--radius-full);
		background: linear-gradient(180deg, #f3f1ec 0%, #dedbd3 100%);
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.75);
		transition: left var(--dur-base, 200ms) cubic-bezier(0.22, 1, 0.36, 1);
	}
	:global([data-theme='light']) .marker {
		background: linear-gradient(180deg, #ffffff 0%, #f3f1eb 100%);
		box-shadow: 0 2px 5px rgba(37, 37, 31, 0.28), 0 1px 2px rgba(37, 37, 31, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.95);
	}
	.marker::after {
		content: '';
		inline-size: calc(var(--knob) * 0.35);
		block-size: calc(var(--knob) * 0.35);
		border-radius: var(--radius-full);
		background: rgba(0, 0, 0, 0.16);
		box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.18);
	}
	.compact { --knob: 14px; gap: var(--space-1); }
	.compact .track {
		block-size: 0.45rem;
		margin-block: 0.18rem;
		border: 1px solid var(--color-rule);
		box-shadow: none;
	}
	.compact .fill { opacity: 0.92; }
	@media (prefers-reduced-motion: reduce) {
		.marker { transition: none; }
	}
	@media (forced-colors: active) {
		.track { outline: 1px solid CanvasText; }
		.fill { background: CanvasText !important; forced-color-adjust: none; }
		.marker { background: CanvasText; border: 1px solid Canvas; forced-color-adjust: none; }
	}
</style>

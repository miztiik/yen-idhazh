<script lang="ts">
	/** The room a console panel takes, drawn before it has anything to put in it.
	 *
	 * **One box, five states, one height.** The box is exactly `height` tall
	 * whether it is waiting, quiet, gapped or refused, so nothing under it moves
	 * between the first frame and the settled page. That is the oracle this
	 * component exists to satisfy, and it is why the sentence a state prints sits
	 * INSIDE the reserved box rather than under it - a note under it would add
	 * its own height and shift the page the moment a state resolved.
	 *
	 * While waiting it draws the axis frame, tick marks and visible loading
	 * words, but no invented values (`$lib/charts/skeleton`).
	 *
	 * There is no spinner. A spinner suits one wait, a blank page and a person
	 * who cannot act; the console has a dozen waits and an operator who can act
	 * from the first frame.
	 */
	import { getContext, type Snippet } from 'svelte';
	import { skeletonFrame } from '$lib/charts/skeleton';
	import HorizonBeam from '$lib/components/HorizonBeam.svelte';
	import { chartWaitText, chartWaitVisible, panelHorizonActive, scheduleChartWait, STATE_WORDS, type ChartLoadPhase, type PanelState } from '$lib/console/waiting';

	let {
		panelState,
		height,
		phoneHeight = height,
		width,
		name,
		label,
		phase = 'reading',
		localShimmerAfterMs,
		record = false,
		children
	}: {
		panelState: PanelState;
		/** The drawn height of the panel's chart - `console.chart_height`. The
		 * reserved box is exactly this, in every state it is in. */
		height: number;
		/** The drawn height below 640px, where a chart may draw shorter. CSS picks
		 * it, so a prerendered phone page holds the right room. */
		phoneHeight?: number;
		/** The width the chart is authored at - `console.chart_width`. It sets the
		 * SVG's viewBox, so the frame scales with the column rather than being
		 * measured in a browser that has not run yet. */
		width: number;
		/** A key for a test or a smoke to find this box by. */
		name: string;
		/** What the panel is, for anyone who cannot see it. */
		label: string;
		phase?: ChartLoadPhase;
		/** A demand-driven read not included in the route's initial loading status. */
		localShimmerAfterMs?: number;
		/** Ledger callers own their state words; month-based callers keep their old treatment until migration. */
		record?: boolean;
		children: Snippet;
	} = $props();

	const skeleton = $derived(skeletonFrame(width, height));
	const ghostHeights = $derived(skeleton.bars.slice(0, 10));
	const sharedWait = getContext<(() => boolean) | undefined>(chartWaitVisible) ?? (() => true);
	const parentBeam = getContext<(() => boolean) | undefined>(panelHorizonActive) ?? (() => false);
	let localWait = $state(false);
	let localShimmer = $state(false);
	const waitVisible = () => localShimmerAfterMs === undefined ? sharedWait() : localWait;
	$effect(() => {
		localWait = false;
		localShimmer = false;
		if (localShimmerAfterMs !== undefined && panelState === 'loading') {
			return scheduleChartWait(localShimmerAfterMs, () => { localWait = true; }, () => { localShimmer = true; });
		}
	});
	/** Warn only where something failed. */
	const tone = $derived(panelState === 'unreachable' ? 'warn' : 'neutral');
	/** Month callers retain their own settled words. Ledger callers use the
	 * shared words inside this frame; loading prints progress, not an answer. */
	const settledWord = $derived(record && (panelState === 'quiet' || panelState === 'missing' || panelState === 'unreachable') ? STATE_WORDS[panelState] : null);
	const passthrough = $derived(panelState !== 'loading' && panelState !== 'unreachable' && settledWord === null);
</script>

{#if passthrough}
	{@render children()}
{:else}
	<div
		class="reserved"
		class:loading={panelState === 'loading'}
		data-reserved={name}
		data-panel-state={panelState}
		data-tone={tone}
		data-shimmer={localShimmer ? 'on' : undefined}
		style="--reserved-height: {height}px; --reserved-height-phone: {phoneHeight}px"
		role="img"
		aria-label={panelState === 'loading'
			? `${label}${waitVisible() ? ` - ${chartWaitText(phase)}` : ''}`
			: settledWord === null ? `${label} - its rows did not arrive, and the sentence above the panels says which months` : `${label} - ${settledWord}`}
		aria-busy={panelState === 'loading'}
	>
		<HorizonBeam active={panelState === 'loading' && !parentBeam()} placement="top" thicknessPx={3} />
		<!-- Responsive CSS frame and loading silhouette: crisp 1px axes at every viewport width with no invented values. -->
		<div
			class="reserved-frame"
			aria-hidden="true"
			data-reserved-frame={name}
			data-reserved-ticks={skeleton.xTicks.length}
		>
			{#if panelState === 'loading'}
				<div class="horizon-ghosts" data-horizon-ghosts>
					{#each ghostHeights as share, index (index)}
						<span class="horizon-col" style:--col-h={`${Math.round(share * 100)}%`}></span>
					{/each}
				</div>
			{/if}
		</div>

		{#if settledWord !== null}
			<p class="record-state">{settledWord}</p>
		{:else if panelState === 'loading' && waitVisible()}
			<p class="record-state">{chartWaitText(phase)}...</p>
		{/if}
	</div>
{/if}

<style>
	.record-state {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		padding-inline: var(--space-4);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		text-align: center;
		z-index: 2;
	}

	.reserved {
		position: relative;
		block-size: var(--reserved-height);
		inline-size: 100%;
		border-radius: var(--radius-md);
		border: 1px solid color-mix(in srgb, var(--color-rule) 75%, transparent);
		background: color-mix(in srgb, var(--color-surface-sunken) 40%, transparent);
		overflow: hidden;
	}

	.reserved.loading {
		background-color: color-mix(in srgb, var(--color-surface-sunken) 45%, transparent);
		background-image: none;
	}

	/* A failed fetch is the only one of the four that is a fault, so it is the
	   only one that takes a hue. */
	.reserved[data-tone='warn'] {
		background: var(--tint-warn);
	}

	.reserved-frame {
		position: absolute;
		inset: 1.15rem 1rem 1.35rem 1.75rem;
		border-inline-start: 1px solid var(--chart-axis);
		border-block-end: 1px solid var(--chart-axis);
		display: flex;
		align-items: flex-end;
		padding: 0.75rem 0.65rem 0;
		z-index: 1;
	}

	.horizon-ghosts {
		display: grid;
		grid-template-columns: repeat(10, minmax(0, 1fr));
		align-items: end;
		gap: clamp(4px, 1.8%, 12px);
		inline-size: 100%;
		block-size: 100%;
	}

	.horizon-col {
		display: block;
		block-size: var(--col-h);
		border-radius: 4px 4px 0 0;
		background: var(--color-rule-strong);
		opacity: 0.22;
	}

	@media (max-width: 639px) {
		.reserved {
			block-size: var(--reserved-height-phone);
		}

		.reserved-frame {
			inset: 0.9rem 0.65rem 1rem 1rem;
			padding: 0.5rem 0.4rem 0;
		}
	}
</style>

<script lang="ts">
	/** Render a GPU-composited wordmark-gradient progress beam flush along a panel or sticky bar edge. */
	import { onDestroy, untrack } from 'svelte';

	const SWEEP_DURATION_MS = 1350;
	const FADE_OUT_MS = 180;

	let {
		active,
		placement = 'top',
		thicknessPx = 3,
		delayMs = 120,
		reducedOpacity
	}: {
		active: boolean;
		placement?: 'top' | 'bottom';
		thicknessPx?: number;
		delayMs?: number;
		reducedOpacity?: number;
	} = $props();

	let visible = $state(false);
	let fading = $state(false);
	let phaseOffset = $state('0s');
	let showTimer: ReturnType<typeof setTimeout> | null = null;
	let fadeTimer: ReturnType<typeof setTimeout> | null = null;

	const resolvedReducedOpacity = $derived(
		reducedOpacity ?? (placement === 'bottom' ? 0.55 : 0.65)
	);
	const mounted = $derived(active || visible || fading);

	function currentPhaseOffset(): string {
		if (typeof performance === 'undefined') return '0s';
		const elapsed = performance.now() % SWEEP_DURATION_MS;
		return `-${(elapsed / 1000).toFixed(3)}s`;
	}

	function clearTimers() {
		if (showTimer !== null) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		if (fadeTimer !== null) {
			clearTimeout(fadeTimer);
			fadeTimer = null;
		}
	}

	onDestroy(clearTimers);

	$effect(() => {
		const isActive = active;
		const waitMs = Math.max(0, delayMs);
		untrack(() => {
			if (isActive) {
				if (fadeTimer !== null) {
					clearTimeout(fadeTimer);
					fadeTimer = null;
				}
				fading = false;
				if (!visible) {
					if (waitMs === 0) {
						phaseOffset = currentPhaseOffset();
						visible = true;
					} else if (showTimer === null) {
						showTimer = setTimeout(() => {
							showTimer = null;
							phaseOffset = currentPhaseOffset();
							visible = true;
						}, waitMs);
					}
				}
			} else {
				if (showTimer !== null) {
					clearTimeout(showTimer);
					showTimer = null;
				}
				if (visible) {
					visible = false;
					fading = true;
					fadeTimer = setTimeout(() => {
						fadeTimer = null;
						fading = false;
					}, FADE_OUT_MS);
				}
			}
		});
	});
</script>

{#if mounted}
	<div
		class="horizon-track"
		data-horizon-track
		data-horizon-placement={placement}
		data-horizon-state={visible ? 'active' : fading ? 'fading' : 'pending'}
		style:--horizon-thickness={`${thicknessPx}px`}
		style:--horizon-reduced-opacity={resolvedReducedOpacity}
		style:--horizon-phase={phaseOffset}
		aria-hidden="true"
	>
		<span class="horizon-beam" data-horizon-beam></span>
	</div>
{/if}

<style>
	.horizon-track {
		position: absolute;
		inset-inline: 0;
		block-size: var(--horizon-thickness, 3px);
		overflow: hidden;
		pointer-events: none;
		z-index: 4;
		opacity: 0;
		transition: opacity 180ms ease-out;
	}

	.horizon-track[data-horizon-placement='top'] {
		inset-block-start: 0;
	}

	.horizon-track[data-horizon-placement='bottom'] {
		inset-block-end: 0;
	}

	.horizon-track[data-horizon-state='active'] {
		opacity: 1;
	}

	.horizon-beam {
		display: block;
		inline-size: 34%;
		block-size: 100%;
		background: var(--gradient-wordmark);
		-webkit-mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
		mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
		transform: translate3d(-100%, 0, 0);
		will-change: transform;
	}

	.horizon-track[data-horizon-state='active'] .horizon-beam,
	.horizon-track[data-horizon-state='fading'] .horizon-beam {
		animation: horizon-sweep 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
		animation-delay: var(--horizon-phase, 0s);
	}

	@keyframes horizon-sweep {
		0% {
			transform: translate3d(-100%, 0, 0);
		}
		100% {
			transform: translate3d(395%, 0, 0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.horizon-track {
			transition: none !important;
		}

		.horizon-beam {
			inline-size: 100% !important;
			opacity: var(--horizon-reduced-opacity, 0.65) !important;
			transform: none !important;
			animation: none !important;
			-webkit-mask-image: none !important;
			mask-image: none !important;
		}
	}
</style>

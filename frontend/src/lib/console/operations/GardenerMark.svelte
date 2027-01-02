<script lang="ts">
	/** Which 12x12 vector mark identifies each Gardener shard outcome, daily verdict, and rollup tier? */
	import type { SwatchMark } from '$lib/charts/readout';

	let {
		kind,
		size = 10,
		tileState = false
	}: {
		kind: SwatchMark;
		size?: number;
		tileState?: boolean;
	} = $props();
</script>

<span
	class="gardener-mark {kind}"
	style:--mark-px={`${size}px`}
	data-gardener-mark={kind}
	data-tile-state={tileState ? kind : undefined}
	aria-hidden="true"
>
	{#if kind === 'limit'}
		<svg viewBox="0 0 12 12" aria-hidden="true">
			<rect x="0.8" y="0.8" width="10.4" height="10.4" rx="1.4" fill="none" stroke="var(--chart-axis)" stroke-width="1.3" />
			<circle cx="6" cy="6" r="2.35" fill="var(--operation-limit)" />
		</svg>
	{:else if kind === 'deferred'}
		<svg viewBox="0 0 12 12" aria-hidden="true">
			<rect x="0.8" y="0.8" width="10.4" height="10.4" rx="1.4" fill="none" stroke="var(--operation-deferred)" stroke-width="1.35" />
			<polygon points="6,3.3 8.85,8.45 3.15,8.45" fill="var(--operation-deferred)" />
		</svg>
	{:else if kind === 'recovered'}
		<svg viewBox="0 0 12 12" aria-hidden="true">
			<rect x="0.8" y="0.8" width="10.4" height="10.4" rx="1.4" fill="none" stroke="var(--operation-recovered)" stroke-width="1.35" />
			<polygon points="6,3.0 9.0,6 6,9.0 3.0,6" fill="var(--operation-recovered)" />
		</svg>
	{:else if kind === 'monthly'}
		<svg viewBox="0 0 12 12" aria-hidden="true">
			<ellipse
				cx="6"
				cy="4.2"
				rx="4.5"
				ry="2.0"
				fill="color-mix(in srgb, var(--operation-written) 20%, var(--color-surface))"
				stroke="var(--operation-written)"
				stroke-width="1.25"
			/>
			<path
				d="M1.5 4.2V7.8C1.5 8.9 3.5 9.8 6 9.8C8.5 9.8 10.5 8.9 10.5 7.8V4.2"
				fill="none"
				stroke="var(--operation-written)"
				stroke-width="1.25"
			/>
		</svg>
	{:else if kind === 'yearly'}
		<svg viewBox="0 0 12 12" aria-hidden="true">
			<ellipse cx="6" cy="2.8" rx="4.5" ry="1.7" fill="var(--operation-written)" stroke="var(--operation-written)" stroke-width="1.15" />
			<path d="M1.5 2.8V6.0C1.5 7.0 3.5 7.7 6 7.7C8.5 7.7 10.5 7.0 10.5 6.0V2.8" fill="none" stroke="var(--operation-written)" stroke-width="1.2" />
			<path d="M1.5 6.0V9.1C1.5 10.1 3.5 10.8 6 10.8C8.5 10.8 10.5 10.1 10.5 9.1V6.0" fill="none" stroke="var(--operation-written)" stroke-width="1.2" />
		</svg>
	{:else if kind === 'squash'}
		<!-- A bin swept by three lines, cropped and stroked to weigh the same as the rollup marks. -->
		<svg viewBox="2 1.2 20 20" aria-hidden="true" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
			<path d="M7.2 4.6H8.8M3.2 7H12.8M4.2 7V16.2Q4.2 17.8 5.8 17.8H10.2Q11.8 17.8 11.8 16.2V7" stroke="var(--color-text-secondary)" />
			<path d="M16.2 9H20.8M16.2 13H19.8M16.2 17H17.8" stroke="var(--operation-failed)" />
		</svg>
	{/if}
</span>

<style>
	.gardener-mark {
		inline-size: var(--mark-px, 10px);
		block-size: var(--mark-px, 10px);
		flex: 0 0 var(--mark-px, 10px);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		vertical-align: middle;
		position: relative;
		box-sizing: border-box;
		border-radius: 1.5px;
	}
	.gardener-mark svg {
		inline-size: 100%;
		block-size: 100%;
		display: block;
		overflow: visible;
	}
	.gardener-mark.complete {
		background: var(--operation-written);
	}
	.gardener-mark.partial {
		background: var(--operation-partial);
	}
	.gardener-mark.failed {
		background-color: var(--operation-failed);
		background-image: repeating-linear-gradient(45deg, transparent 0 2px, var(--color-surface) 2px 3.1px);
	}
	.gardener-mark.no-run,
	.gardener-mark.missing {
		border: 1.35px solid var(--operation-no-run);
		background: transparent;
	}
	.gardener-mark.checked,
	.gardener-mark.outside,
	.gardener-mark.awaiting {
		border: 1.2px solid var(--chart-axis);
		background: transparent;
		opacity: 0.78;
	}
	.gardener-mark.unavailable {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 1.8px, var(--color-rule-strong) 1.8px 2.8px);
	}
</style>

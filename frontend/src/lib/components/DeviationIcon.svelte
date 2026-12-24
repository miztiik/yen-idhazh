<script lang="ts">
	import { DEVIATION_ICON, DEVIATION_PAINT, type DeviationSide } from '$lib/charts/deviation-mark';

	let { side }: { side: DeviationSide } = $props();
</script>

<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" data-deviation-icon={side}>
	<path d={DEVIATION_ICON[side]} fill={DEVIATION_PAINT[side]} />
</svg>

<style>
	svg {
		flex: none;
	}
</style>

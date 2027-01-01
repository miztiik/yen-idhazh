<script lang="ts">
	import { DEVIATION_ICON, type DeviationMark } from '$lib/charts/flag-deviations/draw-mark';

	let { side, paint }: DeviationMark = $props();
</script>

<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" data-deviation-icon={side}>
	<path d={DEVIATION_ICON[side]} fill={paint} />
</svg>

<style>
	svg {
		flex: none;
	}
</style>

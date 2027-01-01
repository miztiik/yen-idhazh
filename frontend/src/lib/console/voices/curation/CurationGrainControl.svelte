<script lang="ts">
	/** Give one curation panel the shared run/day control. */
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { HARDWARE_GRAINS } from '$lib/console/machine/hardware-slots';
	import type { CurationGrain } from './curation-grain.svelte';

	let { id, title, grain }: { id: string; title: string; grain: CurationGrain } = $props();
</script>

{#if grain.collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
<SlidingGroove name="{id}-grain" ariaLabel="{title} timeline" options={HARDWARE_GRAINS} value={grain.value}
	disabled={grain.collapsed} title={grain.collapsed ? 'Choose a shorter window to see runs.' : null}
	onChange={grain.select} />

<style>
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
</style>

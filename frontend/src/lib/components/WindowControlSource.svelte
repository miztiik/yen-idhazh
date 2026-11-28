<script lang="ts">
	/** Hand the active route's controls and source notes to the layout. */
	import { fillWindowSlot } from '$lib/console/window-slot';
	import type { ConsoleDestinationId } from '$lib/console/console-destinations';

	let {
		route,
		days,
		presets,
		busy = false,
		ready = false,
		sourceNotes = [],
		onChange
	}: {
		route: ConsoleDestinationId;
		days: number;
		presets: readonly number[];
		busy?: boolean;
		/** False until a browser has run the route. */
		ready?: boolean;
		sourceNotes?: readonly string[];
		onChange: (days: number) => void;
	} = $props();

	fillWindowSlot({
		get route() {
			return route;
		},
		get days() {
			return days;
		},
		get presets() {
			return presets;
		},
		get busy() {
			return busy;
		},
		get ready() {
			return ready;
		},
		get sourceNotes() {
			return sourceNotes;
		},
		onChange: (preset) => onChange(preset)
	});
</script>

<script lang="ts">
	/** Hand the active route's controls and source notes to the layout. */
	import { fillWindowSlot, type SourceRefresh } from '$lib/console/window-slot';
	import type { ConsoleDestinationId } from '$lib/console/console-destinations';
	import type { SourceNote } from '$lib/console/source-notes';

	let {
		route,
		days,
		presets,
		busy = false,
		ready = false,
		sourceNotes = [],
		sourceStatus,
		sourceError,
		activeTabLabel = null,
		refresh,
		onChange
	}: {
		route: ConsoleDestinationId;
		days: number;
		presets: readonly number[];
		busy?: boolean;
		/** False until a browser has run the route. */
		ready?: boolean;
		sourceNotes?: readonly SourceNote[];
		sourceStatus?: string;
		sourceError?: string;
		activeTabLabel?: string | null;
		refresh?: SourceRefresh;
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
		get sourceStatus() {
			return sourceStatus;
		},
		get sourceError() {
			return sourceError;
		},
		get activeTabLabel() {
			return activeTabLabel;
		},
		get refresh() {
			return refresh;
		},
		onChange: (preset) => onChange(preset)
	});
</script>

<script lang="ts">
	/** Name a readable record's dates beside the evidence that uses them. */
	import { recordWindowBounds, recordWindowSentence, type RecordWindow } from '$lib/console/waiting';

	let { record, label }: { record: RecordWindow | null; label: string } = $props();
	const span = $derived(recordWindowBounds(record));
</script>

{#if record !== null && span !== null}
	<p data-record-window data-range-from={span.start} data-range-to={span.end}>{recordWindowSentence(record, label)}</p>
{/if}

<style>
	p {
		margin-block: var(--console-control-gap);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-secondary);
	}
</style>

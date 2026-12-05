<script lang="ts">
	/** Put the active route's covered dates and explicit refresh after its readings. */
	import { shortDate } from '$lib/format';
	import { groupSourceNotes, SOURCE_LABEL, type SourceNote } from '$lib/console/source-notes';
	import type { SourceRefresh } from '$lib/console/window-slot';
	import { utcSpan } from '$lib/console/window-coverage';

	let { notes, status, refresh, liveRefresh, liveStatus, error }: {
		notes: readonly SourceNote[];
		status?: string;
		refresh?: SourceRefresh;
		liveRefresh?: SourceRefresh;
		liveStatus?: string;
		error?: string;
	} = $props();
	const evidence = $derived(groupSourceNotes(notes));
	const includesBuild = $derived(evidence.groups.some(({ source }) => source === 'build'));
	const refreshFeedback = $derived(error ?? liveStatus);

	function snapshotTime(snapshot: string): string {
		const utc = new Date(snapshot).toISOString();
		return `${shortDate(utc.slice(0, 10))}, ${utc.slice(11, 19)} UTC`;
	}
</script>

<details class="console-data-dates" data-console-data-dates>
	<summary>Data sources</summary>
	<div class="console-date-readings">
		{#if status}<p data-source-status>{status}</p>{/if}
		{#if evidence.groups.length > 0}
			<ul aria-label="Source dates">
				{#each evidence.groups as group (group.key)}
					<li data-source-kind={group.source} data-range-from={group.from} data-range-to={group.to}>
						<strong>{SOURCE_LABEL[group.source]}:</strong> {utcSpan({ start: group.from, end: group.to })} ({group.labels.join(', ')}).
					</li>
				{/each}
			</ul>
		{:else if !status}
			<p data-source-status>No source dates available.</p>
		{/if}
		{#each evidence.snapshots as snapshot (snapshot)}
			<p>Live snapshot generated: <time datetime={snapshot} data-live-snapshot>{snapshotTime(snapshot)}</time>.</p>
		{/each}
		{#if includesBuild}
			<p>Figures included at build time update when the site is published again.</p>
		{/if}
		{#if liveRefresh || refresh}
			<div class="source-action">
				{#each [liveRefresh, refresh] as action, index}
					{#if action}
						{@const warningId = index === 0 ? 'console-live-refresh-warning' : 'console-refresh-warning'}
						<button type="button" aria-disabled={action.blocked || action.busy} aria-busy={action.busy}
							aria-describedby={action.warning ? warningId : undefined}
							onclick={() => { if (!action.blocked && !action.busy) action.run(); }}>{action.label}</button>
						{#if action.warning}<p id={warningId}>{action.warning}</p>{/if}
					{/if}
				{/each}
			</div>
		{/if}
		<p role="status" class:sr-only={!refreshFeedback}
			data-live-refresh-status={liveStatus && !error ? '' : undefined}>{refreshFeedback ?? ''}</p>
	</div>
</details>

<style>
	.console-data-dates {
		margin-block: var(--console-control-gap) var(--console-panel-gap);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		flex: none;
	}
	summary { cursor: pointer; inline-size: fit-content; min-block-size: var(--console-control-min-height); align-content: center; }
	.console-date-readings { display: grid; gap: var(--console-control-gap); overflow-wrap: anywhere; }
	.console-date-readings p, ul { margin: 0; }
	ul { padding-inline-start: var(--space-4); }
	li + li { margin-block-start: var(--console-control-padding-block); }
	.source-action { display: flex; flex-wrap: wrap; align-items: center; gap: var(--console-control-gap); }
	button {
		min-block-size: var(--console-control-min-height);
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	button[aria-disabled='true'] { color: var(--color-text-secondary); cursor: default; }
	summary:focus-visible, button:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
</style>

<script lang="ts">
	/** Put the active route's covered dates and explicit refresh after its readings. */
	import { clockUtc, shortDate } from '$lib/format';
	import { groupSourceNotes, SOURCE_LABEL, type SourceNote } from '$lib/console/source-notes';
	import type { SourceRefresh } from '$lib/console/window-slot';
	import { utcSpan } from '$lib/console/window-coverage';

	let { notes, status, buildTime, refresh, error }: {
		notes: readonly SourceNote[];
		status?: string;
		buildTime: string | null;
		refresh?: SourceRefresh;
		error?: string;
	} = $props();
	const evidence = $derived(groupSourceNotes(notes));

	function snapshotTime(snapshot: string): string {
		const utc = new Date(snapshot).toISOString();
		return `${shortDate(utc.slice(0, 10))}, ${utc.slice(11, 19)} UTC`;
	}
</script>

<details class="console-data-dates" data-console-data-dates>
	<summary>Data sources and build time</summary>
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
		{#if buildTime !== null}
			<p>Site built: <time datetime={buildTime} data-site-build-time>{shortDate(buildTime.slice(0, 10))}, {clockUtc(buildTime)}</time>.</p>
		{:else}
			<p>Site build time unavailable.</p>
		{/if}
		{#if refresh}
			<div class="source-action">
				<button type="button" aria-disabled={refresh.blocked || refresh.busy} aria-busy={refresh.busy}
					aria-describedby={refresh.warning ? 'console-refresh-warning' : undefined}
					onclick={() => { if (!refresh.blocked && !refresh.busy) refresh.run(); }}>{refresh.label}</button>
				{#if refresh.warning}<p id="console-refresh-warning">{refresh.warning}</p>{/if}
			</div>
		{/if}
		{#if error}<p role="status">{error}</p>{/if}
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

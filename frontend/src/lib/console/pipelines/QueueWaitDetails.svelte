<script lang="ts">
	/** Open one worker shard's recorded waits, including articles with no reading. */
	import type { QueueWaitRun } from './queue-wait';

	let { run, count, wait }: {
		run: QueueWaitRun;
		count: (value: number) => string;
		wait: (ms: number) => string;
	} = $props();
</script>

<div class="shards" data-queue-wait-run={run.runId}>
	<h3>Worker shards</h3>
	{#each run.shards as group (group.shard)}
		<details class="console-disclosure" name="queue-wait-shards">
			<summary class="console-summary">
				<strong>{group.shard === null ? 'No worker shard recorded' : `Shard ${count(group.shard)}`}</strong>
				<span class="coverage">{count(group.measured)} of {count(group.items.length)} measured</span>
				{#if group.maxMs !== null}<span class="coverage">Longest {wait(group.maxMs)}</span>{/if}
			</summary>
			<ol class="articles" aria-label="Article waits, longest first">
				{#each group.items as item}
					<li data-queue-wait-article={item.itemId}>
						<div class="article"><strong>{item.itemId}</strong>
							{#if item.sourceId !== null}<span class="coverage">{item.sourceId}</span>{/if}
						</div>
						<span class="wait">
							{item.waitMs === null ? 'Not measured' : wait(item.waitMs)}
							{#if item.waitMs !== null && item.waitMs === run.stats?.maxMs}<strong>Run longest</strong>{/if}
						</span>
					</li>
				{/each}
			</ol>
		</details>
	{/each}
</div>

<style>
	.shards { display: grid; gap: var(--space-2); margin-block-start: var(--space-3); }
	h3 { margin: 0; font-size: var(--console-body-size); line-height: var(--console-body-leading); font-weight: var(--console-panel-title-weight); }
	summary { min-block-size: var(--console-control-min-height); align-content: center; }
	.coverage { margin-inline-start: var(--space-2); color: var(--color-text-secondary); }
	.articles { margin-block: var(--space-2) 0; padding-inline-start: var(--space-5); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-1) var(--space-3);
		padding-block: var(--space-2); border-block-start: 1px solid var(--color-rule); }
	.article { min-inline-size: 0; overflow-wrap: anywhere; }
	.wait { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
	.wait strong { color: var(--color-text); margin-inline-start: var(--space-2); }
</style>

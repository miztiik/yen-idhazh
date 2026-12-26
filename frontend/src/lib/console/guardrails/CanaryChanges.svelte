<script lang="ts">
	/** Which settings changed in the window, newest first? */
	import { isDay } from '$lib/data/slice-shapes';
	import { dayMonth } from '$lib/format';
	import type { SettingChange } from './read-setting-changes';

	let { changes }: { changes: readonly SettingChange[] } = $props();

	const newestFirst = $derived([...changes].reverse());
	const shown = (value: string) => isDay(value) ? dayMonth(value) : value;
</script>

{#if changes.length > 0}
	<details class="changes" data-canary-changes>
		<summary>What changed ({changes.length})</summary>
		<ul>
			{#each newestFirst as change (`${change.day} ${change.setting}`)}
				<li>
					<strong>{dayMonth(change.day)}</strong>
					<span>{change.setting}{change.from === null || change.to === null
						? ' changed' : `: ${shown(change.from)} to ${shown(change.to)}`}</span>
				</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	.changes { grid-column: 1 / -1; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	summary { cursor: pointer; }
	ul { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-1); }
	li { display: grid; grid-template-columns: 4rem minmax(0, 1fr); gap: var(--space-2); overflow-wrap: anywhere; }
	strong { color: var(--color-text); }
</style>

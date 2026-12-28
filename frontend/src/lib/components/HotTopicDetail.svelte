<script lang="ts">
	/** Why is this story marked hot? */
	import type { HotPill } from '$lib/data/load-hot-stories';
	import { clockUtc, dayMonth, plural } from '$lib/format';

	let { pill }: { pill: HotPill } = $props();

	const before = $derived(
		pill.reports === pill.reports_before
			? 'the same as before'
			: `${pill.reports > pill.reports_before ? 'up' : 'down'} from ${pill.reports_before}`
	);
</script>

<strong class="hot-name">{pill.name}</strong>
<p class="hot-counts">
	{plural(pill.reports, 'report', 'reports')} from {plural(pill.outlets, 'outlet', 'outlets')} in
	{plural(pill.window_hours, 'hour', 'hours')}, {before}
</p>
<p class="hot-counted">Counted to {dayMonth(pill.counted_at.slice(0, 10))} {clockUtc(pill.counted_at)}</p>

<style>
	.hot-name {
		color: var(--color-text);
		font-weight: 600;
	}

	.hot-counts,
	.hot-counted {
		margin: 0;
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.hot-counted {
		color: var(--color-text-tertiary);
	}
</style>

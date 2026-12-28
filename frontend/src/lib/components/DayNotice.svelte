<script lang="ts">
	/** Name the edition for a screen reader and the page outline; the header shows it to the eye. */
	import { clockUtc, longDate } from '$lib/format';
	import type { DayForPage } from '$lib/payload/types';

	let { day, count }: { day: DayForPage; count: number | null } = $props();

	// The day's own stamp, and never the last run's `at`. `at` is one run's clock,
	// so on a day whose runs land in parallel the last entry is whichever run
	// finished the write, which can be any clock at all - and a reader who once
	// sees a time go backwards stops believing every date on the site.
	const updatedAt = $derived(day.generated_at ?? null);
</script>

<section class="notice sr-only" aria-label="About today">
	<h1><time datetime={day.date}>{longDate(day.date)}</time></h1>
	<p>
		{#if count !== null}
		<span>
			{#if count === 0}
				No stories today
			{:else}
				{count} {count === 1 ? 'story' : 'stories'}
			{/if}
		</span>
		{/if}
		{#if updatedAt}
			<time datetime={updatedAt}>Updated {clockUtc(updatedAt)}</time>
		{/if}
	</p>
</section>

<script lang="ts">
	/** Which day is on screen, and when was it last published? */
	import { clockUtc, dayMonth, longDate } from '$lib/format';

	let { date, updatedAt = null }: { date: string; updatedAt?: string | null } = $props();

	const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
	const weekday = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';
	const short = $derived(`${weekday(date).slice(0, 3)} ${dayMonth(date)}`);
	const long = $derived(`${weekday(date)} ${longDate(date).replace(/ \d{4}$/, '')}`);
	// A run after midnight publishes the day before, so its clock names its own day.
	const otherDay = $derived(
		updatedAt && !updatedAt.startsWith(date) ? `${weekday(updatedAt.slice(0, 10)).slice(0, 3)} ` : ''
	);
</script>

<p class="bar-label stamp" data-day-stamp>
	<span><span class="long">{long}</span><span class="short">{short}</span></span>
	{#if updatedAt}<small class="bar-meta">Updated {otherDay}<time datetime={updatedAt}>{clockUtc(updatedAt)}</time></small>{/if}
</p>

<!-- The date and time take their look from site-bar.css; here is only how they stack. -->
<style>
	.stamp {
		display: grid;
	}
	.long {
		display: none;
	}
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.stamp {
			display: flex;
			align-items: baseline;
			gap: var(--space-2);
		}
		.long {
			display: inline;
		}
		.short {
			display: none;
		}
	}
	@media (max-width: 639px) {
		.stamp small {
			font-size: 0.65625rem;
		}
	}
	/* Below this the whole time cannot fit, so the date stands alone. */
	@media (max-width: 359px) {
		.stamp small {
			display: none;
		}
	}
</style>

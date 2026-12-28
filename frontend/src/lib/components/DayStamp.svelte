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

<p class="stamp" data-day-stamp>
	<span><span class="long">{long}</span><span class="short">{short}</span></span>
	{#if updatedAt}<small>Updated {otherDay}<time datetime={updatedAt}>{clockUtc(updatedAt)}</time></small>{/if}
</p>

<style>
	.stamp {
		display: grid;
		min-inline-size: 0;
		margin: 0;
		border-inline-start: 1px solid var(--color-rule-strong);
		padding-inline-start: var(--space-2);
		overflow: hidden;
		white-space: nowrap;
		line-height: 1.3;
	}
	span {
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	small {
		color: var(--color-text-tertiary);
		font-size: 0.65625rem;
		font-variant-numeric: tabular-nums;
	}
	.long {
		display: none;
	}
	/* Matches frame.breakpoints_px[0]; media queries cannot read CSS tokens. */
	@media (min-width: 640px) {
		.stamp {
			padding-inline-start: var(--space-3);
		}
		span {
			font-size: var(--text-sm);
		}
		.long {
			display: inline;
		}
		.short {
			display: none;
		}
	}
	/* Below this the whole time cannot fit, so the date stands alone. */
	@media (max-width: 359px) {
		small {
			display: none;
		}
	}
</style>

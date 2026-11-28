<script lang="ts">
	/** Keep loading, absent and failed record reads visible without repeating successful scope. */
	import { onMount, setContext, type Snippet } from 'svelte';
	import type { ConsoleDestinationId } from '$lib/console/console-destinations';
	import { tallyAsks, type QueryStanding } from '$lib/console/query-state';
	import { chartWaitVisible, routeStanding } from '$lib/console/waiting';

	let {
		route,
		answers = ['pending'],
		days,
		through = null,
		settledSuffix = '',
		recordScope = '',
		shimmerAfterMs,
		clientOnly = false,
		retryWhileLoading = false,
		onRetry,
		children
	}: {
		route: ConsoleDestinationId;
		answers?: readonly QueryStanding[];
		days: number;
		through?: string | null;
		settledSuffix?: string;
		recordScope?: string;
		shimmerAfterMs: number;
		clientOnly?: boolean;
		retryWhileLoading?: boolean;
		onRetry: () => void;
		children: Snippet;
	} = $props();

	let mounted = $state(false);
	let showWait = $state(false);
	let shimmer = $state(false);
	onMount(() => { mounted = true; });
	const tally = $derived(mounted ? tallyAsks(answers) : { state: 'loading' as const, missing: 0, unreachable: 0 });
	const loading = $derived(mounted && tally.state === 'loading');
	const visible = () => showWait || (!mounted && !clientOnly);
	setContext(chartWaitVisible, visible);
	$effect(() => {
		if (!loading) {
			showWait = false;
			shimmer = false;
			return;
		}
		if (!Number.isFinite(shimmerAfterMs) || shimmerAfterMs < 0) throw new Error('The route shimmer delay must be a nonnegative duration.');
		const frame = requestAnimationFrame(() => { showWait = true; });
		const timer = setTimeout(() => { shimmer = true; }, shimmerAfterMs);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	});
	const standing = $derived(tally.state === 'ok' ? settledSuffix : routeStanding({ ...tally, days, through, shimmer }));
	const failedWhileLoading = $derived(loading && tally.unreachable > 0
		? routeStanding({ ...tally, state: 'unreachable', days, through, shimmer }) : '');
</script>

<div data-console-panels={route} data-route-state={tally.state} data-shimmer={shimmer ? 'on' : 'off'}>
	<p class="route-standing" data-console-standing role="status" aria-live="polite">
		{#if recordScope && (tally.state === 'quiet' || tally.state === 'missing' || tally.state === 'unreachable')}{recordScope}: {/if}
		{#if tally.state !== 'loading' || visible()}{standing}{/if}
		{#if failedWhileLoading} {failedWhileLoading}{/if}
		{#if tally.unreachable > 0 && (tally.state !== 'loading' || retryWhileLoading)}
			<button type="button" data-console-retry onclick={onRetry}>Fetch the record again</button>
		{/if}
	</p>
	{@render children()}
</div>

<style>
	.route-standing {
		min-block-size: var(--console-small-leading);
		margin: var(--console-control-gap) 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}

	button {
		margin-inline-start: var(--space-2);
		color: var(--color-text);
		text-decoration: underline;
		text-underline-offset: var(--space-1);
	}
</style>

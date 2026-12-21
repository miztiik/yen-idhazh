<script lang="ts">
	/** Keep loading, absent and failed record reads visible without repeating successful scope. */
	import { onMount, setContext, type Snippet } from 'svelte';
	import type { ConsoleDestinationId } from '$lib/console/console-destinations';
	import { tallyAsks, type QueryStanding } from '$lib/console/query-state';
	import { chartWaitVisible, routeStanding, scheduleChartWait } from '$lib/console/waiting';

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
		return scheduleChartWait(shimmerAfterMs, () => { showWait = true; }, () => { shimmer = true; });
	});
	const standing = $derived(tally.state === 'ok' ? settledSuffix : routeStanding({ ...tally, days, through, shimmer }));
	const failedWhileLoading = $derived(loading && tally.unreachable > 0
		? routeStanding({ ...tally, state: 'unreachable', days, through, shimmer }) : '');
	const showScope = $derived(Boolean(recordScope) && (tally.state === 'quiet' || tally.state === 'missing' || tally.state === 'unreachable'));
	const showStanding = $derived((tally.state !== 'loading' || visible()) && standing !== '');
	const showRetry = $derived(tally.unreachable > 0 && (tally.state !== 'loading' || retryWhileLoading));
	const hasContent = $derived(showScope || showStanding || failedWhileLoading !== '' || showRetry);
	const quietLoad = $derived(mounted && tally.state === 'loading' && failedWhileLoading === '' && !showRetry);
</script>

<div data-console-panels={route} data-route-state={tally.state} data-shimmer={shimmer ? 'on' : 'off'}>
	<p
		class="route-standing"
		class:sr-only={quietLoad}
		data-console-standing
		data-empty={hasContent ? undefined : 'true'}
		role="status"
		aria-live="polite"
	>{#if showScope}{recordScope}: {/if}{#if showStanding}{standing}{/if}{#if failedWhileLoading} {failedWhileLoading}{/if}{#if showRetry}<button type="button" data-console-retry onclick={onRetry}>Fetch the record again</button>{/if}</p>
	{@render children()}
</div>

<style>
	.route-standing {
		min-block-size: var(--console-small-leading);
		margin: 0 0 var(--console-control-gap);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}

	.route-standing:empty,
	.route-standing[data-empty='true'] {
		display: none;
	}

	.route-standing.sr-only {
		block-size: 0;
		min-block-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	button {
		margin-inline-start: var(--space-2);
		color: var(--color-text);
		text-decoration: underline;
		text-underline-offset: var(--space-1);
	}
</style>

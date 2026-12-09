<script lang="ts">
	/** Compose a console route's window slot, optional horizontal tabs, and shared loading status. */
	import type { Snippet } from 'svelte';
	import type { ConsoleDestinationId } from '$lib/console/console-destinations';
	import type { QueryStanding } from '$lib/console/query-state';
	import type { SourceNote } from '$lib/console/source-notes';
	import type { SourceRefresh } from '$lib/console/window-slot';
	import RouteStatus from './RouteStatus.svelte';
	import RouteTabs, { type RouteTabItem } from './RouteTabs.svelte';
	import WindowControlSource from './WindowControlSource.svelte';

	let {
		route,
		days,
		presets,
		busy = false,
		ready = false,
		sourceNotes = [],
		sourceStatus,
		sourceError,
		refresh,
		onWindowChange,
		tabs,
		activeTab,
		tabsLabel,
		onTabSelect,
		answers,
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
		days: number;
		presets: readonly number[];
		busy?: boolean;
		ready?: boolean;
		sourceNotes?: readonly SourceNote[];
		sourceStatus?: string;
		sourceError?: string;
		refresh?: SourceRefresh;
		onWindowChange: (days: number) => void;
		tabs?: readonly RouteTabItem[];
		activeTab?: string;
		tabsLabel?: string;
		onTabSelect?: (id: string) => void;
		answers?: readonly QueryStanding[];
		through?: string | null;
		settledSuffix?: string;
		recordScope?: string;
		shimmerAfterMs?: number;
		clientOnly?: boolean;
		retryWhileLoading?: boolean;
		onRetry?: () => void;
		children: Snippet;
	} = $props();

	const activeTabLabel = $derived(
		tabs && activeTab ? (tabs.find((entry) => entry.id === activeTab)?.label ?? null) : null
	);
</script>

<WindowControlSource
	{route}
	{days}
	{presets}
	{busy}
	{ready}
	{sourceNotes}
	{sourceStatus}
	{sourceError}
	{refresh}
	{activeTabLabel}
	onChange={onWindowChange}
/>
{#if tabs && activeTab && onTabSelect}
	<RouteTabs {tabs} active={activeTab} label={tabsLabel ?? `${route} sections`} onSelect={onTabSelect} />
{/if}
{#if answers !== undefined && shimmerAfterMs !== undefined && onRetry !== undefined}
	<RouteStatus
		{route}
		{answers}
		{days}
		{through}
		{settledSuffix}
		{recordScope}
		{shimmerAfterMs}
		{clientOnly}
		{retryWhileLoading}
		{onRetry}
	>
		{@render children()}
	</RouteStatus>
{:else}
	{@render children()}
{/if}

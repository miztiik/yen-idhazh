<script lang="ts">
	/** Keep route identity, navigation, evidence and one shared window beside the readings. */
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import ConsoleNav from '$lib/components/ConsoleNav.svelte';
	import ConsoleSources from '$lib/components/ConsoleSources.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import WindowControl from '$lib/components/WindowControl.svelte';
	import ChartTooltip from '$lib/console/ChartTooltip.svelte';
	import BackToTop from '$lib/components/BackToTop.svelte';
	import { consoleDestinations } from '$lib/console/console-destinations';
	import { dayKey } from '$lib/charts/viewport';
	import { consoleChromeOf } from '$lib/console/chrome';
	import { consoleHoverReadout, consoleKnobs, routeConsole } from '$lib/console/route-console';
	import { completenessOf, completenessSentence, untilNextUtcDay } from '$lib/console/completeness';
	import { provideWindowSlot, type RouteSourceNotes, type SourceRefresh, type WindowSource } from '$lib/console/window-slot';
	import { createWindowPreference } from '$lib/console/window-preference';
	import { provideNumberFormat } from '$lib/number-format-context';
	import { provideChartLabels, measureChartLabels } from '$lib/charts/label-context';
	import type { ChartLabels } from '$lib/charts/frame';
	import { plural } from '$lib/format';
	import { liveBaseUrl } from '$lib/data/fetched-bytes';

	const RAIL_STORAGE_KEY = 'idhazh:console-rail-collapsed';

	let { data, children } = $props();
	// svelte-ignore state_referenced_locally
	provideNumberFormat(data.number_format);
	const configured = consoleKnobs();
	const hoverEnabled = consoleHoverReadout();
	const siteTitle = $derived(data.ui?.site_title ?? 'Yen Idhazh');
	const routes = $derived(consoleDestinations(data.routes));
	const route = $derived(
		routes.find((entry) => {
			const stem = entry.href.replace(/\/$/, '');
			return page.route.id === stem || (stem !== '/console' && page.route.id?.startsWith(`${stem}/`) === true);
		}) ?? routes[0]
	);
	const active = $derived(route.id);
	const contents = $derived(routeConsole(active).panel_groups.filter((group) => group.title !== ''));
	const chrome = $derived(consoleChromeOf(page.data));
	const explorer = $derived(active === 'data-explorer');

	let chosen = $state(configured.default_window_days);
	let now = $state<number | null>(null);
	let railCollapsed = $state(false);
	let scrolled = $state(false);
	const preference = createWindowPreference(configured.default_window_days, configured.window_presets, (days) => { chosen = days; });
	let handed = $state.raw<WindowSource | null>(null);
	let panelNotes = $state.raw<readonly RouteSourceNotes[]>([]);
	let generation = $state(0);
	let liveGeneration = $state(0);
	provideWindowSlot((source) => { handed = source; }, {
		get days() { return chosen; },
		select: preference.select
	}, () => now === null ? null : dayKey(new Date(now)),
	(includesLive) => generation + (includesLive ? liveGeneration : 0), (notes) => { panelNotes = notes; });
	const windowSource = $derived<WindowSource>(handed !== null && handed.route === active ? handed : {
		route: active, days: chosen, presets: configured.window_presets, busy: false, ready: false,
		onChange: preference.select
	});
	const sourceNotes = $derived([
		...(windowSource.sourceNotes ?? []),
		...panelNotes.flatMap((entry) => entry.route === active ? entry.read() : [])
	]);
	const sourceStatus = $derived(windowSource.sourceStatus ??
		(windowSource.ready && windowSource.busy && sourceNotes.length === 0 ? 'Reading telemetry...' : undefined));
	type RefreshKind = 'all' | 'live';
	let attempt = $state<{ route: WindowSource['route']; kind: RefreshKind } | null>(null);
	let startingRefresh = $state(false);
	let refreshError = $state<{ route: WindowSource['route']; message: string } | null>(null);
	let liveNotice = $state<WindowSource['route'] | null>(null);
	const liveEnabled = liveBaseUrl() !== '';
	const refreshing = $derived(attempt?.route === active);
	const refreshingLive = $derived(refreshing && attempt?.kind === 'live');
	const refreshingAll = $derived(refreshing && attempt?.kind === 'all');
	const refresh = $derived<SourceRefresh | undefined>(explorer ? windowSource.refresh : windowSource.ready ? {
		label: refreshingAll ? 'Refreshing telemetry...' : liveEnabled ? 'Refresh all telemetry' : 'Refresh telemetry',
		busy: refreshingAll, blocked: startingRefresh || refreshing, run: () => void refreshTelemetry('all')
	} : undefined);
	const liveRefresh = $derived<SourceRefresh | undefined>(!explorer && liveEnabled && windowSource.ready ? {
		label: refreshingLive ? 'Checking live telemetry...' : 'Refresh live telemetry',
		busy: refreshingLive, blocked: startingRefresh || refreshing, run: () => void refreshTelemetry('live')
	} : undefined);
	$effect(() => {
		if (!startingRefresh && attempt !== null && (active !== attempt.route || !windowSource.busy)) attempt = null;
	});

	function toggleRail() {
		railCollapsed = !railCollapsed;
		try {
			if (typeof localStorage !== 'undefined') {
				localStorage.setItem(RAIL_STORAGE_KEY, String(railCollapsed));
			}
		} catch (error) {
			console.warn('[console] Navigation rail preference could not be saved.', error);
		}
	}

	async function refreshTelemetry(kind: RefreshKind) {
		const routeId = active;
		if (explorer || startingRefresh || refreshing || !windowSource.ready) return;
		refreshError = null;
		liveNotice = null;
		attempt = { route: routeId, kind };
		startingRefresh = true;
		try {
			const { refreshLiveTelemetry, startAfresh } = await import('$lib/data/ledger');
			if (active !== routeId) return;
			let retired: Promise<void>;
			if (kind === 'live') {
				const checked = await refreshLiveTelemetry();
				if (checked.state !== 'changed') {
					attempt = null;
					if (checked.state === 'unchanged') liveNotice = routeId;
					if (checked.state === 'unavailable') refreshError = {
						route: routeId, message: 'Live telemetry could not be checked. Previous readings may be out of date. Try again.'
					};
					return;
				}
				retired = checked.retired;
				liveGeneration += 1;
			} else {
				retired = startAfresh();
				generation += 1;
			}
			const reading = generation + liveGeneration;
			void retired.catch((error: unknown) => {
				console.warn('[console] Previous telemetry files could not be released.', error);
				if (generation + liveGeneration === reading) refreshError = { route: routeId, message: 'Previous telemetry files could not be released. Reload this page if it slows down.' };
			});
			await tick();
		} catch (error) {
			console.warn('[console] Telemetry refresh could not start.', error);
			refreshError = { route: routeId, message: 'Telemetry refresh could not start. Try again.' };
		} finally {
			startingRefresh = false;
		}
	}

	let labels = $state.raw<ChartLabels | null>(null);
	provideChartLabels(() => labels);

	let heading = $state<HTMLHeadingElement | null>(null);
	let toolbar = $state<HTMLElement | null>(null);
	onMount(() => {
		try {
			if (typeof localStorage !== 'undefined') {
				railCollapsed = localStorage.getItem(RAIL_STORAGE_KEY) === 'true';
			}
		} catch (error) {
			console.warn('[console] Navigation rail preference could not be read.', error);
		}
		const onScroll = () => { scrolled = window.scrollY > 8; };
		onScroll();
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	});
	onMount(() => {
		if (toolbar === null) return;
		const node = toolbar;
		const root = document.documentElement;
		const previous = root.style.getPropertyValue('--console-toolbar-height');
		const measure = () => root.style.setProperty('--console-toolbar-height',
			`${getComputedStyle(node).position === 'sticky' ? node.getBoundingClientRect().height : 0}px`);
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		measure();
		return () => {
			observer.disconnect();
			if (previous) root.style.setProperty('--console-toolbar-height', previous);
			else root.style.removeProperty('--console-toolbar-height');
		};
	});
	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		const look = () => {
			clearTimeout(timer);
			now = Date.now();
			timer = setTimeout(look, untilNextUtcDay(now) + 1000);
		};
		const shown = () => { if (document.visibilityState === 'visible') look(); };
		look();
		document.addEventListener('visibilitychange', shown);
		return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', shown); };
	});
	const completeness = $derived(completenessOf(data.band.finishedAt, now, configured.completeness_grace_days));
</script>

<div class="console-frame" data-surface="operator" data-console-route={active} data-console-chrome={chrome}>
	<span class="console-label-measure" aria-hidden="true" use:measureChartLabels={(value) => { labels = value; }}>0123456789</span>
	<header class="console-topbar console-toolbar" data-site-header data-console-topbar data-scrolled={scrolled ? 'true' : 'false'} bind:this={toolbar}>
		<div class="topbar-left">
			<a href="{base}/" class="wordmark">{siteTitle}</a>
			<span class="crumb-sep" aria-hidden="true">/</span>
			<h1 id="console-route-title" tabindex="-1" bind:this={heading}>
				<span class="route-title-text">{route.label}</span>
			</h1>
			{#if windowSource.activeTabLabel}
				<span class="crumb-sep topbar-subtab-sep" aria-hidden="true">/</span>
				<span class="topbar-subtab" data-console-active-tab>{windowSource.activeTabLabel}</span>
			{/if}
		</div>
		{#if !explorer}
			<div class="topbar-window">
				<span class="utc-chip" id="console-window-line" data-console-window-line>{plural(chosen, 'day', 'days')} (UTC)</span>
				<WindowControl days={windowSource.days} presets={windowSource.presets}
					busy={windowSource.busy} ready={windowSource.ready} onChange={windowSource.onChange} statusId="console-window-line" compact />
			</div>
		{:else}
			<span class="utc-chip" id="console-window-line" data-console-window-line>{plural(chosen, 'day', 'days')} (UTC)</span>
		{/if}
		<div class="topbar-actions">
			<ThemeToggle compact />
		</div>
	</header>
	<span id="console-top" class="console-top-anchor" data-console-scroll-sentinel aria-hidden="true"></span>
	<section class="console-shell" data-rail-collapsed={railCollapsed ? 'true' : 'false'}>
		<ConsoleNav {routes} {active} groups={contents} collapsed={railCollapsed} onToggleCollapse={toggleRail} />
		<div class="console-main">
			{#if !explorer}
				<noscript><p class="console-noscript" data-console-noscript>Published-record charts need JavaScript. Their headings and reserved frames remain below.</p></noscript>
				{#if completeness.kind !== 'complete'}
					<p class="console-completeness" data-console-completeness={completeness.kind}>{completenessSentence(completeness)}</p>
				{/if}
			{/if}
			<div class="console-route-content">{@render children()}</div>
			<ConsoleSources notes={sourceNotes} status={sourceStatus} {refresh} {liveRefresh}
				liveStatus={liveNotice === active ? 'Live snapshot unchanged. Readings were not reloaded.' : undefined}
				error={windowSource.sourceError ?? (refreshError?.route === active ? refreshError.message : undefined)} />
		</div>
		<ChartTooltip enabled={hoverEnabled} />
	</section>
	<BackToTop {heading} />
</div>

<style>
	.console-frame {
		font-family: var(--font-reading);
		font-size: var(--console-body-size);
		line-height: var(--console-body-leading);
		font-weight: var(--console-body-weight);
		letter-spacing: var(--console-body-tracking);
	}
	.console-topbar {
		position: sticky;
		inset-block-start: 0;
		z-index: 30;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-block-size: var(--console-header-min-height);
		margin-inline: calc(-1 * var(--gutter));
		padding: 0.4rem var(--gutter);
		background: var(--color-bg);
		border-block-end: 1px solid var(--color-rule);
		transition: box-shadow var(--dur-fast) var(--ease-standard);
	}
	.console-topbar[data-scrolled='true'] {
		box-shadow: var(--console-topbar-shadow, var(--shadow-sm));
	}
	.topbar-left {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-inline-end: auto;
		min-inline-size: 0;
		overflow: hidden;
	}
	.wordmark {
		display: inline-block;
		flex: none;
		font-family: var(--font-wordmark, var(--font-display));
		font-size: 1.35rem;
		font-weight: 300;
		line-height: 1.1;
		letter-spacing: 0.05em;
		text-decoration: none;
		white-space: nowrap;
		background: var(--gradient-wordmark);
		background-size: 100%;
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	@supports not (background-clip: text) {
		.wordmark {
			background: none;
			color: var(--color-text);
		}
	}
	.crumb-sep {
		flex: none;
		color: var(--color-rule-strong);
		font-weight: 300;
		font-size: 1.1rem;
		user-select: none;
	}
	h1 {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
		min-inline-size: 0;
		font-family: var(--font-display);
		font-size: var(--console-group-title-size);
		line-height: var(--console-group-title-leading);
		font-weight: var(--console-group-title-weight);
		letter-spacing: var(--console-group-title-tracking);
		white-space: nowrap;
	}
	.route-title-text {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.topbar-subtab {
		font-family: var(--font-display);
		font-size: var(--console-panel-title-size);
		line-height: var(--console-panel-title-leading);
		font-weight: var(--console-panel-title-weight);
		color: var(--color-text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.topbar-window {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: none;
	}
	.topbar-actions {
		display: flex;
		align-items: center;
		flex: none;
	}
	.utc-chip {
		color: var(--color-text-tertiary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.console-top-anchor {
		display: block;
		block-size: 1px;
		margin-block-end: -1px;
		pointer-events: none;
	}
	.console-shell {
		display: grid;
		gap: var(--console-content-gap);
		padding-block: var(--console-panel-gap) var(--console-group-gap);
		transition: grid-template-columns var(--dur-fast) var(--ease-standard);
	}
	.console-main, .console-route-content { min-inline-size: 0; }
	.console-main, .console-route-content { isolation: isolate; }
	.console-completeness, .console-noscript {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.console-completeness { margin-block-end: var(--console-control-gap); }
	.console-noscript { padding-block: var(--console-panel-gap); }
	.console-label-measure {
		position: absolute;
		visibility: hidden;
		pointer-events: none;
		inline-size: max-content;
		font-family: var(--font-data);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-weight: var(--console-small-weight);
		letter-spacing: var(--console-small-tracking);
	}
	@media (max-width: 1023px) {
		.console-shell { gap: var(--console-control-gap); padding-block-start: var(--console-control-gap); }
	}
	@media (max-width: 639px) {
		.console-topbar {
			flex-wrap: wrap;
			row-gap: 0.45rem;
			column-gap: 0.4rem;
			padding-block: 0.45rem;
		}
		.topbar-left { order: 1; flex: 1 1 auto; gap: 0.28rem; margin-inline-end: 0; }
		.topbar-actions { order: 2; }
		.topbar-window { order: 3; flex: 1 0 100%; width: 100%; }
		.wordmark { font-size: 1.05rem; letter-spacing: 0.03em; }
		.crumb-sep { font-size: 0.95rem; }
		h1 { font-size: 0.95rem; line-height: 1.25rem; }
		.utc-chip, .topbar-subtab, .topbar-subtab-sep { display: none; }
	}
	@media (min-width: 1024px) {
		.console-shell {
			grid-template-columns: var(--console-rail-width) minmax(0, 1fr);
			align-items: start;
		}
		.console-shell[data-rail-collapsed='true'] {
			grid-template-columns: var(--console-rail-collapsed-width) minmax(0, 1fr);
		}
		.console-frame[data-console-chrome='workbench'] {
			display: flex;
			flex-direction: column;
			flex: 1 1 0;
			min-block-size: min-content;
		}
		.console-frame[data-console-chrome='workbench'] .console-topbar { flex: none; }
		.console-frame[data-console-chrome='workbench'] .console-shell {
			flex: 1 1 0;
			min-block-size: min-content;
			align-items: stretch;
		}
		[data-console-chrome='workbench'] .console-main {
			display: flex;
			flex-direction: column;
			min-block-size: min-content;
		}
		[data-console-chrome='workbench'] .console-route-content {
			display: flex;
			flex-direction: column;
			flex: 1 1 0;
			min-block-size: min-content;
		}
	}
</style>

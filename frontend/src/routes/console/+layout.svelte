<script lang="ts">
	/** Keep route identity, navigation, evidence and one shared window beside the readings. */
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import ConsoleNav from '$lib/components/ConsoleNav.svelte';
	import ConsoleSources from '$lib/components/ConsoleSources.svelte';
	import WindowControl from '$lib/components/WindowControl.svelte';
	import ChartTooltip from '$lib/console/ChartTooltip.svelte';
	import BackToTop from '$lib/components/BackToTop.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { ROUTE_GLYPHS } from '$lib/console/route-glyph';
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

	let { data, children } = $props();
	// svelte-ignore state_referenced_locally
	provideNumberFormat(data.number_format);
	const configured = consoleKnobs();
	const hoverEnabled = consoleHoverReadout();
	const routes = $derived(consoleDestinations(data.routes));
	const route = $derived(routes.find((entry) => entry.href.replace(/\/$/, '') === page.route.id) ?? routes[0]);
	const active = $derived(route.id);
	const contents = $derived(routeConsole(active).panel_groups.filter((group) => group.title !== ''));
	const chrome = $derived(consoleChromeOf(page.data));
	const explorer = $derived(active === 'data-explorer');

	let chosen = $state(configured.default_window_days);
	let now = $state<number | null>(null);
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

<section class="console-shell" data-surface="operator" data-console-route={active} data-console-chrome={chrome}>
	<span class="console-label-measure" aria-hidden="true" use:measureChartLabels={(value) => { labels = value; }}>0123456789</span>
	<ConsoleNav {routes} {active} groups={contents} />
	<div class="console-main">
		<span id="console-top" class="console-top-anchor" aria-hidden="true"></span>
		<div class="console-toolbar" bind:this={toolbar}>
		<header class="console-route-head">
			<h1 id="console-route-title" tabindex="-1" bind:this={heading}>
				<span class="page-glyph" data-route-glyph={ROUTE_GLYPHS[active]}><Icon id={ROUTE_GLYPHS[active]} /></span>
				{route.label}
			</h1>
			{#if !explorer}
				<WindowControl days={windowSource.days} presets={windowSource.presets}
					busy={windowSource.busy} ready={windowSource.ready} onChange={windowSource.onChange} statusId="console-window-line" compact />
			{/if}
			<BackToTop {heading} />
		</header>
		<p class="console-window-line" id="console-window-line" data-console-window-line>Window: {plural(chosen, 'day', 'days')} (UTC)</p>
		</div>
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

<style>
	.console-shell {
		display: grid;
		gap: var(--console-content-gap);
		padding-block: var(--console-panel-gap) var(--console-group-gap);
		font-family: var(--font-reading);
		font-size: var(--console-body-size);
		line-height: var(--console-body-leading);
		font-weight: var(--console-body-weight);
		letter-spacing: var(--console-body-tracking);
	}
	.console-main, .console-route-content { min-inline-size: 0; }
	.console-main, .console-route-content { isolation: isolate; }
	.console-top-anchor { display: block; block-size: 0; }
	.console-toolbar {
		position: sticky;
		inset-block-start: 0;
		z-index: 1;
		padding-block: var(--console-control-gap);
		border-block-end: 1px solid var(--color-rule);
		background: var(--color-bg);
	}
	[data-console-chrome='workbench'] .console-route-head { grid-template-columns: minmax(0, 1fr) auto; }
	.console-window-line {
		margin: var(--console-control-padding-block) 0 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.console-route-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		justify-content: space-between;
		gap: var(--console-control-gap) var(--console-panel-gap);
	}
	h1 {
		display: flex;
		align-items: center;
		gap: var(--console-control-gap);
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--console-page-title-size);
		line-height: var(--console-page-title-leading);
		font-weight: var(--console-page-title-weight);
		letter-spacing: var(--console-page-title-tracking);
	}
	.page-glyph { display: flex; flex: none; inline-size: var(--console-page-title-leading); block-size: var(--console-page-title-leading); color: var(--color-accent); }
	.page-glyph :global(svg) { inline-size: 100%; block-size: 100%; }
	.console-completeness, .console-noscript {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.console-completeness { margin-block-start: var(--console-control-gap); }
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
		@media (max-width: 639px) {
			h1 { font-size: var(--console-panel-title-size); line-height: var(--console-panel-title-leading); }
			.page-glyph { inline-size: var(--console-panel-title-leading); block-size: var(--console-panel-title-leading); }
		}
	}
	@media (min-width: 1024px) {
		.console-shell { grid-template-columns: var(--console-rail-width) minmax(0, 1fr); align-items: start; }
		.console-shell[data-console-chrome='workbench'] { flex: 1 1 0; min-block-size: min-content; align-items: stretch; }
		[data-console-chrome='workbench'] .console-main { display: flex; flex-direction: column; min-block-size: min-content; }
		[data-console-chrome='workbench'] .console-toolbar { position: static; border: 0; }
		[data-console-chrome='workbench'] .console-route-content { display: flex; flex-direction: column; flex: 1 1 0; min-block-size: min-content; }
		[data-console-chrome='workbench'] .console-route-head { padding-block-end: var(--console-control-gap); }
	}
</style>

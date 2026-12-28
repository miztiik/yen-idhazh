<script lang="ts">
	/** Keep route identity, navigation, evidence and one shared window beside the readings. */
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import ConsoleNav from '$lib/components/ConsoleNav.svelte';
	import ConsoleRouteSheet from '$lib/components/ConsoleRouteSheet.svelte';
	import ConsoleSources from '$lib/components/ConsoleSources.svelte';
	import ConsoleWindowPopover from '$lib/components/ConsoleWindowPopover.svelte';
	import HorizonBeam from '$lib/components/HorizonBeam.svelte';
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import SiteMenu from '$lib/components/SiteMenu.svelte';
	import WindowControl from '$lib/components/WindowControl.svelte';
	import ChartTooltip from '$lib/console/ChartTooltip.svelte';
	import SiteFooter from '$lib/components/SiteFooter.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { hideOnScroll } from '$lib/hide-on-scroll';
	import { consoleDestinations } from '$lib/console/console-destinations';
	import { judgementGroupHref } from '$lib/console/judgement/tabs';
	import { machineGroupHref } from '$lib/console/machine/tabs';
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
	const chat = $derived(data.ui?.chat_page === true);
	const routes = $derived(consoleDestinations(data.routes));
	const route = $derived(
		routes.find((entry) => {
			const stem = entry.href.replace(/\/$/, '');
			return page.route.id === stem || (stem !== '/console' && page.route.id?.startsWith(`${stem}/`) === true);
		}) ?? routes[0]
	);
	const active = $derived(route.id);
	const contents = $derived.by(() => {
		const groups = routeConsole(active).panel_groups.filter((group) => group.title !== '');
		if (active === 'judgement') return groups.map((group) => ({ ...group, href: judgementGroupHref(group.id, base) }));
		if (active !== 'machine') return groups;
		return groups.map((group) => ({ ...group, href: machineGroupHref(group.id, groups, base) }));
	});
	const chrome = $derived(consoleChromeOf(page.data));
	const explorer = $derived(active === 'data-explorer');

	let chosen = $state(configured.default_window_days);
	let now = $state<number | null>(null);
	const utcDay = $derived(now === null ? null : dayKey(new Date(now)));
	let railCollapsed = $state(false);
	let scrolled = $state(false);
	let isBelowDesktop = $state(false);
	let routeSheetOpen = $state(false);
	let windowPopoverOpen = $state(false);
	let routeTrigger = $state<HTMLButtonElement | null>(null);
	let windowTrigger = $state<HTMLButtonElement | null>(null);
	const preference = createWindowPreference(configured.default_window_days, configured.window_presets, (days) => { chosen = days; });
	let handed = $state.raw<WindowSource | null>(null);
	let panelNotes = $state.raw<readonly RouteSourceNotes[]>([]);
	let generation = $state(0);
	let liveGeneration = $state(0);
	provideWindowSlot((source) => { handed = source; }, {
		get days() { return chosen; },
		select: preference.select
	}, () => utcDay,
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

	function openRouteSheet() {
		windowPopoverOpen = false;
		routeSheetOpen = !routeSheetOpen;
	}

	function closeRouteSheet(options?: { restoreFocus?: boolean }) {
		routeSheetOpen = false;
		if (options?.restoreFocus) routeTrigger?.focus();
	}

	function toggleWindowPopover() {
		routeSheetOpen = false;
		windowPopoverOpen = !windowPopoverOpen;
	}

	function closeWindowPopover(options?: { restoreFocus?: boolean }) {
		windowPopoverOpen = false;
		if (options?.restoreFocus) windowTrigger?.focus();
	}

	$effect(() => {
		void active;
		routeSheetOpen = false;
		windowPopoverOpen = false;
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
		const desktopQuery = window.matchMedia('(max-width: 1023px)');
		const phoneQuery = window.matchMedia('(max-width: 639px)');
		const syncDesktop = () => {
			isBelowDesktop = desktopQuery.matches;
			if (!desktopQuery.matches) routeSheetOpen = false;
		};
		const syncPhone = () => {
			if (!phoneQuery.matches) windowPopoverOpen = false;
		};
		syncDesktop();
		syncPhone();
		desktopQuery.addEventListener('change', syncDesktop);
		phoneQuery.addEventListener('change', syncPhone);
		return () => {
			window.removeEventListener('scroll', onScroll);
			desktopQuery.removeEventListener('change', syncDesktop);
			phoneQuery.removeEventListener('change', syncPhone);
		};
	});
	// Sticky parts sit under the bar while it shows; a jump to a panel always leaves room for it.
	function followBar() {
		if (toolbar === null) return;
		const root = document.documentElement;
		const height = getComputedStyle(toolbar).position === 'sticky' ? toolbar.getBoundingClientRect().height : 0;
		root.style.setProperty('--console-bar-height', `${height}px`);
		root.style.setProperty('--console-toolbar-height', `${toolbar.hasAttribute('data-away') ? 0 : height}px`);
	}
	onMount(() => {
		if (toolbar === null) return;
		const root = document.documentElement;
		const observer = new ResizeObserver(followBar);
		observer.observe(toolbar);
		followBar();
		return () => {
			observer.disconnect();
			root.style.removeProperty('--console-bar-height');
			root.style.removeProperty('--console-toolbar-height');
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
	<header class="console-topbar console-toolbar" data-site-header data-console-topbar data-scrolled={scrolled ? 'true' : 'false'} bind:this={toolbar} use:hideOnScroll={{ isEnabled: () => !explorer, onChange: followBar }}>
		<div class="topbar-left">
			<SiteMenu chatPage={chat} />
			<a href="{base}/" class="wordmark">{siteTitle}</a>
			<span class="crumb-rule" aria-hidden="true"></span>
			<h1 id="console-route-title" class="route-heading" tabindex="-1">
				<span class="route-title-text">{route.label}</span>
			</h1>
			<button
				type="button"
				class="topbar-pill route-pill"
				data-mobile-route-trigger
				aria-haspopup="dialog"
				aria-expanded={routeSheetOpen}
				aria-controls="console-route-sheet"
				aria-label={`Route: ${route.label}. Open console navigation`}
				bind:this={routeTrigger}
				onclick={openRouteSheet}
			>
				<span class="pill-label">{route.label}</span>
				<span class="pill-chevron" aria-hidden="true"><Icon id="choice-list" size={13} /></span>
			</button>
			{#if windowSource.activeTabLabel && windowSource.activeTabLabel !== route.label}
				<span class="crumb-sep topbar-subtab-sep" aria-hidden="true">/</span>
				<span class="topbar-subtab" data-console-active-tab>{windowSource.activeTabLabel}</span>
			{/if}
		</div>
		{#if !explorer}
			<div class="topbar-window">
				<span class="utc-chip" id="console-window-line" data-console-window-line>{plural(chosen, 'day', 'days')} (UTC)</span>
				{#if !windowPopoverOpen}
					<WindowControl days={windowSource.days} presets={windowSource.presets}
						busy={windowSource.busy} ready={windowSource.ready} onChange={windowSource.onChange} statusId="console-window-line" compact />
				{/if}
			</div>
		{:else}
			<span class="utc-chip" id="console-window-line" data-console-window-line>{plural(chosen, 'day', 'days')} (UTC)</span>
		{/if}
		<div class="topbar-actions">
			{#if !explorer}
				<button
					type="button"
					class="topbar-pill window-pill"
					data-mobile-window-trigger
					data-window-days={windowSource.days}
					data-window-busy={windowSource.busy ? 'true' : 'false'}
					aria-haspopup="dialog"
					aria-expanded={windowPopoverOpen}
					aria-controls="console-window-popover"
					aria-label={`Time window: ${plural(chosen, 'day', 'days')} (UTC). Change time window`}
					disabled={!windowSource.ready}
					bind:this={windowTrigger}
					onclick={toggleWindowPopover}
				>
					<span class="tabular-nums">{chosen}D</span>
					<span class="pill-chevron" aria-hidden="true"><Icon id="choice-list" size={13} /></span>
				</button>
			{/if}
			{#if chat}
				<a href="{base}/curious-chat/" class="topbar-chat"><ChatGlyph size={20} /> Curious chat</a>
			{/if}
		</div>
		<HorizonBeam active={windowSource.busy} placement="bottom" thicknessPx={2} reducedOpacity={0.55} />
	</header>
	{#if !explorer}
		<ConsoleWindowPopover
			open={windowPopoverOpen}
			days={windowSource.days}
			presets={windowSource.presets}
			busy={windowSource.busy}
			ready={windowSource.ready}
			onSelect={windowSource.onChange}
			onClose={closeWindowPopover}
		/>
	{/if}
	<ConsoleRouteSheet
		open={routeSheetOpen}
		{routes}
		{active}
		groups={contents}
		onClose={closeRouteSheet}
	/>
	<noscript>
		<style>
			@media (max-width: 1023px) {
				[data-console-rail] { display: block !important; }
				[data-mobile-route-trigger], [data-mobile-window-trigger] { display: none !important; }
				#console-route-title {
					position: static !important;
					width: auto !important;
					height: auto !important;
					margin: 0 !important;
					overflow: visible !important;
					clip: auto !important;
					clip-path: none !important;
					white-space: nowrap !important;
				}
			}
		</style>
	</noscript>
	<span class="console-top-anchor" data-console-scroll-sentinel aria-hidden="true"></span>
	<section class="console-shell" data-rail-collapsed={railCollapsed ? 'true' : 'false'}>
		{#if !isBelowDesktop}
			<ConsoleNav {routes} {active} groups={contents} collapsed={railCollapsed} onToggleCollapse={toggleRail} />
		{/if}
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
		<!-- Inside the menu's grid, so the menu stays put to the end of the page. -->
		{#if data.ui}
			<SiteFooter operator repoUrl={data.ui.repo_url} />
		{/if}
		<ChartTooltip enabled={hoverEnabled} />
	</section>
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
		padding: 0.4rem var(--gutter);
		background: var(--color-bg);
		border-block-end: 1px solid var(--color-rule);
		transition:
			box-shadow var(--dur-fast) var(--ease-standard),
			transform var(--dur-base) var(--ease-standard);
	}
	.console-topbar:global([data-away]) {
		transform: translateY(-100%);
		box-shadow: none;
	}
	.console-topbar:focus-within {
		transform: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.console-topbar {
			transition: none;
		}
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
	/* The bar stays within one short row, so the menu takes a smaller box here. */
	.console-topbar :global(.menu-button) {
		inline-size: 2.25rem;
		block-size: 2.25rem;
	}
	.crumb-rule {
		flex: none;
		align-self: stretch;
		border-inline-start: 1px solid var(--color-rule-strong);
	}
	.topbar-chat {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		white-space: nowrap;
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
		gap: 0.4rem;
		flex: none;
	}
	.topbar-pill {
		position: relative;
		display: none;
		align-items: center;
		gap: 0.25rem;
		block-size: 2rem;
		min-inline-size: 0;
		padding: 0 0.55rem 0 0.65rem;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 0.8125rem;
		line-height: 1;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		transition:
			border-color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard);
	}
	.topbar-pill::after {
		content: '';
		position: absolute;
		inset: -6px -4px;
	}
	.topbar-pill:hover:not(:disabled) {
		border-color: var(--color-rule-strong);
		background: var(--color-surface-raised);
	}
	.topbar-pill:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.pill-label {
		overflow: hidden;
		text-overflow: ellipsis;
		max-inline-size: 11rem;
	}
	.pill-chevron {
		display: inline-flex;
		align-items: center;
		flex: none;
		color: var(--color-text-secondary);
		transition: transform var(--dur-fast) var(--ease-standard);
	}
	.topbar-pill[aria-expanded='true'] .pill-chevron {
		transform: rotate(180deg);
	}
	.window-pill {
		font-family: var(--font-data);
		padding: 0 0.45rem 0 0.6rem;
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
		column-gap: var(--console-content-gap);
		max-inline-size: var(--frame-content-width);
		padding-block-start: var(--console-panel-gap);
		transition: grid-template-columns var(--dur-fast) var(--ease-standard);
	}
	.console-main, .console-route-content { min-inline-size: 0; }
	.console-main, .console-route-content { isolation: isolate; }
	.console-main { padding-inline: var(--gutter); padding-block-end: var(--console-group-gap); }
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
		.topbar-chat { display: none; }
		.console-shell { padding-block-start: var(--console-control-gap); }
		.console-shell :global([data-console-rail]) { display: none; margin-inline: var(--gutter); margin-block-end: var(--console-control-gap); }
		.route-heading {
			position: absolute;
			width: 1px;
			height: 1px;
			padding: 0;
			margin: -1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.route-pill { display: inline-flex; }
	}
	@media (max-width: 639px) {
		.console-topbar {
			flex-wrap: nowrap;
			gap: 0.4rem;
			min-block-size: 3rem;
			padding: 0.375rem var(--gutter);
		}
		.topbar-left { flex: 1 1 auto; gap: 0.3rem; margin-inline-end: 0; }
		.wordmark { font-size: 0.97rem; letter-spacing: 0.02em; }
		.crumb-sep { font-size: 0.9rem; }
		.crumb-rule { display: none; }
		.pill-label { max-inline-size: min(8.75rem, 36vw); }
		.topbar-window, .utc-chip, .topbar-subtab, .topbar-subtab-sep { display: none; }
		.window-pill { display: inline-flex; }
	}
	@media (min-width: 1024px) {
		/* The rail runs from the toolbar to the window edge, so the page's
		   block padding belongs to the column beside it, and the footer sits
		   under that column only. */
		.console-shell {
			grid-template-columns: var(--console-rail-width) minmax(0, 1fr);
			grid-template-rows: 1fr auto;
			align-items: start;
			padding-block-start: 0;
		}
		.console-shell[data-rail-collapsed='true'] {
			grid-template-columns: var(--console-rail-collapsed-width) minmax(0, 1fr);
		}
		.console-shell :global([data-console-rail]) { grid-row: 1 / -1; }
		.console-shell :global([data-site-footer]) {
			grid-column: 2;
			margin-inline-start: calc(-1 * var(--console-content-gap));
		}
		.console-main {
			padding-block-start: var(--console-panel-gap);
			padding-inline: 0 var(--console-content-gap);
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

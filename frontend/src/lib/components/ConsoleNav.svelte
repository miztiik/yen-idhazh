<script lang="ts">
	/** Labelled route and group navigation stays beside the evidence on a wide screen. */
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import type { ConsoleDestination, ConsoleDestinationId } from '$lib/console/console-destinations';
	import { ROUTE_GLYPHS } from '$lib/console/route-glyph';
	import type { MachineGroupHref } from '$lib/console/machine/tabs';
	import { computeActiveSection } from '$lib/console/track-active-section';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		routes,
		active,
		groups = [],
		collapsed = false,
		onToggleCollapse
	}: {
		routes: ConsoleDestination[];
		active: ConsoleDestinationId;
		groups?: readonly { id: string; title: string; href?: MachineGroupHref }[];
		collapsed?: boolean;
		onToggleCollapse?: () => void;
	} = $props();

	let expanded = $state(true);
	let wide = $state(false);
	let rail = $state<HTMLElement | null>(null);
	let activeGroup = $state<string | null>(null);
	let lockedGroup: string | null = null;
	let lockTimer: ReturnType<typeof setTimeout> | null = null;
	let spyFrame = 0;

	$effect(() => {
		activeGroup = groups[0]?.id ?? null;
		lockedGroup = null;
		if (lockTimer !== null) {
			clearTimeout(lockTimer);
			lockTimer = null;
		}
	});

	function readToolbarHeight(): number {
		const raw = getComputedStyle(document.documentElement).getPropertyValue('--console-toolbar-height');
		const parsed = parseFloat(raw);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : 52;
	}

	function updateActiveSection() {
		if (groups.length === 0) {
			activeGroup = null;
			return;
		}
		const sections = groups.flatMap((group) => {
			const node = document.getElementById(group.id);
			return node === null ? [] : [{ id: group.id, top: node.getBoundingClientRect().top }];
		});
		if (sections.length === 0) return;
		activeGroup = computeActiveSection({
			sections,
			thresholdPx: readToolbarHeight() + 44,
			viewportHeight: window.innerHeight,
			scrollY: window.scrollY,
			documentHeight: document.documentElement.scrollHeight,
			lockedId: lockedGroup
		});
	}

	function scheduleSpy() {
		if (spyFrame !== 0) return;
		spyFrame = requestAnimationFrame(() => {
			spyFrame = 0;
			updateActiveSection();
		});
	}

	function unlockSpy() {
		lockedGroup = null;
		if (lockTimer !== null) {
			clearTimeout(lockTimer);
			lockTimer = null;
		}
	}

	function onSelectGroup(id: string) {
		lockedGroup = id;
		activeGroup = id;
		if (lockTimer !== null) clearTimeout(lockTimer);
		lockTimer = setTimeout(() => {
			lockedGroup = null;
			lockTimer = null;
			scheduleSpy();
		}, 750);
		closeMenu();
	}

	onMount(() => {
		let initialized = false;
		const sync = () => {
			if (rail === null) return;
			const next = getComputedStyle(rail).position === 'sticky';
			if (!initialized || next !== wide) {
				wide = next;
				expanded = next;
				initialized = true;
			}
			scheduleSpy();
		};
		sync();
		window.addEventListener('resize', sync, { passive: true });
		window.addEventListener('scroll', scheduleSpy, { passive: true });
		window.addEventListener('wheel', unlockSpy, { passive: true });
		window.addEventListener('touchmove', unlockSpy, { passive: true });
		return () => {
			window.removeEventListener('resize', sync);
			window.removeEventListener('scroll', scheduleSpy);
			window.removeEventListener('wheel', unlockSpy);
			window.removeEventListener('touchmove', unlockSpy);
			if (spyFrame !== 0) cancelAnimationFrame(spyFrame);
			if (lockTimer !== null) clearTimeout(lockTimer);
		};
	});

	function closeMenu() { if (!wide) expanded = false; }
</script>

<aside class="console-rail" data-console-rail data-rail-collapsed={collapsed ? 'true' : 'false'} bind:this={rail}>
	<details class="rail-menu" bind:open={expanded}>
		<summary>
			<span>Console menu</span>
			<span class="summary-chevron" aria-hidden="true"><Icon id="choice-list" size={16} /></span>
		</summary>
		<nav aria-label="Console sections" data-console-nav>
			<ul class="routes">
				{#each routes as route (route.id)}
					<li>
						<a class="route-link" href="{base}{route.href}" title={collapsed ? route.label : route.description}
							aria-current={route.id === active ? 'page' : undefined}
							data-console-tab={route.id} data-console-tab-active={route.id === active ? 'true' : null}
							onclick={closeMenu}>
							<span class="route-glyph" data-route-glyph={ROUTE_GLYPHS[route.id]}><Icon id={ROUTE_GLYPHS[route.id]} size={16} /></span>
							<span class="route-label">{route.label}</span>
						</a>
						{#if route.id === active && groups.length > 0}
							<nav class="group-links" aria-label="On this page" data-console-contents>
								<ul>
									{#each groups as group (group.id)}
										<li>
											<a href={group.href ?? `#${group.id}`}
												data-console-contents-link={group.id}
												data-active={activeGroup === group.id ? 'true' : 'false'}
												aria-current={activeGroup === group.id ? 'location' : undefined}
												onclick={() => onSelectGroup(group.id)}>{group.title}</a>
										</li>
									{/each}
								</ul>
							</nav>
						{/if}
					</li>
				{/each}
			</ul>
		</nav>
	</details>
	{#if onToggleCollapse}
		<div class="rail-foot-wrap">
			<button
				type="button"
				class="rail-foot-toggle"
				data-console-rail-toggle
				aria-expanded={!collapsed}
				aria-label={collapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
				title={collapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
				onclick={onToggleCollapse}
			>
				<span class="route-glyph" aria-hidden="true">
					<Icon id={collapsed ? 'panel-left-open' : 'panel-left-close'} size={16} />
				</span>
				<span class="rail-foot-label">Collapse</span>
			</button>
		</div>
	{/if}
</aside>

<style>
	.console-rail { min-inline-size: 0; }
	.rail-menu {
		padding: var(--console-control-padding-block);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface);
	}
	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		list-style: none;
		min-block-size: var(--console-control-min-height);
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		color: var(--color-text);
		font-size: var(--console-control-size);
		line-height: var(--console-control-leading);
		font-weight: var(--console-control-weight);
		cursor: pointer;
	}
	summary::-webkit-details-marker { display: none; }
	.summary-chevron {
		display: inline-flex;
		align-items: center;
		color: var(--color-text-secondary);
		transition: transform var(--dur-fast) var(--ease-standard);
	}
	.rail-menu[open] > summary .summary-chevron { transform: rotate(180deg); }
	ul { list-style: none; margin: 0; padding: 0; }
	.routes { display: grid; gap: 0.2rem; }
	.route-link {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: var(--console-control-gap);
		inline-size: 100%;
		min-block-size: 2.25rem;
		padding: 0.3rem 0.55rem;
		border: 0;
		border-radius: var(--console-control-radius);
		color: var(--color-text-secondary);
		font-size: var(--console-control-size);
		line-height: var(--console-control-leading);
		font-weight: 400;
		letter-spacing: var(--console-control-tracking);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		transition:
			background var(--dur-fast) var(--ease-standard),
			color var(--dur-fast) var(--ease-standard);
	}
	.route-link:hover { background: var(--console-sub-active-bg); color: var(--color-text); }
	.route-link[aria-current='page'] {
		background: var(--console-selected);
		color: var(--color-text);
		font-weight: 500;
	}
	.route-link[aria-current='page'] .route-glyph { color: var(--color-accent); }
	.route-link[aria-current='page']::before {
		content: '';
		position: absolute;
		inset-inline-start: 0;
		inset-block: 0.35rem;
		inline-size: 3px;
		border-radius: 2px;
		background: var(--color-accent);
	}
	.route-glyph { display: inline-flex; align-items: center; justify-content: center; flex: none; }
	.route-label { overflow: hidden; text-overflow: ellipsis; }
	.group-links {
		margin: 0.3rem 0 0.45rem 0.7rem;
		padding: 0 0 0 0.6rem;
		border-inline-start: 1px solid var(--color-rule);
	}
	.group-links ul { display: grid; gap: 0.15rem; }
	.group-links a {
		position: relative;
		display: block;
		padding: 0.26rem 0.48rem;
		border-radius: var(--console-control-radius);
		color: var(--color-text-tertiary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		text-decoration: none;
		transition:
			color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard);
	}
	.group-links a:hover {
		color: var(--color-text);
		background: var(--console-sub-active-bg);
	}
	.group-links a[data-active='true'] {
		color: var(--color-text);
		font-weight: 500;
		background: var(--console-selected-bg);
	}
	.group-links a[data-active='true']::before {
		content: '';
		position: absolute;
		inset-inline-start: -0.66rem;
		inset-block: 0.3rem;
		inline-size: 2px;
		background: var(--color-accent);
	}
	.rail-foot-wrap { display: none; }

	@media (min-width: 1024px) {
		/* A fixed height, not a stretched one: the rail keeps one size while
		   panels load, and it stays put under the toolbar as they scroll. */
		.console-rail {
			position: sticky;
			inset-block-start: var(--console-toolbar-height, var(--console-header-min-height));
			block-size: calc(100dvh - var(--console-toolbar-height, var(--console-header-min-height)));
			display: flex;
			flex-direction: column;
			overflow-y: auto;
			overscroll-behavior-y: contain;
			scrollbar-width: thin;
			padding: 0.65rem 0.5rem;
			border-inline-end: 1px solid var(--color-rule);
			background: var(--color-surface-sunken);
		}
		/* A workbench fills exactly the window, so its rail takes the row's
		   height instead of adding its own and pushing the footer off. */
		:global([data-console-chrome='workbench']) .console-rail { block-size: auto; }
		.rail-menu {
			padding: 0;
			margin-block-end: 0.45rem;
			border: 0;
			border-radius: 0;
			background: transparent;
		}
		summary { display: none; }
		.rail-foot-wrap {
			display: block;
			margin-block-start: auto;
			padding-block-start: 0.45rem;
			border-block-start: 1px solid var(--color-rule);
		}
		.rail-foot-toggle {
			display: flex;
			align-items: center;
			justify-content: flex-start;
			gap: var(--console-control-gap);
			inline-size: 100%;
			min-block-size: 2.25rem;
			padding: 0.3rem 0.55rem;
			border: 0;
			border-radius: var(--console-control-radius);
			background: transparent;
			color: var(--color-text-tertiary);
			font-size: var(--console-control-size);
			line-height: 1;
			font-weight: 400;
			white-space: nowrap;
			overflow: hidden;
			cursor: pointer;
			transition:
				color var(--dur-fast) var(--ease-standard),
				background var(--dur-fast) var(--ease-standard);
		}
		.rail-foot-toggle:hover {
			color: var(--color-text);
			background: var(--console-sub-active-bg);
		}
		.console-rail[data-rail-collapsed='true'] .route-link,
		.console-rail[data-rail-collapsed='true'] .rail-foot-toggle {
			justify-content: center;
			padding-inline: 0;
		}
		.console-rail[data-rail-collapsed='true'] .route-label,
		.console-rail[data-rail-collapsed='true'] .group-links,
		.console-rail[data-rail-collapsed='true'] .rail-foot-label {
			display: none;
		}
	}
</style>

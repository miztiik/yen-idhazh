<script lang="ts">
	/** Present console routes and on-page section anchors in an accessible thumb-zone bottom sheet below 1024px. */
	import { tick } from 'svelte';
	import { base } from '$app/paths';
	import type { ConsoleDestination, ConsoleDestinationId } from '$lib/console/console-destinations';
	import { ROUTE_GLYPHS } from '$lib/console/route-glyph';
	import type { MachineGroupHref } from '$lib/console/machine/tabs';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		open,
		routes,
		active,
		groups = [],
		onClose
	}: {
		open: boolean;
		routes: ConsoleDestination[];
		active: ConsoleDestinationId;
		groups?: readonly { id: string; title: string; href?: MachineGroupHref }[];
		onClose: (options?: { restoreFocus?: boolean }) => void;
	} = $props();

	let sheetEl = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!open) return;
		void tick().then(() => {
			const current = sheetEl?.querySelector<HTMLElement>('[aria-current="page"]');
			const fallback = sheetEl?.querySelector<HTMLElement>('[data-route-sheet-close]');
			(current ?? fallback)?.focus();
		});
	});

	function handleKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose({ restoreFocus: true });
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="sheet-backdrop"
		data-route-sheet-backdrop
		aria-hidden="true"
		onclick={() => onClose({ restoreFocus: true })}
	></div>
	<div
		id="console-route-sheet"
		class="route-sheet"
		role="dialog"
		aria-modal="true"
		aria-labelledby="console-route-sheet-title"
		data-console-route-sheet
		bind:this={sheetEl}
	>
		<div class="sheet-grab" aria-hidden="true"></div>
		<header class="sheet-head">
			<h2 id="console-route-sheet-title" class="sheet-title">Console</h2>
			<button
				type="button"
				class="sheet-done"
				data-route-sheet-close
				onclick={() => onClose({ restoreFocus: true })}
			>
				Done
			</button>
		</header>
		<div class="sheet-body">
			<nav aria-label="Console sections" data-console-nav>
				<ul class="sheet-routes">
					{#each routes as route (route.id)}
						<li>
							<a
								class="sheet-route-link"
								href="{base}{route.href}"
								aria-current={route.id === active ? 'page' : undefined}
								data-console-tab={route.id}
								data-console-tab-active={route.id === active ? 'true' : null}
								onclick={() => onClose({ restoreFocus: false })}
							>
								<span class="sheet-glyph" data-route-glyph={ROUTE_GLYPHS[route.id]} aria-hidden="true">
									<Icon id={ROUTE_GLYPHS[route.id]} size={16} />
								</span>
								<span class="sheet-label">{route.label}</span>
							</a>
							{#if route.id === active && groups.length > 0}
								<nav class="sheet-groups" aria-label="On this page" data-console-contents>
									<p class="sheet-groups-label">On this page</p>
									<ul>
										{#each groups as group (group.id)}
											<li>
												<a
													href={group.href ?? `#${group.id}`}
													data-console-contents-link={group.id}
													onclick={() => onClose({ restoreFocus: false })}
												>
													{group.title}
												</a>
											</li>
										{/each}
									</ul>
								</nav>
							{/if}
						</li>
					{/each}
				</ul>
			</nav>
		</div>
	</div>
{/if}

<style>
	.sheet-backdrop {
		position: fixed;
		inset: 0;
		z-index: 50;
		background: rgba(0, 0, 0, 0.45);
	}

	.route-sheet {
		position: fixed;
		inset-inline: 0;
		inset-block-end: 0;
		z-index: 51;
		display: flex;
		flex-direction: column;
		max-block-size: 72dvh;
		border-radius: 1rem 1rem 0 0;
		border-block-start: 1px solid var(--color-rule-strong);
		background: var(--color-surface);
		box-shadow: var(--shadow-lg);
		padding-block-end: env(safe-area-inset-bottom, 0px);
	}

	.sheet-grab {
		flex: none;
		inline-size: 2.25rem;
		block-size: 4px;
		margin: 0.5rem auto 0.15rem;
		border-radius: var(--radius-full);
		background: var(--color-rule-strong);
	}

	.sheet-head {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.25rem 0.9rem 0.55rem;
		border-block-end: 1px solid var(--color-rule);
	}

	.sheet-title {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--console-panel-title-size);
		line-height: var(--console-panel-title-leading);
		font-weight: 500;
		color: var(--color-text);
	}

	.sheet-done {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: 2.25rem;
		padding: 0.25rem 0.85rem;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface-raised);
		color: var(--color-text);
		font-size: var(--console-control-size);
		font-weight: 500;
		cursor: pointer;
	}

	.sheet-done:hover {
		border-color: var(--color-rule-strong);
		background: var(--console-sub-active-bg);
	}

	.sheet-body {
		flex: 1 1 auto;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0.5rem 0.75rem 0.9rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.sheet-routes {
		display: grid;
		gap: 0.2rem;
	}

	.sheet-route-link {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.65rem;
		min-block-size: 2.75rem;
		padding: 0.45rem 0.75rem;
		border-radius: var(--console-control-radius);
		color: var(--color-text-secondary);
		font-size: var(--console-body-size);
		line-height: var(--console-body-leading);
		text-decoration: none;
	}

	.sheet-route-link:hover {
		background: var(--console-sub-active-bg);
		color: var(--color-text);
	}

	.sheet-route-link[aria-current='page'] {
		background: var(--console-selected);
		color: var(--color-text);
		font-weight: 500;
	}
	.sheet-route-link[aria-current='page'] .sheet-glyph { color: var(--color-accent); }

	.sheet-route-link[aria-current='page']::before {
		content: '';
		position: absolute;
		inset-inline-start: 0;
		inset-block: 0.45rem;
		inline-size: 3px;
		border-radius: 2px;
		background: var(--color-accent);
	}

	.sheet-glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
	}

	.sheet-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sheet-groups {
		margin: 0.25rem 0 0.5rem 0.9rem;
		padding-inline-start: 0.75rem;
		border-inline-start: 1px solid var(--color-rule);
	}

	.sheet-groups-label {
		margin: 0 0 0.2rem;
		padding-inline: 0.5rem;
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-tertiary);
	}

	.sheet-groups ul {
		display: grid;
		gap: 0.1rem;
	}

	.sheet-groups a {
		display: flex;
		align-items: center;
		min-block-size: 2.5rem;
		padding: 0.3rem 0.5rem;
		border-radius: var(--console-control-radius);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		text-decoration: none;
	}

	.sheet-groups a:hover {
		background: var(--console-sub-active-bg);
		color: var(--color-text);
	}
</style>

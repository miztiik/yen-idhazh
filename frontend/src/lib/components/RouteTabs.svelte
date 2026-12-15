<script lang="ts">
	/** Switch same-route console views with an accessible horizontal underline tab bar. */
	import Icon from '$lib/icons/Icon.svelte';
	import type { IconId } from '$lib/icons/generated';

	export interface RouteTabItem {
		readonly id: string;
		readonly label: string;
		readonly icon?: IconId;
		readonly href?: string;
	}

	let {
		tabs,
		active,
		label,
		onSelect
	}: {
		tabs: readonly RouteTabItem[];
		active: string;
		label: string;
		onSelect: (id: string) => void;
	} = $props();

	let tabEls = $state<(HTMLElement | null)[]>([]);

	function move(index: number) {
		const target = tabs[index];
		if (!target) return;
		onSelect(target.id);
		tabEls[index]?.focus();
	}

	function handleLinkClick(event: MouseEvent, id: string) {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
		event.preventDefault();
		onSelect(id);
	}

	function handleKey(event: KeyboardEvent, index: number) {
		if (tabs.length < 2) return;
		if (event.key === 'ArrowRight') {
			event.preventDefault();
			move((index + 1) % tabs.length);
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			move((index - 1 + tabs.length) % tabs.length);
		} else if (event.key === 'Home') {
			event.preventDefault();
			move(0);
		} else if (event.key === 'End') {
			event.preventDefault();
			move(tabs.length - 1);
		}
	}
</script>

<div class="route-tabs" role="tablist" aria-label={label} data-route-tabs data-tab-count={tabs.length}>
	{#each tabs as tab, index (tab.id)}
		{#if tab.href}
			<a
				href={tab.href}
				class="route-tab"
				role="tab"
				id="route-tab-{tab.id}"
				aria-selected={tab.id === active}
				tabindex={tab.id === active ? 0 : -1}
				data-route-tab={tab.id}
				bind:this={tabEls[index]}
				onclick={(event) => handleLinkClick(event, tab.id)}
				onkeydown={(event) => handleKey(event, index)}
			>
				{#if tab.icon}
					<span class="tab-glyph" data-tab-glyph={tab.icon} aria-hidden="true"><Icon id={tab.icon} size={15} /></span>
				{/if}
				<span>{tab.label}</span>
			</a>
		{:else}
			<button
				type="button"
				class="route-tab"
				role="tab"
				id="route-tab-{tab.id}"
				aria-selected={tab.id === active}
				tabindex={tab.id === active ? 0 : -1}
				data-route-tab={tab.id}
				bind:this={tabEls[index]}
				onclick={() => onSelect(tab.id)}
				onkeydown={(event) => handleKey(event, index)}
			>
				{#if tab.icon}
					<span class="tab-glyph" data-tab-glyph={tab.icon} aria-hidden="true"><Icon id={tab.icon} size={15} /></span>
				{/if}
				<span>{tab.label}</span>
			</button>
		{/if}
	{/each}
</div>

<style>
	.route-tabs {
		display: flex;
		flex-wrap: nowrap;
		overflow-x: auto;
		gap: var(--space-1);
		max-inline-size: 100%;
		margin: 0 0 var(--console-panel-gap);
		border-block-end: 1px solid var(--color-rule);
		scrollbar-width: none;
	}

	.route-tabs::-webkit-scrollbar {
		display: none;
	}

	.route-tab {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		flex: none;
		min-block-size: var(--console-control-min-height);
		padding: var(--console-control-padding-block) var(--console-panel-padding);
		border: 0;
		border-radius: var(--console-control-radius) var(--console-control-radius) 0 0;
		background: transparent;
		color: var(--color-text-secondary);
		font-family: var(--font-display);
		font-size: var(--console-control-size);
		line-height: var(--console-control-leading);
		font-weight: 400;
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
		transition:
			color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard);
	}

	.tab-glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 0;
		flex: none;
	}

	.tab-glyph :global(.icon) {
		vertical-align: 0;
	}

	.route-tab:hover {
		color: var(--color-text);
		background: var(--console-sub-active-bg);
	}

	.route-tab[aria-selected='true'] {
		color: var(--color-text);
		font-weight: 500;
	}

	.route-tab[aria-selected='true']::after {
		content: '';
		position: absolute;
		inset-inline: 0;
		inset-block-end: 0;
		block-size: 2px;
		background: var(--color-accent);
	}

	.route-tabs[data-tab-count='5'] {
		flex-wrap: wrap;
		overflow-x: visible;
	}

	.route-tabs[data-tab-count='5'] .route-tab {
		padding-inline: var(--console-control-padding-inline);
	}

	@media (max-width: 639px) {
		.route-tabs {
			margin-block-end: var(--console-control-gap);
		}

		.route-tabs[data-tab-count='4'] {
			display: grid;
			grid-template-columns: auto repeat(3, minmax(0, 1fr));
			gap: 0;
			overflow-x: visible;
		}

		.route-tabs[data-tab-count='5'] {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0;
			border: 1px solid var(--color-rule);
			border-radius: var(--console-control-radius);
			background: var(--color-surface-sunken);
			overflow: hidden;
		}

		.route-tabs[data-tab-count='5'] .route-tab {
			justify-content: flex-start;
			padding-inline: 0.625rem;
			border-radius: 0;
			border-block-end: 1px solid var(--color-rule);
			white-space: normal;
			text-align: start;
		}

		.route-tabs[data-tab-count='5'] .route-tab:nth-child(odd):not(:last-child) {
			border-inline-end: 1px solid var(--color-rule);
		}

		.route-tabs[data-tab-count='5'] .route-tab:nth-child(5) {
			grid-column: 1 / -1;
			border-block-end: 0;
		}

		.route-tabs[data-tab-count='5'] .route-tab[aria-selected='true'] {
			background: var(--color-surface);
		}

		.route-tab {
			justify-content: center;
			min-inline-size: 0;
			min-block-size: 2.5rem;
			gap: 0.3rem;
			padding: 0.25rem 0.35rem;
			font-size: 0.78125rem;
			line-height: 1.15;
		}

		.tab-glyph :global(.icon) {
			inline-size: 13px;
			block-size: 13px;
		}
	}

	@media (max-width: 379px) {
		.route-tab {
			gap: 0.18rem;
			padding: 0.25rem 0.2rem;
			font-size: 0.73rem;
		}
	}
</style>

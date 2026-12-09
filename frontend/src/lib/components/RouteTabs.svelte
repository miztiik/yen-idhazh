<script lang="ts">
	/** Switch same-route console views with an accessible horizontal underline tab bar. */
	export interface RouteTabItem {
		readonly id: string;
		readonly label: string;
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

	let buttons = $state<(HTMLButtonElement | null)[]>([]);

	function move(index: number) {
		const target = tabs[index];
		if (!target) return;
		onSelect(target.id);
		buttons[index]?.focus();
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

<div class="route-tabs" role="tablist" aria-label={label} data-route-tabs>
	{#each tabs as tab, index (tab.id)}
		<button
			type="button"
			class="route-tab"
			role="tab"
			id="route-tab-{tab.id}"
			aria-selected={tab.id === active}
			tabindex={tab.id === active ? 0 : -1}
			data-route-tab={tab.id}
			bind:this={buttons[index]}
			onclick={() => onSelect(tab.id)}
			onkeydown={(event) => handleKey(event, index)}
		>
			{tab.label}
		</button>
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
		white-space: nowrap;
		cursor: pointer;
		transition:
			color var(--dur-fast) var(--ease-standard),
			background var(--dur-fast) var(--ease-standard);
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

	@media (max-width: 639px) {
		.route-tab {
			padding: var(--console-control-padding-block) 0.65rem;
			font-size: 0.8125rem;
		}
	}
</style>

<script lang="ts">
	/** Show the executed read over its registered alias without fetching or running anything. */
	import { tick } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { hoverPosition } from '$lib/charts/readout-hover';
	import { panelQueryAddress } from '$lib/console/explorer/address';
	import type { PanelQueryDetails } from '$lib/console/panel-controls';

	let { queries, title }: { queries: readonly PanelQueryDetails[]; title: string } = $props();
	const id = $props.id();
	let trigger: HTMLButtonElement;
	let popover: HTMLElement;
	let open = $state(false);
	let links = $state.raw<ReadonlyMap<string, string | null> | null>(null);
	let status = $state('');
	let copyTicket = 0;

	function place() {
		const at = trigger.getBoundingClientRect();
		const bounds = popover.getBoundingClientRect();
		const gap = parseFloat(getComputedStyle(popover).paddingInlineStart);
		const { left, top } = hoverPosition(
			{ x: at.right - bounds.width - gap, y: at.bottom }, bounds,
			{ width: document.documentElement.clientWidth, height: window.innerHeight }, gap
		);
		popover.style.left = `${left}px`;
		popover.style.top = `${top}px`;
	}
	function close() {
		popover.hidePopover();
		trigger.focus({ preventScroll: true });
	}
	$effect(() => {
		if (!open) return;
		const reading = queries;
		let active = true;
		const observer = new ResizeObserver(place);
		observer.observe(popover);
		window.addEventListener('resize', place);
		window.addEventListener('scroll', place, { passive: true });
		links = null;
		status = '';
		const today = new Date(Date.now()).toISOString().slice(0, 10);
		void import('$app/paths').then(({ base }) => Promise.all(reading.map(async (query) => [query.sql, await panelQueryAddress(
			`${base}/console/data-explorer/`, query, today, __EXPLORER_CONFIG__
		)] as const))).then((addresses) => {
			if (active) links = new Map(addresses);
		}, (error: unknown) => {
			if (!active) return;
			console.warn('[console] The panel SQL link could not be prepared.', error);
			links = new Map();
		});
		return () => {
			active = false;
			copyTicket += 1;
			observer.disconnect();
			window.removeEventListener('resize', place);
			window.removeEventListener('scroll', place);
		};
	});
	$effect(() => {
		if (status === '') return;
		const timer = setTimeout(() => { status = ''; }, __EXPLORER_CONFIG__.notice_ms);
		return () => clearTimeout(timer);
	});
	async function copy(sql: string) {
		const ticket = ++copyTicket;
		status = '';
		await tick();
		try {
			await navigator.clipboard.writeText(sql);
			if (ticket === copyTicket) status = 'SQL copied.';
		} catch (error) {
			console.warn('[console] Panel SQL could not be copied.', error);
			if (ticket === copyTicket) status = 'Select the SQL to copy it.';
		}
	}
</script>

<button bind:this={trigger} type="button" data-panel-query-toggle title="DuckDB Query" aria-label="DuckDB Query"
	aria-expanded={open} popovertarget={id}>
	<Icon id="panel-query" size={14} />
</button>
<aside bind:this={popover} {id} popover="auto" aria-label={`DuckDB queries for ${title}`}
	data-panel-query-popover ontoggle={(event) => {
		open = event.newState === 'open';
		if (open) place();
	}}>
	{#if open}
		<header>
			<strong>DuckDB Query</strong>
			<button type="button" aria-label="Close query" onclick={close}><Icon id="forget" size={18} /></button>
		</header>
		<p class="query-intro">These SQL reads feed the chart. Some reads are shared with other panels. Data Explorer uses its own archive and live data; its rows may differ.</p>
		{#each queries as read (read.sql)}
			<div class="statement">
				<p>{read.ledgers?.join(', ') ?? read.ledger} <span>Filed: {read.from} to {read.to} UTC</span></p>
				{#if read.window}
					<p>Panel window: {read.window.from} to {read.window.to} UTC</p>
				{/if}
				<pre><code>{read.sql}</code></pre>
				<div class="query-actions">
					<button type="button" onclick={() => copy(read.sql)}><Icon id="copy" size={18} /> Copy SQL</button>
					{#if links?.get(read.sql)}
						<a href={links.get(read.sql)}><Icon id="external" size={18} /> Open in Data Explorer</a>
					{:else if links !== null}
						<span>Copy SQL to use it in Data Explorer.</span>
					{/if}
				</div>
			</div>
		{/each}
		<p role="status" class="copy-status">{status}</p>
	{/if}
</aside>

<style>
	aside {
		position: fixed;
		inset: auto;
		inline-size: min(var(--measure), calc(100dvw - 2 * var(--space-4)));
		max-block-size: calc(100dvh - 2 * var(--space-4));
		overflow: auto;
		margin: 0;
		padding: var(--space-4);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-md);
		color: var(--color-text);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	header, .statement > p, .query-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--console-control-gap);
	}
	header { justify-content: space-between; }
	p { margin: 0; color: var(--color-text-secondary); }
	.query-intro { margin-block-start: var(--space-2); }
	.statement { margin-block-start: var(--space-3); }
	.statement > p { justify-content: space-between; overflow-wrap: anywhere; }
	pre {
		margin-block: var(--space-2);
		padding: var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	code { font-family: var(--console-code-face, monospace); }
	.query-actions :is(button, a), header button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: var(--console-control-min-height);
		padding-inline: var(--space-2);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}
	header button { border: 0; background: transparent; }
	.query-actions a { text-decoration: none; }
	.query-actions :is(button, a):hover, header button:hover { background: var(--color-surface-sunken); }
	.copy-status { min-block-size: var(--console-small-leading); }
</style>

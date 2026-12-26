<script lang="ts">
	/** How does a reader send a question, and see what the model still needs before it can answer? */
	import { base } from '$app/paths';
	import type { ModelStatus } from '$lib/chat/hold-chat-model.svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		value = $bindable(),
		input = $bindable(),
		status,
		answering,
		days,
		onsend,
		onstop,
		oncancel,
		onretry
	}: {
		value: string;
		input?: HTMLInputElement;
		status: ModelStatus;
		answering: boolean;
		days: number;
		onsend: () => void;
		onstop: () => void;
		oncancel: () => void;
		onretry: () => void;
	} = $props();

	const size = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`);
	const working = $derived(answering || status.kind === 'loading');
	const blocked = $derived(status.kind === 'none' || status.kind === 'reading');

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!working && !blocked && value.trim()) onsend();
	}
</script>

<div class="dock">
	{#if status.kind === 'offer' && status.failed}
		<p class="note" role="status">{status.failed} couldn't start here. Send again to try {status.id}.</p>
	{/if}
	{#if status.kind === 'offer' && !status.kept}
		<button type="button" class="pill" popovertarget="chat-model-info">
			<Icon id="download" size={14} />
			{size(status.mb)} &middot; {status.id}
		</button>
		<div id="chat-model-info" class="info" popover>
			<p>The model runs on this device. It downloads once and stays in this browser.</p>
			<p><a href={status.licence} rel="noreferrer">Model licence</a></p>
		</div>
	{:else if status.kind === 'loading'}
		<p class="pill progress" role="status" style:--progress="{status.percent ?? 100}%">
			{status.percent === null ? 'Starting the model' : `Downloading ${status.percent}%`}
		</p>
	{:else if status.kind === 'none'}
		<p class="note" role="status">This device can't run a model. <a href="{base}/archive/">Search the archive</a></p>
	{/if}
	{#if (status.kind === 'offer' || status.kind === 'none') && status.crashed}
		<button type="button" class="pill" onclick={onretry}>Try the model that crashed again</button>
	{/if}

	<form onsubmit={submit}>
		<label class="sr-only" for="chat-question">Your question</label>
		<input
			id="chat-question"
			bind:this={input}
			bind:value
			placeholder="Ask about the last {days} days"
			autocomplete="off"
			enterkeyhint="send"
			disabled={status.kind === 'none'}
		/>
		{#if working}
			<button type="button" class="send" aria-label="Stop" onclick={status.kind === 'loading' ? oncancel : onstop}>
				<Icon id="stop" size={14} />
			</button>
		{:else}
			<button type="submit" class="send" aria-label="Send" disabled={blocked || !value.trim()}>
				<Icon id="send" size={18} />
			</button>
		{/if}
	</form>
</div>

<style>
	.dock {
		position: sticky;
		inset-block-end: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		padding-block: var(--space-2) calc(var(--space-3) + env(safe-area-inset-bottom));
		background: linear-gradient(transparent, var(--color-bg) var(--space-4));
	}
	form {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		inline-size: 100%;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-full);
		background: var(--color-surface-raised);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4);
		box-shadow: var(--shadow-md);
	}
	form:focus-within {
		border-color: var(--color-accent);
		box-shadow: var(--shadow-focus);
	}
	input {
		flex: 1;
		min-inline-size: 0;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-base);
		outline: none;
		padding-block: var(--space-2);
	}
	.send {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border: 0;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		color: var(--color-on-accent);
		cursor: pointer;
	}
	.send:disabled {
		background: var(--color-surface-sunken);
		color: var(--color-text-tertiary);
		cursor: default;
	}
	.pill,
	.note {
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		color: var(--color-text-secondary);
	}
	.pill {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding: var(--space-1) var(--space-3);
		font-variant-numeric: tabular-nums;
	}
	button.pill {
		cursor: pointer;
	}
	.progress {
		min-inline-size: 12rem;
		background: linear-gradient(90deg, var(--color-tint-accent) var(--progress), var(--color-surface) var(--progress));
	}
	.note a,
	.info a {
		color: var(--color-accent);
		text-decoration: underline;
	}
	.info {
		inset: auto 0 6rem;
		margin-inline: auto;
		max-inline-size: min(20rem, calc(100% - var(--space-6)));
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-xl);
		background: var(--color-surface-raised);
		padding: var(--space-4);
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.info p + p {
		margin-block-start: var(--space-2);
	}
</style>

<script lang="ts">
	/** How does a reader send a question, or stop the answer to it? */
	import type { Snippet } from 'svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		value = $bindable(),
		input = $bindable(),
		unavailable,
		blocked,
		working,
		days,
		onsend,
		onstop,
		children
	}: {
		value: string;
		input?: HTMLInputElement;
		/** No model can run here, so there is nothing to ask. */
		unavailable: boolean;
		blocked: boolean;
		working: boolean;
		days: number;
		onsend: () => void;
		onstop: () => void;
		/** What sits above the box: the model that will answer. */
		children?: Snippet;
	} = $props();

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!working && !blocked && value.trim()) onsend();
	}
</script>

<div class="dock">
	{@render children?.()}

	<form onsubmit={submit}>
		<label class="sr-only" for="chat-question">Your question</label>
		<input
			id="chat-question"
			bind:this={input}
			bind:value
			placeholder="Ask about the last {days} days"
			autocomplete="off"
			enterkeyhint="send"
			disabled={unavailable}
		/>
		{#if working}
			<button type="button" class="send" aria-label="Stop" onclick={onstop}>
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
		padding-block: var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom));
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
</style>

<script lang="ts">
	/** How does a reader send a question, or stop the answer to it? */
	import type { Snippet } from 'svelte';
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		value = $bindable(),
		input = $bindable(),
		unavailable,
		blocked,
		working,
		placeholder,
		onsend,
		onstop,
		children
	}: {
		value: string;
		input?: HTMLTextAreaElement;
		/** No model can run here, so there is nothing to ask. */
		unavailable: boolean;
		blocked: boolean;
		working: boolean;
		placeholder: string;
		onsend: () => void;
		onstop: () => void;
		/** What sits under the words: the model that will answer. */
		children?: Snippet;
	} = $props();

	// The box grows with its words, so a long question stays in view.
	$effect(() => {
		void value;
		if (!input) return;
		input.style.height = 'auto';
		input.style.height = `${input.scrollHeight}px`;
	});

	function send() {
		if (!working && !blocked && value.trim()) onsend();
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		send();
	}

	// Enter sends and Shift+Enter starts a line; an input method still composing keeps its Enter.
	function pressed(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		send();
	}
</script>

<div class="dock">
	<form onsubmit={submit}>
		<label class="sr-only" for="chat-question">Your question</label>
		<textarea
			id="chat-question"
			rows="1"
			bind:this={input}
			bind:value
			{placeholder}
			autocomplete="off"
			enterkeyhint="send"
			disabled={unavailable}
			onkeydown={pressed}
		></textarea>
		<div class="tools">{@render children?.()}</div>
		{#if working}
			<button type="button" class="send stop" aria-label="Stop" onclick={onstop}>
				<Icon id="stop" size={14} />
			</button>
		{:else}
			<button type="submit" class="send" aria-label="Send" disabled={blocked || !value.trim()}>
				<ChatGlyph size={26} />
			</button>
		{/if}
	</form>
</div>

<style>
	.dock {
		position: sticky;
		inset-block-end: 0;
		padding-block: var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom));
		background: linear-gradient(transparent, var(--color-bg) var(--space-4));
	}
	/* The words and the model stacked, with send in the middle of the box beside both. */
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: var(--space-2);
		border: 1.5px solid var(--color-rule-strong);
		border-radius: 1.375rem;
		background: var(--color-surface-raised);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
		box-shadow: var(--shadow-md);
	}
	/* While the reader is in the box its outline takes the logo's colours, turning very slowly. */
	form:focus-within {
		border-color: transparent;
		background:
			linear-gradient(var(--color-surface-raised), var(--color-surface-raised)) padding-box,
			conic-gradient(from var(--turn), var(--chat-glyph-from), var(--chat-glyph-to), var(--chat-glyph-from))
				border-box;
		animation: orbit var(--dur-orbit) linear infinite;
	}
	@property --turn {
		syntax: '<angle>';
		inherits: false;
		initial-value: 0deg;
	}
	@keyframes orbit {
		to {
			--turn: 360deg;
		}
	}
	textarea {
		grid-column: 1;
		box-sizing: border-box;
		inline-size: 100%;
		max-block-size: 10rem;
		resize: none;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font-family: inherit;
		font-size: var(--text-base);
		line-height: var(--leading-base);
		outline: none;
		padding: var(--space-1);
	}
	.tools {
		grid-column: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.send {
		grid-column: 2;
		grid-row: 1 / span 2;
		align-self: center;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		cursor: pointer;
	}
	.send:hover:not(:disabled) {
		background: var(--color-tint-accent);
	}
	.send:disabled {
		filter: grayscale(1);
		opacity: 0.45;
		cursor: default;
	}
	.stop,
	.stop:hover:not(:disabled) {
		background: var(--gradient-wordmark);
		color: var(--color-bg);
	}
	/* A phone docks the box to the bottom edge, so it reads as a bar rather than a floating pill. */
	@media (max-width: 639px) {
		.dock {
			margin-inline: calc(-1 * var(--gutter));
			border-block-start: 1px solid var(--color-rule);
			background: var(--color-bg);
			padding: var(--space-2) var(--gutter) max(var(--space-2), env(safe-area-inset-bottom));
		}
	}
</style>
